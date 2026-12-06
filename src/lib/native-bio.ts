/**
 * Empreinte Android (Keystore + BiometricPrompt).
 * Sur le web / le bureau : indisponible — on garde WebAuthn.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

interface Native {
  available(): Promise<{ ok: boolean; enrolled: boolean }>;
  enroll(opts: { secret: string }): Promise<void>;
  unlock(): Promise<{ secret: string }>;
  clear(): Promise<void>;
}

const Native = registerPlugin<Native>('GlimiumBio');

export function nativeBioPlatform(): boolean {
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

export async function nativeBioAvailable(): Promise<boolean> {
  if (!nativeBioPlatform()) return false;
  try {
    const s = await Native.available();
    return !!s.ok;
  } catch {
    return false;
  }
}

export async function nativeBioEnroll(secret: Uint8Array): Promise<void> {
  await Native.enroll({ secret: b64(secret) });
}

export async function nativeBioUnlock(): Promise<Uint8Array> {
  const s = await Native.unlock();
  if (!s?.secret) throw new Error('empreinte refusée');
  return unb64(s.secret);
}

export async function nativeBioClear(): Promise<void> {
  if (!nativeBioPlatform()) return;
  try {
    await Native.clear();
  } catch {
    /* déjà vide */
  }
}
