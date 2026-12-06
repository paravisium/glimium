import { finalizeEvent, getEventHash, verifyEvent } from 'nostr-tools/pure';
import { getSecretKey } from '@/core/crypto/vault';
import { bytesToHex } from '@/lib/bytes';

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return bytesToHex(new Uint8Array(digest));
}

async function latestBitcoinHash(): Promise<string> {
  try {
    const res = await fetch('https://mempool.space/api/blocks/tip/hash', { cache: 'no-store' });
    if (!res.ok) throw new Error('tip');
    return (await res.text()).trim();
  } catch {
    return `nostr-time:${Math.floor(Date.now() / 1000)}`;
  }
}

export interface ProofOfCapture {
  sha256: string;
  timestamp: number;
  block_hash: string;
  sig: string;
  tag: string[];
}

export async function certifyCapture(file: Blob): Promise<ProofOfCapture> {
  const buf = await file.arrayBuffer();
  const sha = await sha256Hex(buf);
  const timestamp = Math.floor(Date.now() / 1000);
  const block_hash = await latestBitcoinHash();
  const sk = getSecretKey();
  const ev = finalizeEvent(
    {
      kind: 27235,
      created_at: timestamp,
      tags: [
        ['poc', sha, String(timestamp), block_hash],
        ['m', file.type || 'application/octet-stream'],
      ],
      content: sha,
    },
    sk,
  );
  const tag = ['poc', sha, String(timestamp), block_hash, ev.sig];
  return { sha256: sha, timestamp, block_hash, sig: ev.sig, tag };
}

const pocCache = new Map<string, boolean>();

export function verifyProofOfCapture(pubkey: string, tag: string[], mime = 'application/octet-stream'): boolean {
  if (tag[0] !== 'poc' || tag.length < 5) return false;
  const [, sha, ts, block, sig] = tag;
  if (!sha || !ts || !block || !sig || !pubkey) return false;
  const cacheKey = `${pubkey}:${sha}:${ts}:${sig}:${mime}`;
  const cached = pocCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const timestamp = Number(ts);
  if (!Number.isFinite(timestamp)) {
    pocCache.set(cacheKey, false);
    return false;
  }
  const unsigned = {
    kind: 27235,
    created_at: timestamp,
    tags: [
      ['poc', sha, ts, block],
      ['m', mime || 'application/octet-stream'],
    ],
    content: sha,
    pubkey,
  };
  const ev = { ...unsigned, id: getEventHash(unsigned), sig };
  let ok = false;
  try {
    ok = verifyEvent(ev);
  } catch {
    ok = false;
  }
  pocCache.set(cacheKey, ok);
  return ok;
}
