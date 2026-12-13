package app.glimium;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** Vrai uniquement quand l'activité est ouverte par un appel entrant par-dessus un écran verrouillé (M3). */
    private static volatile boolean callOverLockscreen = false;

    static boolean isCallOverLockscreen() {
        return callOverLockscreen;
    }

    static void clearCallOverLockscreen(Activity act) {
        callOverLockscreen = false;
        if (act instanceof MainActivity) {
            MainActivity ma = (MainActivity) act;
            ma.runOnUiThread(() -> ma.setLocked(false));
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(InboxPlugin.class);
        registerPlugin(GhostPlugin.class);
        registerPlugin(BioPlugin.class);
        registerPlugin(VaultHwPlugin.class);
        registerPlugin(MediaSavePlugin.class);
        registerPlugin(KleniumPlugin.class);
        super.onCreate(savedInstanceState);
        // Bloque les captures d'écran et l'aperçu en clair dans le sélecteur d'applis récentes.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (getBridge() != null && getBridge().getWebView() != null) {
            // Permet à la lightbox de lancer la vidéo dès le tap sur la vignette.
            getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }
        callMode(getIntent());
        enforceGhostWebRtcGuard();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        callMode(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        enforceGhostWebRtcGuard();
    }

    @Override
    public void onPause() {
        // Toujours protéger l'aperçu dans le sélecteur d'applis récentes dès qu'on passe en arrière-plan.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        super.onPause();
    }

    /** Mode fantôme (M4) : injecte le drapeau natif et bloque WebRTC côté WebView même si localStorage a été vidé. */
    private void enforceGhostWebRtcGuard() {
        if (!GhostPlugin.enabled(this)) return;
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final String js =
                "try{window.__GLIMIUM_GHOST__=true;localStorage.setItem('glimium.ghost','1');" +
                "if(typeof window.RTCPeerConnection==='function'){" +
                "Object.defineProperty(window,'RTCPeerConnection',{value:function(){throw new Error('Mode fantome: WebRTC bloque');},configurable:true});" +
                "}}catch(e){}";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    /**
     * Ouverte par un appel entrant : allume l'écran et passe devant l'écran verrouillé,
     * le temps de cet appel seulement (jamais pour une ouverture normale).
     * Audit M3 : si l'écran est verrouillé, JS est prévenu pour n'afficher QUE CallScreen et verrouiller ensuite.
     */
    private void callMode(Intent intent) {
        // Seul l'appel qui sonne vraiment (jeton créé par InboxService) peut passer devant le verrouillage.
        boolean call = intent != null && InboxService.takeCallToken(intent.getStringExtra("glimium.call"));
        if (intent != null) intent.removeExtra("glimium.call");
        KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        boolean keyguardLocked = km != null && km.isKeyguardLocked();
        callOverLockscreen = call && keyguardLocked;
        setLocked(call);
        if (callOverLockscreen && getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('glimium:lockscreen-call'));", null));
        }
    }

    private void setLocked(boolean over) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(over);
            setTurnScreenOn(over);
        } else if (over) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    }

    @Override
    public void onStop() {
        // Dès qu'on quitte l'appli, elle redevient invisible par-dessus l'écran verrouillé.
        callOverLockscreen = false;
        setLocked(false);
        super.onStop();
    }
}
