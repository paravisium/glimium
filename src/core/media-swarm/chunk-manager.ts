/**
 * Découpage et assemblage adressé par contenu (SHA-256) pour les prévisualisations publiques du fil.
 *
 * Note sécurité (audit #6571) :
 *  - Ce module ne sert qu'aux médias PUBLICS du fil (jamais aux MP privés, qui utilisent AES-256-GCM
 *    dans `src/core/chat/blossom.ts`).
 *  - L'ancien XOR à clé répétée dérivée du hash public a été supprimé : il n'offrait aucune
 *    confidentialité. L'intégrité est vérifiée strictement par SHA-256 au réassemblage.
 */
import { db } from '@/core/storage/dexie-db';
import { bytesToHex } from '@/lib/bytes';

export const CHUNK_SIZE = 16 * 1024;
export const MAX_CHUNKS = 512;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return bytesToHex(new Uint8Array(digest));
}

export interface ChunkedFile {
  hash: string;
  chunks: Uint8Array[];
  byteSize: number;
}

export interface MediaManifest {
  hash: string;
  total: number;
  byteSize: number;
  created_at: number;
}

export async function writeManifest(hash: string, total: number, byteSize: number): Promise<void> {
  if (total < 1 || total > MAX_CHUNKS) return;
  await db.media_manifests.put({ hash, total, byteSize, created_at: Date.now() });
}

/** Découpe un média public en fragments vérifiés par SHA-256 (adressage par contenu). */
export async function splitPublicBlob(blob: Blob): Promise<ChunkedFile> {
  const raw = new Uint8Array(await blob.arrayBuffer());
  if (raw.byteLength > MAX_FILE_BYTES) throw new Error('fichier trop lourd');
  const hash = await sha256Hex(raw.buffer as ArrayBuffer);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) {
    chunks.push(raw.slice(i, i + CHUNK_SIZE));
  }
  if (chunks.length > MAX_CHUNKS) throw new Error('trop de fragments');
  return { hash, chunks, byteSize: raw.length };
}

export async function storeChunkAt(
  hash: string,
  index: number,
  data: Uint8Array,
  owned: boolean,
  total?: number,
  byteSize?: number,
): Promise<void> {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_CHUNKS) return;
  if (data.byteLength > CHUNK_SIZE + 64) return;
  const copy = Uint8Array.from(data);
  await db.media_chunks.put({
    id: `${hash}:${index}`,
    hash,
    index,
    bytes: copy.buffer as ArrayBuffer,
    last_accessed: Date.now(),
    byte_size: copy.byteLength,
    owned: owned ? 1 : 0,
  });
  if (total && total > 0) await writeManifest(hash, total, byteSize ?? 0);
}

export async function storeChunks(hash: string, chunks: Uint8Array[], owned: boolean): Promise<void> {
  const byteSize = chunks.reduce((n, c) => n + c.byteLength, 0);
  await writeManifest(hash, chunks.length, byteSize);
  await Promise.all(chunks.map((c, index) => storeChunkAt(hash, index, c, owned, chunks.length, byteSize)));
}

async function assemble(hash: string): Promise<Uint8Array | null> {
  const rows = (await db.media_chunks.where('hash').equals(hash).sortBy('index')).filter((r) => r.index >= 0);
  if (!rows.length) return null;
  const manifest = await db.media_manifests.get(hash);
  const expected = manifest?.total ?? rows.length;
  if (expected < 1 || rows.length !== expected) return null;
  for (let i = 0; i < expected; i++) {
    if (!rows[i] || rows[i].index !== i) return null;
  }
  const parts = rows.map((r) => new Uint8Array(r.bytes));
  const total = parts.reduce((n, p) => n + p.length, 0);
  if (manifest?.byteSize && manifest.byteSize !== total) return null;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  const got = await sha256Hex(out.buffer as ArrayBuffer);
  if (got !== hash) return null;
  return out;
}

export async function readFile(hash: string): Promise<Blob | null> {
  const out = await assemble(hash);
  if (!out) return null;
  await db.media_chunks.where('hash').equals(hash).modify({ last_accessed: Date.now() });
  return new Blob([out.buffer as ArrayBuffer]);
}

export async function hasHash(hash: string): Promise<boolean> {
  return (await assemble(hash)) !== null;
}

export async function cacheUsage(): Promise<number> {
  const rows = await db.media_chunks.toArray();
  return rows.reduce((n, r) => n + r.byte_size, 0);
}
