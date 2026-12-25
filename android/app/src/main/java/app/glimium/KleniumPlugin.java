package app.glimium;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Communication Bluetooth Low Energy (BLE GATT) avec une clé matérielle Klenium (ESP32-C3).
 * Aucun secret ne quitte la clé : seul le défi-réponse HMAC-SHA256 transite après appui physique.
 */
@CapacitorPlugin(
    name = "GlimiumKlenium",
    permissions = {
        @Permission(
            alias = "ble",
            strings = {
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT
            }
        )
    }
)
public class KleniumPlugin extends Plugin {
    private static final UUID SERVICE_UUID = UUID.fromString("4b4c454e-4955-4d31-8000-00805f9b34fb");
    private static final UUID CHAR_RX_UUID = UUID.fromString("4b4c454e-4955-4d31-8001-00805f9b34fb");
    private static final UUID CHAR_TX_UUID = UUID.fromString("4b4c454e-4955-4d31-8002-00805f9b34fb");
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private final Handler handler = new Handler(Looper.getMainLooper());
    private String pendingOp = null;

    private boolean hasBlePermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
            && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void probe(PluginCall call) {
        if (!hasBlePermission()) {
            pendingOp = "probe";
            requestPermissionForAlias("ble", call, "blePermsCallback");
            return;
        }
        runExchange(call, "{\"cmd\":\"info\"}", false, 8000);
    }

    @PluginMethod
    public void challenge(PluginCall call) {
        String pk = call.getString("pk", "");
        if (pk == null || !pk.matches("^[0-9a-f]{64}$")) {
            call.reject("Clé de session invalide");
            return;
        }
        String salt = call.getString("salt", "");
        if (salt == null || !salt.matches("^[0-9a-fA-F]{64}$")) {
            call.reject("salt invalide");
            return;
        }
        if (!hasBlePermission()) {
            pendingOp = "challenge";
            requestPermissionForAlias("ble", call, "blePermsCallback");
            return;
        }
        runExchange(call, "{\"cmd\":\"unlock2\",\"pk\":\"" + pk + "\",\"salt\":\"" + salt.toLowerCase() + "\"}", true, 22000);
    }

    @PermissionCallback
    private void blePermsCallback(PluginCall call) {
        if (getPermissionState("ble") != PermissionState.GRANTED && !hasBlePermission()) {
            call.reject("Permission Bluetooth refusée");
            return;
        }
        String op = pendingOp;
        pendingOp = null;
        if ("challenge".equals(op)) {
            challenge(call);
        } else {
            probe(call);
        }
    }

    @SuppressLint("MissingPermission")
    private void runExchange(PluginCall call, String cmdJson, boolean expectResponse, long totalTimeoutMs) {
        BluetoothManager bm = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
        if (adapter == null || !adapter.isEnabled()) {
            call.reject("Active le Bluetooth pour utiliser ta clé Klenium");
            return;
        }
        BluetoothLeScanner scanner = adapter.getBluetoothLeScanner();
        if (scanner == null) {
            call.reject("Scanner BLE indisponible");
            return;
        }

        final AtomicBoolean done = new AtomicBoolean(false);
        final BluetoothGatt[] gattRef = new BluetoothGatt[1];
        final ScanCallback[] scanRef = new ScanCallback[1];

        Runnable cleanup = () -> {
            try {
                if (scanRef[0] != null) scanner.stopScan(scanRef[0]);
            } catch (Exception ignored) {}
            try {
                if (gattRef[0] != null) {
                    gattRef[0].disconnect();
                    gattRef[0].close();
                    gattRef[0] = null;
                }
            } catch (Exception ignored) {}
        };

        Runnable timeoutTask = () -> {
            if (done.compareAndSet(false, true)) {
                cleanup.run();
                call.reject(expectResponse
                    ? "Temps écoulé : rapproche ta clé Klenium et appuie sur le bouton"
                    : "Aucune clé Klenium détectée en Bluetooth");
            }
        };
        handler.postDelayed(timeoutTask, totalTimeoutMs);

        Runnable finishOk = () -> handler.removeCallbacks(timeoutTask);

        scanRef[0] = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                if (done.get()) return;
                BluetoothDevice dev = result.getDevice();
                if (dev == null) return;
                try { scanner.stopScan(this); } catch (Exception ignored) {}

                final StringBuilder rxBuf = new StringBuilder();
                BluetoothGattCallback gattCb = new BluetoothGattCallback() {
                    @Override
                    public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                        if (newState == BluetoothProfile.STATE_CONNECTED) {
                            gatt.requestMtu(247);
                        } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                            if (done.compareAndSet(false, true)) {
                                finishOk.run();
                                cleanup.run();
                                call.reject("Clé Klenium déconnectée");
                            }
                        }
                    }

                    @Override
                    public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
                        // The v2 envelope and newline must fit in one ATT notification.
                        if (expectResponse && (status != BluetoothGatt.GATT_SUCCESS || mtu < 208)) {
                            if (done.compareAndSet(false, true)) {
                                finishOk.run();
                                cleanup.run();
                                call.reject("Taille de paquet Bluetooth insuffisante pour Klenium v2");
                            }
                            return;
                        }
                        gatt.discoverServices();
                    }

                    @Override
                    public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                        BluetoothGattService svc = gatt.getService(SERVICE_UUID);
                        if (svc == null) {
                            if (done.compareAndSet(false, true)) {
                                finishOk.run();
                                cleanup.run();
                                call.reject("Service Klenium introuvable");
                            }
                            return;
                        }
                        BluetoothGattCharacteristic tx = svc.getCharacteristic(CHAR_TX_UUID);
                        if (tx == null) return;
                        gatt.setCharacteristicNotification(tx, true);
                        BluetoothGattDescriptor cccd = tx.getDescriptor(CCCD_UUID);
                        if (cccd != null) {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                            } else {
                                cccd.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                                gatt.writeDescriptor(cccd);
                            }
                        }
                    }

                    @Override
                    public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor descriptor, int status) {
                        BluetoothGattService svc = gatt.getService(SERVICE_UUID);
                        BluetoothGattCharacteristic rx = svc != null ? svc.getCharacteristic(CHAR_RX_UUID) : null;
                        if (rx == null) return;
                        byte[] payload = (cmdJson + "\n").getBytes(StandardCharsets.UTF_8);
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            gatt.writeCharacteristic(rx, payload, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
                        } else {
                            rx.setValue(payload);
                            gatt.writeCharacteristic(rx);
                        }
                    }

                    private void handleBytes(byte[] data) {
                        if (data == null || done.get()) return;
                        rxBuf.append(new String(data, StandardCharsets.UTF_8));
                        int nl;
                        while ((nl = rxBuf.indexOf("\n")) >= 0) {
                            String line = rxBuf.substring(0, nl).trim();
                            rxBuf.delete(0, nl + 1);
                            int brace = line.indexOf('{');
                            if (brace < 0) continue;
                            try {
                                JSONObject j = new JSONObject(line.substring(brace));
                                if (expectResponse && "touch".equals(j.optString("status"))) {
                                    continue;
                                }
                                if (!j.optBoolean("ok", false)) {
                                    String err = j.optString("error", "refusé");
                                    if (done.compareAndSet(false, true)) {
                                        finishOk.run();
                                        cleanup.run();
                                        call.reject("timeout".equals(err)
                                            ? "Temps écoulé : appuie sur le bouton de ta clé Klenium"
                                            : err);
                                    }
                                    return;
                                }
                                JSObject res = new JSObject();
                                res.put("id", j.optString("id", ""));
                                if (expectResponse) {
                                    res.put("box", j.optString("box", ""));
                                } else {
                                    res.put("fw", j.optString("fw", "1.0.0"));
                                    res.put("proto", j.optString("proto", "klenium-v1"));
                                    res.put("port", "BLE");
                                }
                                if (done.compareAndSet(false, true)) {
                                    finishOk.run();
                                    cleanup.run();
                                    call.resolve(res);
                                }
                                return;
                            } catch (Exception ignored) {}
                        }
                    }

                    @Override
                    public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, byte[] value) {
                        handleBytes(value);
                    }

                    @Override
                    @SuppressWarnings("deprecation")
                    public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic) {
                        handleBytes(characteristic.getValue());
                    }
                };

                gattRef[0] = dev.connectGatt(getContext(), false, gattCb, BluetoothDevice.TRANSPORT_LE);
            }

            @Override
            public void onScanFailed(int errorCode) {
                if (done.compareAndSet(false, true)) {
                    finishOk.run();
                    cleanup.run();
                    call.reject("Échec scan BLE (" + errorCode + ")");
                }
            }
        };

        ScanFilter filter = new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE_UUID)).build();
        ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        scanner.startScan(Collections.singletonList(filter), settings, scanRef[0]);
    }
}
