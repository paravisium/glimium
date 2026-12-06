package app.glimium;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.KeyStore;
import java.util.concurrent.Executor;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Empreinte / visage Android : la clé AES vit dans le Keystore (puce),
 * utilisable seulement après BiometricPrompt. Côté JS : src/lib/native-bio.ts.
 */
@CapacitorPlugin(name = "GlimiumBio")
public class BioPlugin extends Plugin {
    private static final String KEY_ALIAS = "glimium.bio.v1";
    private static final String PREFS = "glimium_bio";
    private static final String PREF_BLOB = "blob";
    private static final String PREF_IV = "iv";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";

    @PluginMethod
    public void available(PluginCall call) {
        JSObject o = new JSObject();
        int can = canAuth();
        o.put("ok", can == BiometricManager.BIOMETRIC_SUCCESS);
        o.put("enrolled", hasBlob());
        o.put("code", can);
        call.resolve(o);
    }

    @PluginMethod
    public void enroll(PluginCall call) {
        String secret = call.getString("secret", "");
        if (secret == null || secret.isEmpty()) {
            call.reject("secret manquant");
            return;
        }
        if (canAuth() != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Aucune empreinte ou visage n’est enregistré sur ce téléphone.");
            return;
        }
        final byte[] plain;
        try {
            plain = Base64.decode(secret, Base64.NO_WRAP);
        } catch (Exception e) {
            call.reject("secret invalide");
            return;
        }
        FragmentActivity act = activity();
        if (act == null) {
            call.reject("activité absente");
            return;
        }
        act.runOnUiThread(() -> {
            try {
                deleteKey();
                createKey();
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, getKey());
                prompt(act, cipher, "Enregistre ton empreinte", call, () -> {
                    byte[] iv = cipher.getIV();
                    byte[] out = cipher.doFinal(plain);
                    prefs().edit()
                            .putString(PREF_BLOB, Base64.encodeToString(out, Base64.NO_WRAP))
                            .putString(PREF_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                            .apply();
                    call.resolve();
                });
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "empreinte refusée");
            }
        });
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        if (!hasBlob()) {
            call.reject("empreinte non configurée");
            return;
        }
        FragmentActivity act = activity();
        if (act == null) {
            call.reject("activité absente");
            return;
        }
        act.runOnUiThread(() -> {
            try {
                byte[] iv = Base64.decode(prefs().getString(PREF_IV, ""), Base64.NO_WRAP);
                byte[] blob = Base64.decode(prefs().getString(PREF_BLOB, ""), Base64.NO_WRAP);
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.DECRYPT_MODE, getKey(), new GCMParameterSpec(128, iv));
                prompt(act, cipher, "Ouvre Glimium", call, () -> {
                    byte[] plain = cipher.doFinal(blob);
                    JSObject o = new JSObject();
                    o.put("secret", Base64.encodeToString(plain, Base64.NO_WRAP));
                    call.resolve(o);
                });
            } catch (Exception e) {
                call.reject("clé biométrique périmée — réactive l’empreinte dans Sécurité");
            }
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs().edit().clear().apply();
        deleteKey();
        call.resolve();
    }

    private void prompt(FragmentActivity act, Cipher cipher, String title, PluginCall call, Action ok) {
        Executor ex = ContextCompat.getMainExecutor(act);
        BiometricPrompt prompt = new BiometricPrompt(act, ex, new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationError(int code, @NonNull CharSequence err) {
                if (code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                        || code == BiometricPrompt.ERROR_USER_CANCELED
                        || code == BiometricPrompt.ERROR_CANCELED) {
                    call.reject("annulé");
                } else {
                    call.reject(err != null ? err.toString() : "empreinte refusée");
                }
            }

            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                try {
                    ok.run();
                } catch (Exception e) {
                    call.reject("empreinte refusée");
                }
            }
        });
        BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle("Empreinte ou visage")
                .setNegativeButtonText("Utiliser le code");
        if (Build.VERSION.SDK_INT >= 30) {
            info.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        }
        prompt.authenticate(info.build(), new BiometricPrompt.CryptoObject(cipher));
    }

    private int canAuth() {
        BiometricManager m = BiometricManager.from(getContext());
        if (Build.VERSION.SDK_INT >= 30) {
            return m.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        }
        return m.canAuthenticate();
    }

    private void createKey() throws Exception {
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true)
                .setKeySize(256);
        if (Build.VERSION.SDK_INT >= 30) {
            b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        } else {
            b.setUserAuthenticationValidityDurationSeconds(-1);
        }
        gen.init(b.build());
        gen.generateKey();
    }

    private SecretKey getKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return (SecretKey) ks.getKey(KEY_ALIAS, null);
    }

    private void deleteKey() {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
        }
    }

    private boolean hasBlob() {
        return prefs().contains(PREF_BLOB) && prefs().contains(PREF_IV);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private FragmentActivity activity() {
        return getActivity() instanceof FragmentActivity ? (FragmentActivity) getActivity() : null;
    }

    private interface Action {
        void run() throws Exception;
    }
}
