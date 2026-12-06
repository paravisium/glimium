import type { Event as NostrEvent } from 'nostr-tools';
import { db, type TrustDistance } from '@/core/storage/dexie-db';
import { sanitizeFollows } from '@/core/swarm';

export type { TrustDistance };

const graph = new Map<string, Set<string>>();
const graphAt = new Map<string, number>();
let selfPub: string | null = null;
const distance = new Map<string, TrustDistance>();

export function setSelf(pubkey: string): void {
  selfPub = pubkey;
  distance.set(pubkey, 0);
}

export function ingestContacts(event: NostrEvent): boolean {
  if (event.kind !== 3) return false;
  const prev = graphAt.get(event.pubkey) ?? -1;
  if (event.created_at < prev) return false;
  graphAt.set(event.pubkey, event.created_at);
  let pubs = event.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]);
  if (selfPub && event.pubkey === selfPub) pubs = sanitizeFollows(pubs);
  graph.set(event.pubkey, new Set(pubs));
  return true;
}

export function recomputeWoT(): Map<string, TrustDistance> {
  distance.clear();
  if (!selfPub) return distance;
  distance.set(selfPub, 0);
  const n1 = graph.get(selfPub) ?? new Set();
  for (const p of n1) distance.set(p, 1);

  const counts = new Map<string, number>();
  for (const friend of n1) {
    for (const ext of graph.get(friend) ?? []) {
      if (distance.has(ext)) continue;
      counts.set(ext, (counts.get(ext) ?? 0) + 1);
    }
  }
  for (const [p, n] of counts) {
    if (n >= 2) distance.set(p, 2);
  }
  return distance;
}

export function trustOf(pubkey: string): TrustDistance {
  return distance.get(pubkey) ?? 3;
}

/** Pair AGARTA aperçu via l’essaim : traité comme réseau étendu (niveau 2). */
export function markCitizen(pubkey: string): void {
  const cur = distance.get(pubkey);
  if (cur === undefined || cur > 2) distance.set(pubkey, 2);
}

export function followList(): string[] {
  if (!selfPub) return [];
  return [...(graph.get(selfPub) ?? [])];
}

/** Jusqu’à 3 pairs du cercle, pour le poussage à l’aveugle. */
export function trustedPeerPubkeys(n = 3): string[] {
  return followList().filter((p) => p && p !== selfPub).slice(0, n);
}

export async function persistDistances(): Promise<void> {
  const all = await db.profiles.toArray();
  await Promise.all(
    all.map((p) => db.profiles.update(p.pubkey, { trust_distance: trustOf(p.pubkey) })),
  );
}

export function countZeroBits(hexId: string): number {
  let bits = 0;
  for (const ch of hexId) {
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

export function passesImmunity(
  pubkey: string,
  eventId: string,
  tags: string[][] = [],
  minPow = 16,
  addressed = false,
): boolean {
  void tags;
  if (addressed) return true;
  const d = trustOf(pubkey);
  if (d <= 2) return true;
  return countZeroBits(eventId) >= minPow;
}
