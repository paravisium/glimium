/**
 * Pont multi-plateformes vers une clé matérielle Klenium (ESP32-C3) :
 *  - Bureau Tauri (Linux/Windows) : USB-C Série via Rust (`klenium_probe` / `klenium_challenge`)
 *  - Android Capacitor : Bluetooth Low Energy GATT via `GlimiumKlenium` (`KleniumPlugin.java`)
 *  - Navigateur (Chrome/Brave) : Web Bluetooth GATT si disponible
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface KleniumDeviceInfo {
  id: string;
  fw: string;
  proto: string;
  port?: string;
}

export interface KleniumChallengeResponse {
  id: string;
  response: string;
}

interface KleniumPluginApi {
  probe(): Promise<KleniumDeviceInfo>;
  challenge(opts: { salt: string }): Promise<KleniumChallengeResponse>;
}

const NativeBle = registerPlugin<KleniumPluginApi>('GlimiumKlenium');

const BLE_SERVICE = '4b4c454e-4955-4d31-8000-00805f9b34fb';
const BLE_RX = '4b4c454e-4955-4d31-8001-00805f9b34fb';
const BLE_TX = '4b4c454e-4955-4d31-8002-00805f9b34fb';

export type KleniumTransport = 'tauri-usb' | 'android-ble' | 'web-ble' | 'none';

export function kleniumTransport(): KleniumTransport {
  if (typeof window === 'undefined') return 'none';
  if ('__TAURI_INTERNALS__' in window) return 'tauri-usb';
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return 'android-ble';
  if (typeof navigator !== 'undefined' && 'bluetooth' in navigator) return 'web-ble';
  return 'none';
}

export function kleniumSupported(): boolean {
  return kleniumTransport() !== 'none';
}

async function webBleExchange<T>(cmdJson: string, expectResponse: boolean, timeoutMs: number): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bt = (navigator as any).bluetooth;
  if (!bt) throw new Error('Web Bluetooth indisponible');
  const dev = await bt.requestDevice({ filters: [{ services: [BLE_SERVICE] }] });
  const server = await dev.gatt.connect();
  try {
    const svc = await server.getPrimaryService(BLE_SERVICE);
    const rx = await svc.getCharacteristic(BLE_RX);
    const tx = await svc.getCharacteristic(BLE_TX);
    const dec = new TextDecoder();
    const enc = new TextEncoder();
    let buf = '';

    const reply = await new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error(expectResponse ? 'Temps écoulé : appuie sur le bouton de ta clé Klenium' : 'Délai dépassé'));
      }, timeoutMs);

      const onVal = (e: Event) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dv = (e.target as any)?.value as DataView | undefined;
        if (!dv) return;
        buf += dec.decode(dv.buffer, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          const brace = line.indexOf('{');
          if (brace < 0) continue;
          try {
            const j = JSON.parse(line.slice(brace));
            if (expectResponse && j.status === 'touch') continue;
            window.clearTimeout(timer);
            tx.removeEventListener('characteristicvaluechanged', onVal);
            if (!j.ok) {
              reject(new Error(j.error === 'timeout' ? 'Temps écoulé : appuie sur le bouton de ta clé Klenium' : j.error || 'Refusé'));
              return;
            }
            resolve(j as T);
            return;
          } catch {
            /* ignore */
          }
        }
      };

      tx.addEventListener('characteristicvaluechanged', onVal);
      void tx
        .startNotifications()
        .then(() => rx.writeValue(enc.encode(`${cmdJson}\n`)))
        .catch((err: unknown) => {
          window.clearTimeout(timer);
          reject(err);
        });
    });
    return reply;
  } finally {
    try {
      dev.gatt?.disconnect();
    } catch {
      /* ignore */
    }
  }
}

export async function probeKleniumKey(): Promise<KleniumDeviceInfo | null> {
  const tr = kleniumTransport();
  if (tr === 'tauri-usb') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KleniumDeviceInfo | null>('klenium_probe');
  }
  if (tr === 'android-ble') {
    return NativeBle.probe();
  }
  if (tr === 'web-ble') {
    return webBleExchange<KleniumDeviceInfo>('{"cmd":"info"}', false, 10_000);
  }
  return null;
}

export async function challengeKleniumKey(saltHex: string): Promise<KleniumChallengeResponse> {
  const tr = kleniumTransport();
  if (tr === 'tauri-usb') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KleniumChallengeResponse>('klenium_challenge', { salt: saltHex });
  }
  if (tr === 'android-ble') {
    return NativeBle.challenge({ salt: saltHex });
  }
  if (tr === 'web-ble') {
    return webBleExchange<KleniumChallengeResponse>(
      JSON.stringify({ cmd: 'challenge', salt: saltHex }),
      true,
      20_000,
    );
  }
  throw new Error('Clé Klenium non prise en charge sur cet appareil');
}
