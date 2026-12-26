package app.glimium;

import android.content.Context;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Routeur Tor embarqué directement dans l'APK Glimium (libtor.so via tor-android).
 * Aucune application externe (Orbot) n'est nécessaire : expose un tunnel HTTP local
 * 127.0.0.1:18118 utilisé par le WebView (ProxyController) et InboxService.
 */
public final class EmbeddedTor {
    static final int HTTP_TUNNEL_PORT = 18118;
    static final int SOCKS_PORT = 19050;

    public interface Listener {
        void onState(String status, int progress);
    }

    private static final Pattern BOOTSTRAP_RE = Pattern.compile("Bootstrapped\\s+(\\d+)%");
    private static final CopyOnWriteArraySet<Listener> listeners = new CopyOnWriteArraySet<>();

    private static Process torProcess = null;
    private static volatile String status = "OFF";
    private static volatile int progress = 0;

    private EmbeddedTor() {}

    public static void addListener(Listener l) {
        listeners.add(l);
    }

    public static void removeListener(Listener l) {
        listeners.remove(l);
    }

    public static String getStatus() {
        return status;
    }

    public static int getProgress() {
        return progress;
    }

    public static boolean isProxyListening() {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", HTTP_TUNNEL_PORT), 350);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static void emit(String nextStatus, int nextProgress) {
        status = nextStatus;
        progress = nextProgress;
        for (Listener l : listeners) {
            try {
                l.onState(nextStatus, nextProgress);
            } catch (Exception ignored) {
            }
        }
    }

    public static synchronized void start(Context ctx) {
        if (torProcess != null && isAlive(torProcess)) {
            if ("ON".equals(status) || isProxyListening()) {
                emit("ON", 100);
            }
            return;
        }
        File torBin = new File(ctx.getApplicationInfo().nativeLibraryDir, "libtor.so");
        if (!torBin.exists()) {
            emit("OFF", 0);
            return;
        }
        try {
            File torDir = new File(ctx.getFilesDir(), "tor");
            File dataDir = new File(torDir, "data");
            if (!dataDir.exists()) dataDir.mkdirs();

            File torrc = new File(torDir, "torrc");
            String cfg = ""
                    + "DataDirectory " + dataDir.getAbsolutePath() + "\n"
                    + "HTTPTunnelPort 127.0.0.1:" + HTTP_TUNNEL_PORT + "\n"
                    + "SocksPort 127.0.0.1:" + SOCKS_PORT + "\n"
                    + "AvoidDiskWrites 1\n"
                    + "DisableNetwork 0\n";
            try (FileOutputStream fos = new FileOutputStream(torrc)) {
                fos.write(cfg.getBytes(StandardCharsets.UTF_8));
            }

            ProcessBuilder pb = new ProcessBuilder(torBin.getAbsolutePath(), "-f", torrc.getAbsolutePath());
            pb.directory(torDir);
            pb.redirectErrorStream(true);
            final Process proc = pb.start();
            torProcess = proc;
            emit("STARTING", 5);

            Thread reader = new Thread(() -> {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        Matcher m = BOOTSTRAP_RE.matcher(line);
                        if (m.find()) {
                            int pct = Integer.parseInt(m.group(1));
                            if (pct >= 100) {
                                emit("ON", 100);
                            } else {
                                emit("STARTING", Math.max(5, pct));
                            }
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    synchronized (EmbeddedTor.class) {
                        if (torProcess == proc) {
                            torProcess = null;
                            emit("OFF", 0);
                        }
                    }
                }
            }, "glimium-tor");
            reader.setDaemon(true);
            reader.start();
        } catch (Exception e) {
            emit("OFF", 0);
        }
    }

    public static synchronized void stop() {
        Process proc = torProcess;
        torProcess = null;
        if (proc != null) {
            try {
                proc.destroy();
            } catch (Exception ignored) {
            }
        }
        emit("OFF", 0);
    }

    private static boolean isAlive(Process p) {
        try {
            p.exitValue();
            return false;
        } catch (IllegalThreadStateException e) {
            return true;
        }
    }
}
