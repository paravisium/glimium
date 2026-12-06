import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { DROP_OBFUSCATION_KEY_HEX } from '@/core/network/drop-config';

/** Préfixe d’une boîte aux lettres Catacombium. */
export const DROP_PREFIX = 'CATACOMB1.';

export interface DropPayload {
  v: 1;
  /** Relais proposés (wss://…). */
  relays: string[];
  /** Date de publication (secondes). Une liste plus ancienne que la dernière acceptée est ignorée. */
  t: number;
  /** Clé publique du signataire (hex). */
  pk: string;
  /** Signature Schnorr (hex) de `dropDigest`. */
  sig: string;
}

export interface VerifiedDrop {
  relays: string[];
  t: number;
  pk: string;
}

const WSS_ONLY = /^wss:\/\/[a-z0-9.-]+(:\d{1,5})?(\/[^\s"'<>]*)?$/i;

function cleanRelays(relays: unknown): string[] {
  if (!Array.isArray(relays)) return [];
  return [...new Set(relays.filter((r): r is string => typeof r === 'string' && WSS_ONLY.test(r.trim())).map((r) => r.trim()))].slice(0, 32);
}

export function dropDigest(relays: string[], t: number): Uint8Array {
  return sha256(utf8ToBytes(`catacombium-drop|1|${t}|${relays.join(',')}`));
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let keyPromise: Promise<CryptoKey> | null = null;
function obfuscationKey(): Promise<CryptoKey> {
  keyPromise ??= crypto.subtle.importKey('raw', new Uint8Array(hexToBytes(DROP_OBFUSCATION_KEY_HEX)), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  return keyPromise;
}

/** Fabrique une boîte signée (côté éditeur, via le script). */
export async function encodeDrop(secretKeyHex: string, relays: string[], t = Math.floor(Date.now() / 1000)): Promise<string> {
  const list = cleanRelays(relays);
  if (!list.length) throw new Error('aucun relais wss:// valide');
  const sk = hexToBytes(secretKeyHex);
  const pk = bytesToHex(schnorr.getPublicKey(sk));
  const sig = bytesToHex(schnorr.sign(dropDigest(list, t), sk));
  const payload: DropPayload = { v: 1, relays: list, t, pk, sig };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await obfuscationKey(), new Uint8Array(utf8ToBytes(JSON.stringify(payload)))),
  );
  const blob = new Uint8Array(iv.length + ct.length);
  blob.set(iv);
  blob.set(ct, iv.length);
  return DROP_PREFIX + b64url(blob);
}

/** Trouve et vérifie toutes les boîtes présentes dans un texte (fichier, TXT, ENS…). */
export async function decodeDrops(text: string, trusted: string[]): Promise<VerifiedDrop[]> {
  const out: VerifiedDrop[] = [];
  if (!trusted.length) return out;
  const allowed = new Set(trusted.map((k) => k.toLowerCase()));
  const re = /CATACOMB1\.([A-Za-z0-9_-]{40,})/g;
  for (const m of text.matchAll(re)) {
    try {
      const blob = unb64url(m[1]);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(blob.slice(0, 12)) },
        await obfuscationKey(),
        new Uint8Array(blob.slice(12)),
      );
      const p = JSON.parse(new TextDecoder().decode(plain)) as Partial<DropPayload>;
      if (p.v !== 1 || typeof p.t !== 'number' || typeof p.pk !== 'string' || typeof p.sig !== 'string') continue;
      if (!allowed.has(p.pk.toLowerCase())) continue;
      const relays = cleanRelays(p.relays);
      if (!relays.length || relays.length !== (p.relays as unknown[]).length) continue;
      if (!schnorr.verify(hexToBytes(p.sig), dropDigest(relays, p.t), hexToBytes(p.pk))) continue;
      if (p.t > Math.floor(Date.now() / 1000) + 3600) continue;
      out.push({ relays, t: p.t, pk: p.pk.toLowerCase() });
    } catch {
      /* boîte abîmée ou falsifiée : ignorée */
    }
  }
  return out;
}

/** Découpe une boîte en morceaux de 255 caractères pour un enregistrement DNS TXT. */
export function splitForTxt(drop: string): string[] {
  const parts: string[] = [];
  for (let i = 0; i < drop.length; i += 255) parts.push(drop.slice(i, i + 255));
  return parts;
}
