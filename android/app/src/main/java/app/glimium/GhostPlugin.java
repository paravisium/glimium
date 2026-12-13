package app.glimium;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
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
 * Mode fantôme sur Android : tout le trafic de l'appli passe par Orbot (l'appli Tor officielle).
 * La vue web utilise le proxy HTTP d'Orbot (les noms de domaine sont résolus par Tor),
 * et le service d'écoute (InboxService) aussi. Si Orbot est arrêté, rien ne part : pas de repli en clair.
 * Côté JS : src/lib/ghost.ts.
 */
@CapacitorPlugin(name = "GlimiumGhost")
public class GhostPlugin extends Plugin {
    static final String PREFS = "glimium_ghost";
    static final String ORBOT = "org.torproject.android";
    static final String ACTION_START = "org.torproject.android.intent.action.START";
    static final String ACTION_STATUS = "org.torproject.android.intent.action.STATUS";
    static final String EXTRA_STATUS = "org.torproject.android.intent.extra.STATUS";
    static final String EXTRA_HTTP_PORT = "org.torproject.android.intent.extra.HTTP_PROXY_PORT";
    static final String EXTRA_PACKAGE = "org.torproject.android.intent.extra.PACKAGE_NAME";

    private volatile String orbotStatus = "UNKNOWN";
    private BroadcastReceiver receiver;
    private final ExecutorService probeExec = Executors.newSingleThreadExecutor();

    static final int DEFAULT_HTTP_PORT = 8118;

    static boolean enabled(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false);
    }

    static int httpPort(Context c) {
        // Port fixe Orbot : ne jamais laisser un broadcast tiers détourner le proxy local.
        return DEFAULT_HTTP_PORT;
    }

    @Override
    public void load() {
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!orbotInstalled()) return;
                String s = intent.getStringExtra(EXTRA_STATUS);
                if (s != null && (s.equals("ON") || s.equals("OFF") || s.equals("STARTING") || s.equals("STOPPING"))) {
                    orbotStatus = s;
                }
                JSObject o = new JSObject();
                o.put("orbot", orbotStatus);
                notifyListeners("status", o);
            }
        };
        IntentFilter f = new IntentFilter(ACTION_STATUS);
        if (Build.VERSION.SDK_INT >= 33) {
            getContext().registerReceiver(receiver, f, Context.RECEIVER_EXPORTED);
        } else {
            getContext().registerReceiver(receiver, f);
        }
        // Au démarrage : on remet le proxy avant que l'interface ne se connecte aux relais.
        if (enabled(getContext())) {
            applyProxy(true);
            askOrbotToStart();
        }
        probeOrbotAsync(null);
    }

    /**
     * Sonde rapide en loopback sur le port HTTP fixe d'Orbot (127.0.0.1:8118).
     * Nécessaire sur Android 14+ / Orbot 17+ où Orbot déjà actif ne répond plus toujours au broadcast STATUS.
     */
    private boolean isOrbotProxyListening() {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", DEFAULT_HTTP_PORT), 350);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void probeOrbotAsync(Runnable after) {
        probeExec.execute(() -> {
            boolean installed = orbotInstalled();
            boolean up = installed && isOrbotProxyListening();
            String prev = orbotStatus;
            if (up) {
                orbotStatus = "ON";
            } else if ("ON".equals(orbotStatus)) {
                orbotStatus = "OFF";
            }
            if (!orbotStatus.equals(prev)) {
                JSObject o = new JSObject();
                o.put("orbot", orbotStatus);
                notifyListeners("status", o);
            }
            if (after != null) after.run();
        });
    }

    @Override
    protected void handleOnDestroy() {
        try {
            if (receiver != null) getContext().unregisterReceiver(receiver);
        } catch (Exception ignored) {
        }
        probeExec.shutdownNow();
    }

    private boolean orbotInstalled() {
        try {
            getContext().getPackageManager().getPackageInfo(ORBOT, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    private void askOrbotToStart() {
        Intent i = new Intent(ACTION_START);
        i.setPackage(ORBOT);
        i.putExtra(EXTRA_PACKAGE, getContext().getPackageName());
        getContext().sendBroadcast(i);
    }

    private void applyProxy(boolean on) {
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
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) return;
        if (on) {
            ProxyConfig cfg = new ProxyConfig.Builder()
                    .addProxyRule("127.0.0.1:" + port)
                    .build();
            ProxyController.getInstance().setProxyOverride(cfg, Runnable::run, () -> {});
        } else {
            ProxyController.getInstance().clearProxyOverride(Runnable::run, () -> {});
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        probeOrbotAsync(() -> {
            JSObject o = new JSObject();
            o.put("enabled", enabled(getContext()));
            o.put("orbotInstalled", orbotInstalled());
            o.put("orbot", orbotStatus);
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
        applyProxy(true);
        askOrbotToStart();
        restartInbox();
        probeOrbotAsync(call::resolve);
    }

    @PluginMethod
    public void disable(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("enabled", false).apply();
        applyProxy(false);
        restartInbox();
        call.resolve();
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

    /** Relance Orbot (bouton « Démarrer Orbot »). */
    @PluginMethod
    public void startOrbot(PluginCall call) {
        askOrbotToStart();
        call.resolve();
    }

    /** Ouvre la fiche d'Orbot (F-Droid ou Play Store) pour l'installer. */
    @PluginMethod
    public void installOrbot(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + ORBOT));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (Exception e) {
            Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse("https://orbot.app/download/"));
            web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(web);
        }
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
