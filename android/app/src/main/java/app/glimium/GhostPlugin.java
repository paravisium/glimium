package app.glimium;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.view.WindowManager;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Mode fantôme sur Android : Tor est embarqué directement dans l'APK Glimium (EmbeddedTor, libtor.so),
 * aucune application externe (Orbot) n'est requise.
 * La vue web et InboxService passent par le tunnel HTTP local fixe 127.0.0.1:18118 (DNS résolu par Tor).
 * Tant que Tor démarre ou s'il est arrêté, rien ne part en clair.
 * Côté JS : src/lib/ghost.ts.
 */
@CapacitorPlugin(name = "GlimiumGhost")
public class GhostPlugin extends Plugin {
    static final String PREFS = "glimium_ghost";
    static final int DEFAULT_HTTP_PORT = EmbeddedTor.HTTP_TUNNEL_PORT;

    private final ExecutorService probeExec = Executors.newSingleThreadExecutor();
    private final EmbeddedTor.Listener torListener = (status, progress) -> {
        JSObject o = new JSObject();
        o.put("orbot", status);
        o.put("progress", progress);
        notifyListeners("status", o);
    };

    static boolean enabled(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false);
    }

    static int httpPort(Context c) {
        // Port fixe du tunnel HTTP Tor embarqué : jamais modifiable par un tiers.
        return DEFAULT_HTTP_PORT;
    }

    @Override
    public void load() {
        EmbeddedTor.addListener(torListener);
        // Au démarrage : on applique le proxy AVANT que l'interface ne se connecte aux relais,
        // ou on nettoie explicitement toute propriété proxy résiduelle si désactivé.
        if (enabled(getContext())) {
            applyProxy(true, null);
            EmbeddedTor.start(getContext());
        } else {
            applyProxy(false, null);
        }
    }

    /** Sonde rapide en loopback sur le port HTTP fixe du Tor embarqué (127.0.0.1:18118). */
    private boolean isOrbotProxyListening() {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", DEFAULT_HTTP_PORT), 350);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    protected void handleOnDestroy() {
        EmbeddedTor.removeListener(torListener);
        probeExec.shutdownNow();
    }

    private void applyProxy(boolean on, Runnable onDone) {
        int port = httpPort(getContext());
        // Proxy JVM (défense en profondeur si un composant natif utilise HttpURLConnection).
        if (on) {
            System.setProperty("http.proxyHost", "127.0.0.1");
            System.setProperty("http.proxyPort", String.valueOf(port));
            System.setProperty("https.proxyHost", "127.0.0.1");
            System.setProperty("https.proxyPort", String.valueOf(port));
        } else {
            System.clearProperty("http.proxyHost");
            System.clearProperty("http.proxyPort");
            System.clearProperty("https.proxyHost");
            System.clearProperty("https.proxyPort");
        }
        Runnable finish = onDone != null ? onDone : () -> {};
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            finish.run();
            return;
        }
        if (on) {
            ProxyConfig cfg = new ProxyConfig.Builder()
                    .addProxyRule("127.0.0.1:" + port)
                    .build();
            ProxyController.getInstance().setProxyOverride(cfg, Runnable::run, finish);
        } else {
            ProxyController.getInstance().clearProxyOverride(Runnable::run, finish);
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        probeExec.execute(() -> {
            boolean on = enabled(getContext());
            String st = EmbeddedTor.getStatus();
            int pct = EmbeddedTor.getProgress();
            if (on && "ON".equals(st) && !isOrbotProxyListening()) {
                st = "STARTING";
            } else if (on && !"ON".equals(st) && isOrbotProxyListening() && pct >= 100) {
                st = "ON";
            }
            JSObject o = new JSObject();
            o.put("enabled", on);
            o.put("embedded", true);
            o.put("orbotInstalled", true);
            o.put("orbot", st);
            o.put("progress", pct);
            o.put("supported", WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE));
            call.resolve(o);
        });
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            call.reject("WebView trop ancienne pour le mode fantôme");
            return;
        }
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("enabled", true).apply();
        applyProxy(true, () -> {
            EmbeddedTor.start(getContext());
            restartInbox();
            call.resolve();
        });
    }

    @PluginMethod
    public void disable(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("enabled", false).apply();
        EmbeddedTor.stop();
        applyProxy(false, () -> {
            restartInbox();
            call.resolve();
        });
    }

    /** Autorise ou bloque temporairement les captures d'écran (FLAG_SECURE) pour la conversation active. */
    @PluginMethod
    public void setScreenCapture(PluginCall call) {
        boolean allowed = Boolean.TRUE.equals(call.getBoolean("allowed", false));
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                if (allowed) {
                    act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            });
        }
        call.resolve();
    }

    /** Relance le Tor embarqué (compatibilité avec l'ancien bouton JS). */
    @PluginMethod
    public void startOrbot(PluginCall call) {
        EmbeddedTor.start(getContext());
        call.resolve();
    }

    /** Conservé en no-op (Tor est intégré, rien à installer). */
    @PluginMethod
    public void installOrbot(PluginCall call) {
        call.resolve();
    }

    private void restartInbox() {
        SharedPreferences p = getContext().getSharedPreferences(InboxService.PREFS, Context.MODE_PRIVATE);
        if (p.getBoolean("enabled", false)) {
            InboxService.stop(getContext());
            InboxService.start(getContext());
        }
    }
}
