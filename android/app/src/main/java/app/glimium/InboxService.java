package app.glimium;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Écoute les relais pendant que Glimium est fermé, et prévient quand un message arrive.
 *
 * Abonnement aux enveloppes kind 1059 adressées à la pubkey. Les signaux silencieux portent
 * une expiration en clair (engine.ts) : on les ignore sauf offre/fin d'appel (life 75 / 110).
 * Pour sonner : déchiffrement minimal de l'offre (sk en RAM) + mêmes règles que absorbDm
 * (bloqué → ignore ; inconnu → pas de sonnerie). Rate-limit global. Sans sk / échec peek →
 * notification discrète seulement, jamais de plein écran.
 */
public class InboxService extends Service {
    static final String PREFS = "glimium_inbox";
    static final String CH_LISTEN = "glimium-listen";
    static final String CH_MESSAGES = "glimium-messages";
    static final int ID_LISTEN = 1;
    static final int ID_MESSAGES = 2;
    static final String CH_CALLS = "glimium-calls";
    static final int ID_CALL = 3;
    /** Durées de vie posées par src/core/chat/engine.ts (CALL_OFFER_LIFE, CALL_END_LIFE). */
    static final long CALL_OFFER_LIFE = 75;
    static final long CALL_END_LIFE = 110;
    static final long RING_MS = 45_000;
    static final long SOUND_GAP_MS = 20_000;
    /** Au plus une sonnerie pleine / 5 min (anti-harcèlement). */
    static final long RING_GAP_MS = 5 * 60_000;
    /** Fenêtre de floutage NIP-59 (48 h) : un Gift Wrap neuf peut porter un created_at jusqu'à 48 h dans le passé. */
    static final long NIP59_FUZZ_WINDOW_SEC = 48 * 3600L;

    /** Vrai quand l'interface est à l'écran : c'est elle qui affiche les messages, pas nous. */
    static volatile boolean appVisible = false;

    /** Clé secrète hex — mémoire process uniquement, effacée au stop / panique. */
    static volatile String sessionSk = null;
    static volatile java.util.Set<String> follows = new java.util.HashSet<>();
    static volatile java.util.Set<String> blocked = new java.util.HashSet<>();
    static volatile java.util.Set<String> known = new java.util.HashSet<>();
    private static volatile long lastRingAt = 0;

    /** Ids d'enveloppes déjà vues (JS ou service) — static pour survivre aux reconnexions. */
    private static final LinkedHashSet<String> seen = new LinkedHashSet<>();
    /** created_at max déjà traité (JS à l'écran + service). */
    private static volatile long cursor = 0;
    private static volatile long lastPersist = 0;
    private static volatile InboxService instance = null;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<WebSocket> sockets = new ArrayList<>();
    private OkHttpClient http;
    private String pubkey = "";
    private List<String> relays = new ArrayList<>();
    private static volatile int unread = 0;
    private long lastSound = 0;
    private int generation = 0;
    private boolean listening = false;
    /** Vrai si on disposait déjà d'un historique `seen` (évite les notifs fantômes au 1er démarrage). */
    private boolean hadPriorSeen = false;
    private ConnectivityManager connectivityManager = null;
    private ConnectivityManager.NetworkCallback networkCallback = null;
    private final Runnable reconnectOnNetwork = () -> {
        if (listening && !relays.isEmpty()) connectAll();
    };

    static void start(Context ctx) {
        Intent i = new Intent(ctx, InboxService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    static void stop(Context ctx) {
        clearSession();
        ctx.stopService(new Intent(ctx, InboxService.class));
    }

    static void clearSession() {
        sessionSk = null;
        follows = new java.util.HashSet<>();
        blocked = new java.util.HashSet<>();
        known = new java.util.HashSet<>();
    }

    static void clearSkOnly() {
        sessionSk = null;
    }

    static void clearPersistedSk(Context ctx) {
        DeviceVault.clearInboxSk(ctx);
    }

    static void setSession(String skHex, java.util.Collection<String> f, java.util.Collection<String> b, java.util.Collection<String> k) {
        if (skHex != null && skHex.matches("[0-9a-f]{64}")) sessionSk = skHex;
        else sessionSk = null;
        follows = toSet(f);
        blocked = toSet(b);
        known = toSet(k);
    }

    private static java.util.Set<String> toSet(java.util.Collection<String> c) {
        java.util.HashSet<String> s = new java.util.HashSet<>();
        if (c == null) return s;
        for (String x : c) {
            if (x != null && x.matches("[0-9a-f]{64}")) s.add(x.toLowerCase());
        }
        return s;
    }

    static void clearUnread(Context ctx) {
        unread = 0;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(ID_MESSAGES);
            nm.cancel(ID_CALL); // l'appli à l'écran prend l'appel (elle reçoit l'offre elle-même)
        }
    }

    /**
     * L'UI a déjà absorbé ces enveloppes (DM / groupe) : ne plus jamais les notifier.
     * Appelé depuis JS pour chaque 1059 traité à l'écran.
     */
    static synchronized void markSeen(Context ctx, java.util.Collection<String> ids, long createdAt) {
        if (ids != null) {
            for (String id : ids) {
                if (id == null || id.length() < 16) continue;
                seen.add(id);
                if (seen.size() > 2000) seen.remove(seen.iterator().next());
            }
        }
        if (createdAt > cursor) cursor = createdAt;
        persistSeenStatic(ctx, false);
    }

    /** Pousse le curseur à « maintenant » : l'UI a tout vu jusqu'ici (ouvrir / fermer l'app). */
    static synchronized void advanceCursorNow(Context ctx) {
        long now = System.currentTimeMillis() / 1000;
        if (now > cursor) cursor = now;
        persistSeenStatic(ctx, true);
    }

    private static void persistSeenStatic(Context ctx, boolean force) {
        long nowMs = System.currentTimeMillis();
        if (!force && nowMs - lastPersist < 5_000) return;
        lastPersist = nowMs;
        StringBuilder sb = new StringBuilder();
        int n = 0;
        synchronized (InboxService.class) {
            for (String id : seen) {
                if (n++ > 1500) break;
                sb.append(id).append('\n');
            }
        }
        ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString("seen", sb.toString())
                .putLong("cursor", cursor)
                .apply();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        channels();
        OkHttpClient.Builder b = new OkHttpClient.Builder()
                .pingInterval(30, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS);
        // Mode fantôme : démarre le Tor embarqué et passe l'écoute par son tunnel HTTP local (DNS résolu par Tor).
        if (GhostPlugin.enabled(this)) {
            EmbeddedTor.start(this);
            b.proxy(new java.net.Proxy(java.net.Proxy.Type.HTTP, java.net.InetSocketAddress.createUnresolved("127.0.0.1", GhostPlugin.httpPort(this))));
        }
        http = b.build();
        registerNetworkCallback();
    }

    private void registerNetworkCallback() {
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    // Retour réseau ou bascule Wi-Fi <-> 4G/5G : reconnecter vite sans attendre le backoff.
                    main.removeCallbacks(reconnectOnNetwork);
                    main.postDelayed(reconnectOnNetwork, 800);
                }
            };
            connectivityManager.registerNetworkCallback(req, networkCallback);
        } catch (Exception ignored) {
        }
    }

    private void unregisterNetworkCallback() {
        main.removeCallbacks(reconnectOnNetwork);
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
        }
        networkCallback = null;
    }

    private void acquireBriefWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "glimium:inbox_notify");
                wl.setReferenceCounted(false);
                wl.acquire(4_000);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification ongoing = new NotificationCompat.Builder(this, CH_LISTEN)
                .setSmallIcon(R.drawable.ic_stat_glimium)
                .setContentTitle("Glimium")
                .setContentText("À l'écoute de tes messages")
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setContentIntent(openApp())
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(ID_LISTEN, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(ID_LISTEN, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(ID_LISTEN, ongoing);
        }

        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!p.getBoolean("enabled", false)) {
            listening = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        String nextPub = p.getString("pubkey", "");
        List<String> nextRelays = new ArrayList<>();
        for (String r : p.getString("relays", "").split("\n")) {
            if (r.startsWith("wss://") && nextRelays.size() < 8) nextRelays.add(r);
        }
        if (!nextPub.matches("[0-9a-f]{64}") || nextRelays.isEmpty()) {
            listening = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        // Listes scellées depuis DeviceVault si le process a redémarré sans setSession JS.
        if (follows.isEmpty() && blocked.isEmpty() && known.isEmpty()) {
            loadEncryptedLists(p);
        }
        // Audit sécurité H1 : ne jamais recharger la nsec depuis le disque hors du verrou PIN.
        // On nettoie tout ancien blob hérité d'avant la 0.1.31.
        DeviceVault.clearInboxSkOnly(this);

        boolean same = listening && nextPub.equals(pubkey) && nextRelays.equals(relays);
        pubkey = nextPub;
        relays = nextRelays;
        if (!same) {
            loadCursorAndSeen(p);
            connectAll();
            listening = true;
        }
        return START_STICKY;
    }

    private void loadEncryptedLists(SharedPreferences legacy) {
        String raw = DeviceVault.loadInboxLists(this);
        if (raw != null) {
            try {
                JSONObject o = new JSONObject(raw);
                follows = jsonArrayToSet(o.optJSONArray("follows"));
                blocked = jsonArrayToSet(o.optJSONArray("blocked"));
                known = jsonArrayToSet(o.optJSONArray("known"));
                return;
            } catch (Exception ignored) {
            }
        }
        // Migration transparente d'anciennes prefs en clair → scellées puis effacées.
        if (legacy.contains("follows") || legacy.contains("blocked") || legacy.contains("known")) {
            follows = toSet(Arrays.asList(legacy.getString("follows", "").split("\n")));
            blocked = toSet(Arrays.asList(legacy.getString("blocked", "").split("\n")));
            known = toSet(Arrays.asList(legacy.getString("known", "").split("\n")));
            try {
                JSONObject o = new JSONObject();
                o.put("follows", new JSONArray(follows));
                o.put("blocked", new JSONArray(blocked));
                o.put("known", new JSONArray(known));
                DeviceVault.saveInboxLists(this, o.toString());
            } catch (Exception ignored) {
            }
            legacy.edit().remove("follows").remove("blocked").remove("known").apply();
        }
    }

    private static java.util.Set<String> jsonArrayToSet(JSONArray arr) {
        java.util.HashSet<String> s = new java.util.HashSet<>();
        if (arr == null) return s;
        for (int i = 0; i < arr.length(); i++) {
            String x = arr.optString(i, "");
            if (x.matches("[0-9a-fA-F]{64}")) s.add(x.toLowerCase());
        }
        return s;
    }

    private void loadCursorAndSeen(SharedPreferences p) {
        synchronized (InboxService.class) {
            // Ne pas vider « seen » si déjà rempli par markSeen JS dans ce process.
            if (seen.isEmpty()) {
                for (String id : p.getString("seen", "").split("\n")) {
                    if (id.length() >= 16) seen.add(id);
                }
            }
            long now = System.currentTimeMillis() / 1000;
            long stored = p.getLong("cursor", 0);
            hadPriorSeen = !seen.isEmpty() || stored > 0;
            if (stored > cursor) cursor = stored;
            // Premier démarrage : pas de rattrapage historique → pas de notifs fantômes.
            if (cursor <= 0) {
                cursor = now;
                p.edit().putLong("cursor", cursor).apply();
            }
        }
    }

    private void persistSeen(boolean force) {
        persistSeenStatic(this, force);
    }

    private void bumpCursor(long createdAt) {
        if (createdAt <= cursor) return;
        cursor = createdAt;
    }

    @Override
    public void onDestroy() {
        generation++;
        listening = false;
        unregisterNetworkCallback();
        closeAll();
        persistSeen(true);
        if (instance == this) instance = null;
        // Ne pas clearSession ici : le systeme peut tuer/recréer le service ; la sk
        // est déjà nulle après kill, les listes sont rechargées depuis prefs.
        super.onDestroy();
    }

    private void channels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel listen = new NotificationChannel(CH_LISTEN, "Écoute en arrière-plan", NotificationManager.IMPORTANCE_MIN);
        listen.setShowBadge(false);
        NotificationChannel msgs = new NotificationChannel(CH_MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH);
        msgs.enableVibration(true);
        // Appels : sonnerie du téléphone, en boucle, même en mode « ne pas déranger » si l'utilisateur l'autorise.
        NotificationChannel calls = new NotificationChannel(CH_CALLS, "Appels", NotificationManager.IMPORTANCE_HIGH);
        calls.enableVibration(true);
        calls.setVibrationPattern(new long[]{0, 900, 600, 900, 600});
        calls.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        calls.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE),
                new android.media.AudioAttributes.Builder()
                        .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
        nm.createNotificationChannel(listen);
        nm.createNotificationChannel(msgs);
        nm.createNotificationChannel(calls);
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void closeAll() {
        synchronized (sockets) {
            for (WebSocket ws : sockets) ws.close(1000, "stop");
            sockets.clear();
        }
    }

    private void connectAll() {
        generation++;
        closeAll();
        for (String url : relays) connect(url, generation, 5_000);
    }

    private void connect(final String url, final int gen, final long backoff) {
        if (gen != generation) return;
        Request req = new Request.Builder().url(url).build();
        final WebSocket[] self = new WebSocket[1];
        self[0] = http.newWebSocket(req, new WebSocketListener() {
            private boolean eose = false;

            @Override
            public void onOpen(WebSocket socket, Response response) {
                try {
                    JSONObject filter = new JSONObject();
                    filter.put("kinds", new JSONArray().put(1059));
                    filter.put("#p", new JSONArray().put(pubkey));
                    // NIP-59 floute created_at jusqu'à 48 h dans le passé : une fenêtre de 30 s
                    // laissait passer à la trappe les messages arrivés pendant une coupure réseau.
                    // La déduplication réelle repose sur le Set `seen` persisté (jusqu'à 1500 IDs).
                    long since = Math.max(0, cursor - NIP59_FUZZ_WINDOW_SEC);
                    filter.put("since", since);
                    filter.put("limit", 80);
                    socket.send(new JSONArray().put("REQ").put("glimium-inbox").put(filter).toString());
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onMessage(WebSocket socket, String text) {
                try {
                    JSONArray msg = new JSONArray(text);
                    String type = msg.optString(0);
                    if ("EOSE".equals(type)) {
                        eose = true;
                        hadPriorSeen = true;
                        return;
                    }
                    if (!"EVENT".equals(type)) return;
                    JSONObject ev = msg.getJSONObject(2);
                    if (ev.optInt("kind") != 1059) return;
                    // Au tout premier démarrage (aucun historique `seen`), on enregistre silencieusement
                    // les enveloppes antérieures à EOSE pour éviter toute avalanche de notifs fantômes.
                    boolean silentSeed = !eose && !hadPriorSeen;
                    onWrap(ev, silentSeed);
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onClosed(WebSocket socket, int code, String reason) {
                retry();
            }

            @Override
            public void onFailure(WebSocket socket, Throwable t, Response response) {
                retry();
            }

            private boolean retried = false;

            private void retry() {
                if (retried) return;
                retried = true;
                synchronized (sockets) {
                    sockets.remove(self[0]);
                }
                if (gen != generation) return;
                long next = Math.min(backoff * 2, 120_000);
                main.postDelayed(() -> connect(url, gen, next), backoff);
            }
        });
        synchronized (sockets) {
            sockets.add(self[0]);
        }
    }

    private void onWrap(JSONObject ev, boolean silentSeed) throws Exception {
        String id = ev.optString("id");
        if (id.isEmpty()) return;
        long created = ev.optLong("created_at");
        synchronized (InboxService.class) {
            if (seen.contains(id)) return;
            seen.add(id);
            if (seen.size() > 2000) seen.remove(seen.iterator().next());
            if (created > 0) bumpCursor(created);
        }
        persistSeen(false);
        if (silentSeed) return;

        boolean forMe = false;
        boolean silent = false;
        long expiration = 0;
        JSONArray tags = ev.optJSONArray("tags");
        if (tags != null) {
            for (int i = 0; i < tags.length(); i++) {
                JSONArray t = tags.optJSONArray(i);
                if (t == null || t.length() < 2) continue;
                if ("p".equals(t.optString(0)) && pubkey.equals(t.optString(1))) forMe = true;
                if ("expiration".equals(t.optString(0))) {
                    silent = true;
                    try {
                        expiration = Long.parseLong(t.optString(1));
                    } catch (NumberFormatException ignored) {
                    }
                }
            }
        }
        if (!forMe || appVisible) return;
        if (silent) {
            // Reconnaissance d'appel à la durée de vie (expiration − created_at).
            long life = expiration - created;
            long age = System.currentTimeMillis() / 1000 - created;
            if (age > -30 && age < 50 && Math.abs(life - CALL_OFFER_LIFE) <= 1) {
                final JSONObject wrap = ev;
                main.post(() -> onCallOffer(wrap));
            } else if (age > -30 && age < 120 && Math.abs(life - CALL_END_LIFE) <= 1) {
                final JSONObject wrap = ev;
                main.post(() -> onCallEnd(wrap));
            }
            return;
        }
        acquireBriefWakeLock();
        main.post(this::notifyMessage);
    }

    /**
     * Aligné sur absorbDm : bloqué → ignore ; inconnu → pas de sonnerie ; rate-limit.
     * Sans sk / peek KO → aucune alerte.
     */
    private void onCallOffer(JSONObject wrap) {
        String sk = sessionSk;
        String caller = (sk != null) ? GiftWrapPeek.callerOfCallOffer(wrap, sk) : null;
        if (caller != null) {
            if (blocked.contains(caller)) return;
            boolean trusted = follows.contains(caller) || known.contains(caller);
            if (!trusted) {
                notifyQuietCall();
                return;
            }
            if (!rateLimitRing()) {
                notifyQuietCall();
                return;
            }
            activeCaller = caller;
            ring(true);
            return;
        }
        // Pas d'identité : pas d'alerte (audit #7 — impossible de filtrer sans sk).
    }

    /** N'arrête la sonnerie que si le signal call-end authentifié vient du même appelant (ou de soi). */
    private void onCallEnd(JSONObject wrap) {
        if (!ringing) return;
        String sk = sessionSk;
        if (sk == null) return;
        String sender = GiftWrapPeek.callerOfCallEnd(wrap, sk);
        if (sender == null) return;
        if (sender.equals(activeCaller) || sender.equals(pubkey)) {
            stopRinging();
        }
    }

    private boolean rateLimitRing() {
        long now = System.currentTimeMillis();
        if (now - lastRingAt < RING_GAP_MS) return false;
        lastRingAt = now;
        return true;
    }

    private void notifyQuietCall() {
        if (appVisible) return;
        Notification n = new NotificationCompat.Builder(this, CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_glimium)
                .setContentTitle("Glimium")
                .setContentText("Appel possible")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openApp())
                .build();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(ID_MESSAGES, n);
    }

    private final Runnable missed = this::missedCall;
    private boolean ringing = false;
    private volatile String activeCaller = null;

    /**
     * Jeton à usage unique de l'appel qui sonne. MainActivity ne passe devant l'écran verrouillé
     * que si l'intention porte ce jeton : une autre appli ne peut pas l'y forcer en imitant un appel.
     */
    static volatile String callToken = null;

    static boolean takeCallToken(String token) {
        String t = callToken;
        if (t == null || token == null || !t.equals(token)) return false;
        callToken = null;
        return true;
    }

    /** Appel entrant connu : sonnerie + plein écran. */
    private void ring(boolean fullScreen) {
        if (appVisible) return;
        ringing = true;
        main.removeCallbacks(missed);
        main.postDelayed(missed, RING_MS);
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        byte[] rnd = new byte[16];
        new java.security.SecureRandom().nextBytes(rnd);
        StringBuilder tok = new StringBuilder();
        for (byte b : rnd) tok.append(String.format("%02x", b));
        callToken = tok.toString();
        i.putExtra("glimium.call", callToken);
        PendingIntent full = PendingIntent.getActivity(this, 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CH_CALLS)
                .setSmallIcon(R.drawable.ic_stat_glimium)
                .setContentTitle("Appel entrant")
                .setContentText("Touche pour répondre dans Glimium")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(true)
                .setTimeoutAfter(RING_MS)
                .setContentIntent(full)
                .addAction(0, "Répondre", full);
        if (fullScreen) b.setFullScreenIntent(full, true);
        Notification n = b.build();
        n.flags |= Notification.FLAG_INSISTENT;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(ID_CALL, n);
    }

    private void stopRinging() {
        if (!ringing) return;
        main.removeCallbacks(missed);
        missedCall();
    }

    private void missedCall() {
        ringing = false;
        activeCaller = null;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.cancel(ID_CALL);
        if (appVisible) return;
        Notification n = new NotificationCompat.Builder(this, CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_glimium)
                .setContentTitle("Glimium")
                .setContentText("Appel manqué")
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openApp())
                .build();
        nm.notify(ID_MESSAGES, n);
    }

    private void notifyMessage() {
        unread++;
        long now = System.currentTimeMillis();
        boolean loud = now - lastSound > SOUND_GAP_MS;
        if (loud) lastSound = now;
        String text = unread == 1 ? "Nouveau message" : unread + " nouveaux messages";
        Notification n = new NotificationCompat.Builder(this, CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_glimium)
                .setContentTitle("Glimium")
                .setContentText(text)
                .setNumber(unread)
                .setAutoCancel(true)
                .setOnlyAlertOnce(!loud)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(openApp())
                .build();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(ID_MESSAGES, n);
    }
}
