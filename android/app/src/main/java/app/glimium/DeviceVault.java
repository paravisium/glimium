package app.glimium;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Clé AES matérielle (Android Keystore), non exportable : les données copiées hors du téléphone
 * ne se déchiffrent pas (audit sécurité nov. 2026, points 5 et 7).
 */
final class DeviceVault {
    static final String KEY_ALIAS = "glimium.device.v1";
    static final String TRANSFORMATION = "AES/GCM/NoPadding";
    static final int GCM_TAG_BITS = 128;
    static final String PREFS_INBOX = "glimium_device_vault";
    static final String PREF_INBOX_SK = "sk_blob";
    static final String PREF_INBOX_IV = "sk_iv";
    static final String PREF_LISTS_BLOB = "lists_blob";
    static final String PREF_LISTS_IV = "lists_iv";

    private DeviceVault() {
    }

    static boolean available() {
        try {
            ensureKey();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static void ensureKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return;
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            b.setUnlockedDeviceRequired(true);
        }
        gen.init(b.build());
        gen.generateKey();
    }

    static SecretKey key() throws Exception {
        ensureKey();
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return (SecretKey) ks.getKey(KEY_ALIAS, null);
    }

    static Sealed seal(byte[] plain) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] out = cipher.doFinal(plain);
        return new Sealed(out, iv);
    }

    static byte[] open(byte[] blob, byte[] iv) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        return cipher.doFinal(blob);
    }

    static void wipe() {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
        }
    }

    /**
     * Audit sécurité H1 : la nsec principale ne doit JAMAIS être persistée hors du verrou PIN.
     * On ne garde que le nettoyage d'éventuels anciens blobs sk_blob/sk_iv d'avant la 0.1.31.
     */
    static void clearInboxSkOnly(Context ctx) {
        prefs(ctx).edit()
                .remove(PREF_INBOX_SK)
                .remove(PREF_INBOX_IV)
                .apply();
    }

    static void saveInboxLists(Context ctx, String json) {
        if (json == null || json.isEmpty()) return;
        try {
            Sealed s = seal(json.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            prefs(ctx).edit()
                    .putString(PREF_LISTS_BLOB, Base64.encodeToString(s.blob, Base64.NO_WRAP))
                    .putString(PREF_LISTS_IV, Base64.encodeToString(s.iv, Base64.NO_WRAP))
                    .apply();
        } catch (Exception ignored) {
            /* */
        }
    }

    static String loadInboxLists(Context ctx) {
        try {
            String blobB64 = prefs(ctx).getString(PREF_LISTS_BLOB, "");
            String ivB64 = prefs(ctx).getString(PREF_LISTS_IV, "");
            if (blobB64.isEmpty() || ivB64.isEmpty()) return null;
            byte[] plain = open(
                    Base64.decode(blobB64, Base64.NO_WRAP),
                    Base64.decode(ivB64, Base64.NO_WRAP));
            return new String(plain, java.nio.charset.StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    static void clearInboxSk(Context ctx) {
        prefs(ctx).edit()
                .remove(PREF_INBOX_SK)
                .remove(PREF_INBOX_IV)
                .remove(PREF_LISTS_BLOB)
                .remove(PREF_LISTS_IV)
                .apply();
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS_INBOX, Context.MODE_PRIVATE);
    }

    private static byte[] hexToBytes(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String bytesToHex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    static final class Sealed {
        final byte[] blob;
        final byte[] iv;

        Sealed(byte[] blob, byte[] iv) {
            this.blob = blob;
            this.iv = iv;
        }
    }
}