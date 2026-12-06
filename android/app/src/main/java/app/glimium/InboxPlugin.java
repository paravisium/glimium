package app.glimium;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;

/** Pont JavaScript ↔ service d'écoute (InboxService). Côté JS : src/lib/inbox-native.ts. */
@CapacitorPlugin(
        name = "GlimiumInbox",
        permissions = {@Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})}
)
public class InboxPlugin extends Plugin {

    /** Démarre (ou relance) l'écoute pour cette clé publique et ces relais. */
    @PluginMethod
    public void start(PluginCall call) {
        String pubkey = call.getString("pubkey", "");
        JSArray list = call.getArray("relays", new JSArray());
        StringBuilder relays = new StringBuilder();
        try {
            for (int i = 0; i < list.length(); i++) {
                String r = list.getString(i);
                if (r != null && r.startsWith("wss://")) relays.append(r).append('\n');
            }
        } catch (JSONException ignored) {
        }
        if (pubkey == null || !pubkey.matches("[0-9a-f]{64}") || relays.length() == 0) {
            call.reject("clé publique ou relais invalides");
            return;
        }
        SharedPreferences p = prefs();
        String nextRelays = relays.toString();
        boolean same =
                p.getBoolean("enabled", false)
                        && pubkey.equals(p.getString("pubkey", ""))
                        && nextRelays.equals(p.getString("relays", ""));
        p.edit()
                .putBoolean("enabled", true)
                .putString("pubkey", pubkey)
                .putString("relays", nextRelays)
                .apply();
        // Même compte / mêmes relais : ne pas stop+start (ça vidait « seen » et rejouait les notifs).
        if (!same) {
            InboxService.stop(getContext());
            InboxService.start(getContext());
        } else {
            InboxService.start(getContext());
        }
        call.resolve();
    }

    /** Arrête l'écoute et oublie la clé publique (code de panique, déconnexion). */
    @PluginMethod
    public void stop(PluginCall call) {
        prefs().edit().clear().apply();
        DeviceVault.clearInboxSk(getContext());
        InboxService.clearSession();
        InboxService.stop(getContext());
        InboxService.clearUnread(getContext());
        call.resolve();
    }

    /**
     * Pousse sk (RAM uniquement, jamais persistée sur disque) + follows / blocked / known.
     * Appelé au déverrouillage ; effacé au verrouillage (lockSession), au stop ou en panique.
     */
    @PluginMethod
    public void setSession(PluginCall call) {
        String sk = call.getString("sk", "");
        java.util.List<String> follows = readHexList(call.getArray("follows", new JSArray()));
        java.util.List<String> blocked = readHexList(call.getArray("blocked", new JSArray()));
        java.util.List<String> known = readHexList(call.getArray("known", new JSArray()));
        InboxService.setSession(sk, follows, blocked, known);
        // Audit sécurité H1 : ne jamais persister la nsec hors du coffre PIN ; purger tout ancien blob.
        DeviceVault.clearInboxSkOnly(getContext());
        // Sceller les listes (follows/blocked/known) via Android Keystore — jamais en clair dans SharedPreferences.
        try {
            org.json.JSONObject lists = new org.json.JSONObject();
            lists.put("follows", new org.json.JSONArray(follows));
            lists.put("blocked", new org.json.JSONArray(blocked));
            lists.put("known", new org.json.JSONArray(known));
            DeviceVault.saveInboxLists(getContext(), lists.toString());
        } catch (Exception ignored) {
        }
        prefs().edit().remove("follows").remove("blocked").remove("known").apply();
        call.resolve();
    }

    /** Verrouillage du coffre : efface sk de la RAM du service (l'écoute générique continue sans clé). */
    @PluginMethod
    public void lockSession(PluginCall call) {
        InboxService.clearSkOnly();
        DeviceVault.clearInboxSkOnly(getContext());
        call.resolve();
    }

    /** Indique si l'activité a été ouverte par un appel entrant par-dessus l'écran verrouillé (M3). */
    @PluginMethod
    public void isLockscreenCall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("active", MainActivity.isCallOverLockscreen());
        call.resolve(r);
    }

    /** Retire l'affichage par-dessus l'écran verrouillé dès la fin d'un appel (M3). */
    @PluginMethod
    public void clearLockscreenCall(PluginCall call) {
        MainActivity.clearCallOverLockscreen(getActivity());
        call.resolve();
    }

    private java.util.List<String> readHexList(JSArray arr) {
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        try {
            for (int i = 0; i < arr.length(); i++) {
                String s = arr.getString(i);
                if (s != null && s.matches("[0-9a-fA-F]{64}")) out.add(s.toLowerCase());
            }
        } catch (JSONException ignored) {
        }
        return out;
    }

    /** L'interface est-elle à l'écran ? Si oui, le service ne notifie pas. */
    @PluginMethod
    public void setVisible(PluginCall call) {
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", false));
        InboxService.appVisible = visible;
        // Ouvrir OU fermer : tout ce qui était à l'écran est « vu » — pas de rejeu ensuite.
        InboxService.advanceCursorNow(getContext());
        if (visible) InboxService.clearUnread(getContext());
        call.resolve();
    }

    /**
     * L'UI a traité ces enveloppes 1059 (DM ou groupe) : le service ne doit plus les notifier.
     * args: { ids: string[], createdAt?: number }
     */
    @PluginMethod
    public void markSeen(PluginCall call) {
        JSArray arr = call.getArray("ids", new JSArray());
        java.util.ArrayList<String> ids = new java.util.ArrayList<>();
        try {
            for (int i = 0; i < arr.length(); i++) {
                String s = arr.getString(i);
                if (s != null && s.length() >= 16) ids.add(s);
            }
        } catch (JSONException ignored) {
        }
        long createdAt = 0;
        Double ca = call.getDouble("createdAt");
        if (ca != null) createdAt = ca.longValue();
        InboxService.markSeen(getContext(), ids, createdAt);
        call.resolve();
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsResult");
    }

    @PermissionCallback
    private void notificationsResult(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(r);
    }

    /** Ouvre le réglage « ne pas optimiser la batterie » pour que l'écoute ne soit pas endormie. */
    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(InboxService.PREFS, android.content.Context.MODE_PRIVATE);
    }
}
