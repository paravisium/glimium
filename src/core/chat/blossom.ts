/**
 * Mode d’envoi « rapide » des médias (GLIMIUM-PROTOCOLE.md §4.1) :
 * le fichier est chiffré sur l’appareil (AES-256-GCM, clé jetable), déposé en un seul
 * envoi sur un serveur média Blossom, et seuls l’adresse + la clé partent dans le
 * message privé (kind 15, NIP-17). Le serveur ne voit que du chiffré.
 *
 * Fonctionne dans le navigateur et sous Node (WebCrypto) : testable hors ligne.
 */
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { isLocalHost } from '@/lib/local-net';

/** Serveurs essayés dans l’ordre (le premier qui accepte gagne). */
export const DEFAULT_BLOSSOM = ['https://blossom.band', 'https://nostr.download', 'https://blossom.primal.net'];
/** Taille max en mode rapide (les serveurs gratuits plafonnent souvent plus bas : on bascule alors). */
export const FAST_MAX = 100 * 1024 * 1024;

const subtle = globalThis.crypto.subtle;

export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const buf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await subtle.digest('SHA-256', buf(bytes))));
}

export interface Sealed {
  cipher: Uint8Array;
  key: string;
  nonce: string;
  /** sha256 du chiffré (adresse Blossom) */
  x: string;
  /** sha256 de l’original */
  ox: string;
}

/** AES-256-GCM, tag de 16 octets à la fin (même format que l’outil glimium-bot). */
export async function sealMedia(plain: Uint8Array): Promise<Sealed> {
  const key = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const k = await subtle.importKey('raw', buf(key), 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, k, buf(plain)));
  return { cipher, key: toHex(key), nonce: toHex(nonce), x: await sha256Hex(cipher), ox: await sha256Hex(plain) };
}

export async function openMedia(cipher: Uint8Array, keyHex: string, nonceHex: string): Promise<Uint8Array> {
  const k = await subtle.importKey('raw', buf(fromHex(keyHex)), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: buf(fromHex(nonceHex)) }, k, buf(cipher)));
}

function b64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const c of bytes) bin += String.fromCharCode(c);
  return btoa(bin);
}

/**
 * Autorisation Blossom (kind 24242) signée par une clé JETABLE :
 * le serveur ne peut pas relier le dépôt à ton identité.
 */
export function blossomAuth(x: string, verb: 'upload' | 'delete' = 'upload', ttl = 600): string {
  const now = Math.floor(Date.now() / 1000);
  const ev = finalizeEvent(
    { kind: 24242, created_at: now, content: 'Glimium', tags: [['t', verb], ['x', x], ['expiration', String(now + ttl)]] },
    generateSecretKey(),
  );
  return 'Nostr ' + b64(JSON.stringify(ev));
}

export class MediaError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

const cleanBase = (s: string) => s.trim().replace(/\/+$/, '');
export function validServer(s: string): boolean {
  const base = cleanBase(s);
  return (
    /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s]*)?$/i.test(base) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s]*)?$/i.test(base)
  );
}

/** PUT /upload avec suivi de progression. Renvoie l’URL publique du blob chiffré. */
export function uploadBlob(server: string, s: Sealed, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<string> {
  const base = cleanBase(server);
  if (!validServer(base)) return Promise.reject(new MediaError('bad-server'));
  const headers: Record<string, string> = {
    Authorization: blossomAuth(s.x),
    'Content-Type': 'application/octet-stream',
    'X-SHA-256': s.x,
  };
  const check = (status: number, body: string): string => {
    if (status < 200 || status >= 300) throw new MediaError('refused', `${status} ${body.slice(0, 120)}`);
    let desc: { url?: string; sha256?: string } = {};
    try {
      desc = JSON.parse(body);
    } catch {
      /* certains serveurs répondent vide */
    }
    if (desc.sha256 && desc.sha256 !== s.x) throw new MediaError('mismatch');
    const url = desc.url && /^https?:\/\//.test(desc.url) ? desc.url : `${base}/${s.x}`;
    return url;
  };
  if (typeof XMLHttpRequest !== 'undefined') {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `${base}/upload`);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.timeout = 120_000;
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        try {
          resolve(check(xhr.status, xhr.responseText || ''));
        } catch (e) {
          reject(e);
        }
      };
      xhr.onerror = () => reject(new MediaError('network'));
      xhr.ontimeout = () => reject(new MediaError('timeout'));
      signal?.addEventListener('abort', () => xhr.abort());
      xhr.send(new Blob([buf(s.cipher)]));
    });
  }
  return fetch(`${base}/upload`, { method: 'PUT', headers, body: buf(s.cipher), signal }).then(async (r) => {
    onProgress?.(1);
    return check(r.status, await r.text());
  });
}

/** Essaie chaque serveur jusqu’à ce que l’un accepte. */
export async function uploadAnywhere(servers: string[], s: Sealed, onProgress?: (p: number) => void): Promise<string> {
  let last: unknown = new MediaError('no-server');
  for (const srv of servers) {
    try {
      return await uploadBlob(srv, s, onProgress);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Télécharge en suivant la progression, puis vérifie l’empreinte du chiffré. */
export async function downloadBlob(url: string, x: string, onProgress?: (p: number) => void, max = FAST_MAX + 64): Promise<Uint8Array> {
  if (!validServer(url)) throw new MediaError('bad-url');
  const res = await fetch(url);
  if (!res.ok) throw new MediaError('download', String(res.status));
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > max) throw new MediaError('too-big');
  let out: Uint8Array;
  if (res.body && 'getReader' in res.body) {
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      if (got > max) throw new MediaError('too-big');
      if (total) onProgress?.(got / total);
    }
    out = new Uint8Array(got);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
  } else {
    out = new Uint8Array(await res.arrayBuffer());
  }
  onProgress?.(1);
  if ((await sha256Hex(out)) !== x) throw new MediaError('hash');
  return out;
}

export interface RemoteFile {
  url: string;
  mime: string;
  algo: string;
  key: string;
  nonce: string;
  x: string;
  ox: string;
  size: number;
  name: string;
  dim?: string;
}

/** Tags du kind 15 (NIP-17). */
export function fileTags(f: RemoteFile): string[][] {
  const tags = [
    ['file-type', f.mime],
    ['encryption-algorithm', 'aes-gcm'],
    ['decryption-key', f.key],
    ['decryption-nonce', f.nonce],
    ['x', f.x],
    ['ox', f.ox],
    ['size', String(f.size)],
    ['name', f.name],
  ];
  if (f.dim) tags.push(['dim', f.dim]);
  return tags;
}

const HEX = (n: number) => new RegExp(`^[0-9a-f]{${n}}$`);

/** Lit un kind 15 ; null si incomplet, non chiffré ou algorithme inconnu. */
export function parseFileRumor(r: { content: string; tags: string[][] }): RemoteFile | null {
  const tag = (k: string) => r.tags.find((t) => t[0] === k)?.[1] ?? '';
  const url = r.content.trim();
  const algo = tag('encryption-algorithm').toLowerCase();
  const f: RemoteFile = {
    url,
    mime: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(tag('file-type')) ? tag('file-type').toLowerCase() : 'application/octet-stream',
    algo,
    key: tag('decryption-key').toLowerCase(),
    nonce: tag('decryption-nonce').toLowerCase(),
    x: tag('x').toLowerCase(),
    ox: tag('ox').toLowerCase(),
    size: Number(tag('size')) || 0,
    name: tag('name').slice(0, 120) || 'fichier',
    dim: /^\d{1,5}x\d{1,5}$/.test(tag('dim')) ? tag('dim') : undefined,
  };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || isLocalHost(parsed.hostname)) return null;
  } catch {
    return null;
  }
  if (algo !== 'aes-gcm') return null;
  if (!HEX(64).test(f.key) || !HEX(24).test(f.nonce) || !HEX(64).test(f.x)) return null;
  if (f.ox && !HEX(64).test(f.ox)) f.ox = '';
  return f;
}

/** Récupère et déchiffre ; vérifie l’empreinte de l’original quand elle est fournie. */
export async function fetchRemoteFile(f: RemoteFile, onProgress?: (p: number) => void): Promise<Uint8Array> {
  const cipher = await downloadBlob(f.url, f.x, onProgress);
  let plain: Uint8Array;
  try {
    plain = await openMedia(cipher, f.key, f.nonce);
  } catch {
    throw new MediaError('decrypt');
  }
  if (f.ox && (await sha256Hex(plain)) !== f.ox) throw new MediaError('hash');
  return plain;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}
