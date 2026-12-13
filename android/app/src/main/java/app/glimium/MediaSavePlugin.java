package app.glimium;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Enregistre des vidéos, images et fichiers dans le stockage public Android (Galerie / Téléchargements)
 * par morceaux base64 afin de supporter les grosses vidéos (> 20 Mo) sans saturation mémoire.
 */
@CapacitorPlugin(name = "GlimiumMediaSave")
public class MediaSavePlugin extends Plugin {
    private static class Pending {
        final OutputStream out;
        final Uri uri;
        final String displayName;
        Pending(OutputStream out, Uri uri, String displayName) {
            this.out = out;
            this.uri = uri;
            this.displayName = displayName;
        }
    }

    private final Map<String, Pending> sessions = new ConcurrentHashMap<>();

    @PluginMethod
    public void begin(PluginCall call) {
        String filename = call.getString("filename", "glimium-" + System.currentTimeMillis() + ".bin");
        String mime = call.getString("mime", "application/octet-stream");
        if (filename == null || filename.trim().isEmpty()) {
            filename = "glimium-" + System.currentTimeMillis() + ".bin";
        }
        filename = filename.replaceAll("[\\\\/:*?\"<>|]+", "-");
        if (mime == null || mime.trim().isEmpty()) mime = "application/octet-stream";

        try {
            OutputStream out;
            Uri uri = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                Uri collection;
                if (mime.startsWith("video/")) {
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Glimium");
                    collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                } else if (mime.startsWith("image/")) {
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Glimium");
                    collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                } else {
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Glimium");
                    collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                }

                uri = resolver.insert(collection, values);
                if (uri == null) {
                    call.reject("Impossible de créer le fichier dans MediaStore");
                    return;
                }
                out = resolver.openOutputStream(uri);
                if (out == null) {
                    resolver.delete(uri, null, null);
                    call.reject("Impossible d'ouvrir le flux de sortie");
                    return;
                }
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Glimium");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, filename);
                out = new FileOutputStream(f);
            }

            String id = UUID.randomUUID().toString();
            sessions.put(id, new Pending(out, uri, filename));
            JSObject ret = new JSObject();
            ret.put("id", id);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erreur création fichier : " + e.getMessage());
        }
    }

    @PluginMethod
    public void chunk(PluginCall call) {
        String id = call.getString("id", "");
        String b64 = call.getString("data", "");
        Pending p = sessions.get(id);
        if (p == null) {
            call.reject("Session d'écriture introuvable");
            return;
        }
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            p.out.write(bytes);
            call.resolve();
        } catch (Exception e) {
            abortSession(id);
            call.reject("Erreur écriture : " + e.getMessage());
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        String id = call.getString("id", "");
        Pending p = sessions.remove(id);
        if (p == null) {
            call.reject("Session d'écriture introuvable");
            return;
        }
        try {
            p.out.flush();
            p.out.close();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && p.uri != null) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContext().getContentResolver().update(p.uri, done, null, null);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filename", p.displayName);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erreur finalisation : " + e.getMessage());
        }
    }

    private void abortSession(String id) {
        Pending p = sessions.remove(id);
        if (p == null) return;
        try { p.out.close(); } catch (Exception ignored) {}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && p.uri != null) {
            try { getContext().getContentResolver().delete(p.uri, null, null); } catch (Exception ignored) {}
        }
    }
}
