package app.glimium;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Après un redémarrage du téléphone, relance l'écoute si elle était active. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        if (!ctx.getSharedPreferences(InboxService.PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false)) return;
        try {
            InboxService.start(ctx);
        } catch (Exception ignored) {
            // Certaines versions d'Android refusent : l'écoute reprendra à la prochaine ouverture.
        }
    }
}
