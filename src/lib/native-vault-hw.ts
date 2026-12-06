/**
 * Coffre scellé par la puce Android (Keystore), non exportable hors de l’appareil.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

interface VaultHw {
  available(): Promise<{ ok: boolean }>;
  seal(opts: { data: string }): Promise<{ blob: string; iv: string }>;
  open(opts: { blob: string; iv: string }): Promise<{ data: string }>;
  wipe(): Promise<void>;
}

const VaultHw = registerPlugin<VaultHw>('GlimiumVaultHw');

export function nativeVaultHwPlatform(): boolean {
  return Capacitor.getPlatform() === 'android';
}

function b64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]!);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

let cachedOk: boolean | null = null;

export async function nativeVaultHwAvailable(): Promise<boolean> {
  if (!nativeVaultHwPlatform()) return false;
  if (cachedOk !== null) return cachedOk;
  try {
    const s = await VaultHw.available();
    cachedOk = !!s.ok;
    return cachedOk;
  } catch {
    cachedOk = false;
    return false;
  }
}

export async function nativeVaultHwSeal(plain: Uint8Array): Promise<{ data: ArrayBuffer; iv: ArrayBuffer }> {
  const s = await VaultHw.seal({ data: b64(plain) });
  return { data: unb64(s.blob).buffer as ArrayBuffer, iv: unb64(s.iv).buffer as ArrayBuffer };
}

export async function nativeVaultHwOpen(data: ArrayBuffer, iv: ArrayBuffer): Promise<Uint8Array> {
  const s = await VaultHw.open({
    blob: b64(new Uint8Array(data)),
    iv: b64(new Uint8Array(iv)),
  });
  return unb64(s.data);
}

export async function nativeVaultHwWipe(): Promise<void> {
  if (!nativeVaultHwPlatform()) return;
  cachedOk = null;
  try {
    await VaultHw.wipe();
  } catch {
    /* */
  }
}