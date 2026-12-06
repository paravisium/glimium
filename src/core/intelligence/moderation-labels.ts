import type { Event as NostrEvent } from 'nostr-tools';
import { db } from '@/core/storage/dexie-db';
import { trustOf } from '@/core/intelligence/wot-engine';

const BLOCK_LABELS = new Set(['csam', 'malware', 'spam_bot', 'toxic']);
const votesByTarget = new Map<string, Set<string>>();

export function quorumReached(voters: number, trust: number): boolean {
  if (trust <= 1) return voters >= 1;
  return voters >= 2;
}

export async function ingestLabel(event: NostrEvent): Promise<void> {
  if (event.kind !== 1985) return;
  const d = trustOf(event.pubkey);
  if (d > 2) return;

  const labels = event.tags.filter((t) => t[0] === 'l' || t[0] === 'L').map((t) => t[1]?.toLowerCase());
  const hit = labels.find((l) => l && BLOCK_LABELS.has(l));
  if (!hit) return;

  const hashes = event.tags.filter((t) => t[0] === 'x' || t[0] === 'e').map((t) => t[1]).filter(Boolean);
  const pubs = event.tags.filter((t) => t[0] === 'p').map((t) => t[1]).filter(Boolean);

  for (const h of hashes) {
    const voters = votesByTarget.get(h) ?? new Set<string>();
    voters.add(event.pubkey);
    votesByTarget.set(h, voters);
    if (quorumReached(voters.size, d)) {
      await db.mute_rules.put({
        target_id: h,
        type: 'hash',
        reason: hit,
        source_list: event.pubkey,
      });
      await db.media_chunks.where('hash').equals(h).delete();
    }
  }
  for (const p of pubs) {
    const voters = votesByTarget.get(p) ?? new Set<string>();
    voters.add(event.pubkey);
    votesByTarget.set(p, voters);
    if (quorumReached(voters.size, d)) {
      await db.mute_rules.put({
        target_id: p,
        type: 'pubkey',
        reason: hit,
        source_list: event.pubkey,
      });
    }
  }
}

export async function mutePubkey(pubkey: string, reason = 'silencieux'): Promise<void> {
  if (!pubkey) return;
  await db.mute_rules.put({
    target_id: pubkey,
    type: 'pubkey',
    reason,
    source_list: 'local',
  });
}

export async function unmuteTarget(id: string): Promise<void> {
  await db.mute_rules.delete(id);
}

export async function isMuted(id: string): Promise<boolean> {
  const row = await db.mute_rules.get(id);
  return Boolean(row);
}

export async function mutedSet(): Promise<Set<string>> {
  const rows = await db.mute_rules.toArray();
  return new Set(rows.map((r) => r.target_id));
}
