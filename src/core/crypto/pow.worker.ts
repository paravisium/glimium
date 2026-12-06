import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

type PowRequest = {
  id: number;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  bits: number;
};

function leadingZeroBits(hex: string): number {
  let bits = 0;
  for (const ch of hex) {
    const n = parseInt(ch, 16);
    if (n === 0) {
      bits += 4;
      continue;
    }
    bits += Math.clz32(n) - 28;
    break;
  }
  return bits;
}

self.onmessage = (ev: MessageEvent<PowRequest>) => {
  const { id, pubkey, created_at, kind, tags, content, bits } = ev.data;
  let nonce = 0;
  const encoder = new TextEncoder();
  for (;;) {
    const t = [...tags, ['nonce', String(nonce), String(bits)]];
    const serialized = JSON.stringify([0, pubkey, created_at, kind, t, content]);
    const digest = bytesToHex(sha256(encoder.encode(serialized)));
    if (leadingZeroBits(digest) >= bits) {
      self.postMessage({ id, nonce, idHex: digest });
      return;
    }
    nonce += 1;
  }
};
