import { finalizeEvent, type Event as NostrEvent } from 'nostr-tools';
import { getSecretKey } from '@/core/crypto/vault';
import { relayHub } from '@/core/network/relay-pool';
import { CHUNK_SIZE, MAX_CHUNKS, storeChunkAt } from '@/core/media-swarm/chunk-manager';
import { getPowerBudget } from '@/core/media-swarm/battery-governor';
import { isMuted } from '@/core/intelligence/moderation-labels';
import { enforceCacheCap } from '@/core/storage/lru-cleaner';

export const KIND_CHUNK = 24242;
const MAX_B64 = Math.ceil((CHUNK_SIZE * 4) / 3) + 64;

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export async function pushChunksOverRelay(
  hash: string,
  chunks: Uint8Array[],
  byteSize = 0,
  dests: string[] = [],
): Promise<void> {
  if (!getPowerBudget().seeding) return;
  const sk = getSecretKey();
  const now = Math.floor(Date.now() / 1000);
  const total = Math.min(chunks.length, MAX_CHUNKS);
  const destTags = dests.slice(0, 3).map((p) => ['p', p] as [string, string]);
  for (let i = 0; i < total; i++) {
    const ev = finalizeEvent(
      {
        kind: KIND_CHUNK,
        created_at: now,
        tags: [
          ['x', hash],
          ['i', String(i)],
          ['n', String(total)],
          ['size', String(byteSize || chunks.reduce((n, c) => n + c.byteLength, 0))],
          ['expiration', String(now + 120)],
          ...destTags,
        ],
        content: bytesToB64(chunks[i]),
      },
      sk,
    );
    await relayHub.publish(ev);
  }
}

export async function ingestChunkEvent(event: NostrEvent): Promise<void> {
  if (event.kind !== KIND_CHUNK) return;
  const hashEarly = event.tags.find((t) => t[0] === 'x')?.[1];
  if (hashEarly && (await isMuted(hashEarly))) return;
  if (event.content.length > MAX_B64) return;
  const hash = event.tags.find((t) => t[0] === 'x')?.[1];
  const index = Number(event.tags.find((t) => t[0] === 'i')?.[1]);
  const total = Number(event.tags.find((t) => t[0] === 'n')?.[1] ?? '0');
  const byteSize = Number(event.tags.find((t) => t[0] === 'size')?.[1] ?? '0');
  if (!hash || !Number.isInteger(index) || index < 0 || index >= MAX_CHUNKS) return;
  if (total && (total < 1 || total > MAX_CHUNKS || index >= total)) return;
  const raw = b64ToBytes(event.content);
  await storeChunkAt(
    hash,
    index,
    raw,
    false,
    Number.isFinite(total) && total > 0 ? total : undefined,
    Number.isFinite(byteSize) ? byteSize : undefined,
  );
  void enforceCacheCap();
}

export function subscribeChunks(onEvent: (e: NostrEvent) => void): () => void {
  return relayHub.subscribe([{ kinds: [KIND_CHUNK], limit: 50 }], onEvent);
}
