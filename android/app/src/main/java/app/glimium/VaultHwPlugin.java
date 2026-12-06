package app.glimium;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Pont coffre matériel : src/lib/native-vault-hw.ts, src/core/crypto/vault.ts */
@CapacitorPlugin(name = "GlimiumVaultHw")
public class VaultHwPlugin extends Plugin {

    @PluginMethod
    public void available(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ok", DeviceVault.available());
        call.resolve(o);
    }

    @PluginMethod
    public void seal(PluginCall call) {
        String data = call.getString("data", "");
        if (data == null || data.isEmpty()) {
            call.reject("data manquant");
            return;
        }
        try {
            byte[] plain = Base64.decode(data, Base64.NO_WRAP);
            DeviceVault.Sealed s = DeviceVault.seal(plain);
            JSObject o = new JSObject();
            o.put("blob", Base64.encodeToString(s.blob, Base64.NO_WRAP));
            o.put("iv", Base64.encodeToString(s.iv, Base64.NO_WRAP));
            call.resolve(o);
        } catch (Exception e) {
            call.reject("scellement impossible");
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        String blobB64 = call.getString("blob", "");
        String ivB64 = call.getString("iv", "");
        if (blobB64 == null || ivB64 == null || blobB64.isEmpty() || ivB64.isEmpty()) {
            call.reject("blob/iv manquant");
            return;
        }
        try {
            byte[] plain = DeviceVault.open(
                    Base64.decode(blobB64, Base64.NO_WRAP),
                    Base64.decode(ivB64, Base64.NO_WRAP));
            JSObject o = new JSObject();
            o.put("data", Base64.encodeToString(plain, Base64.NO_WRAP));
            call.resolve(o);
        } catch (Exception e) {
            call.reject("ouverture impossible");
        }
    }

    @PluginMethod
    public void wipe(PluginCall call) {
        DeviceVault.wipe();
        DeviceVault.clearInboxSk(getContext());
        call.resolve();
    }
}