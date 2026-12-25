import type { Event as NostrEvent, EventTemplate } from 'nostr-tools';
import { generateSecretKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import { getPowerBudget } from '@/core/media-swarm/battery-governor';
import { hasHash, readFile, splitPublicBlob, storeChunks } from '@/core/media-swarm/chunk-manager';
import { enforceCacheCap } from '@/core/storage/lru-cleaner';
import { pushChunksOverRelay } from '@/core/media-swarm/ws-chunk-relay';
import { peekLocalPubkey } from '@/core/crypto/vault';
import { isMuted } from '@/core/intelligence/moderation-labels';
import { relayHub } from '@/core/network/relay-pool';
import { sleep } from '@/lib/time';

export const KIND_SIGNAL = 25050;
const connections = new Map<string, RTCPeerConnection>();
const hashSeeders = new Map<string, Set<string>>();
const knownSwarmPeers = new Set<string>();

/** Garde-fous anti-amplification / DoS batterie-bande passante (audit #6572). */
const MAX_OFFER_REPLY_BYTES = 256 * 1024; // 256 Ko max par réponse (prévisualisations uniquement)
const HASH_COOLDOWN_MS = 60_000;
const PEER_COOLDOWN_MS = 60_000;
const MAX_CONCURRENT_PUSHES = 2;
const QUOTA_WINDOW_MS = 10 * 60_000;
const MAX_WINDOW_SEED_BYTES = 2 * 1024 * 1024; // 2 Mo / 10 min max

const lastPushByHash = new Map<string, number>();
const lastPushByPeer = new Map<string, number>();
let activePushes = 0;
let windowStart = Date.now();
let windowSeededBytes = 0;

export function registerGossipHandler(_fn: (ev: NostrEvent) => void): void {
  /* WebRTC gossip public désactivé (audit H2 : pas de fuite IP). */
}

function recordSeeder(hash: string, pubkey: string): void {
  if (!hash || !pubkey) return;
  let set = hashSeeders.get(hash);
  if (!set) {
    set = new Set<string>();
    hashSeeders.set(hash, set);
  }
  set.add(pubkey);
  knownSwarmPeers.add(pubkey);
}

export function seedersForHash(hash?: string): number {
  if (!hash) return knownSwarmPeers.size;
  return hashSeeders.get(hash)?.size ?? 0;
}

export function lanMeshPreferred(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function stripHostCandidates(sdp: string): string {
  const nl = sdp.includes('\r\n') ? '\r\n' : '\n';
  return sdp
    .split(/\r?\n/)
    .filter((line) => {
      const l = line.toLowerCase();
      if (!l.startsWith('a=candidate:')) return true;
      if (/\btyp (host|srflx|prflx)\b/.test(l)) return false;
      if (/\b(127\.|::1|0\.0\.0\.0)\b/.test(l)) return false;
      return true;
    })
    .join(nl);
}

/** Hors ligne : on garde les candidats LAN. En ligne : on retire host/srflx/prflx. */
export function protectIce(sdp: string): string {
  return lanMeshPreferred() ? sdp : stripHostCandidates(sdp);
}

/**
 * Audit sécurité H2 : signature avec une clé jetable (jamais la nsec principale)
 * et sans tag `p=<moi>`, afin de ne jamais corréler identité ↔ médias demandés ↔ IP.
 */
async function publishSignal(tags: string[][], content: unknown): Promise<void> {
  const ephemeralSk = generateSecretKey();
  const now = Math.floor(Date.now() / 1000);
  const ev = finalizeEvent(
    {
      kind: KIND_SIGNAL,
      created_at: now,
      tags: [...tags, ['expiration', String(now + 90)]],
      content: JSON.stringify(content),
    } satisfies EventTemplate,
    ephemeralSk,
  );
  await relayHub.publish(ev);
}

/**
 * Audit sécurité H2 : ne JAMAIS publier d'offre SDP/ICE (srflx = IP publique) dans un
 * événement public kind 25050. La demande passe signée par clé jetable, sans `p=<moi>`
 * et sans SDP ; les pairs qui possèdent le média le poussent chiffré par les relais.
 */
export async function announceNeed(hash: string): Promise<void> {
  if (await isMuted(hash)) return;
  if (await hasHash(hash)) return;
  const needTags = [['x', hash], ['t', 'offer'], ['type', 'offer']];
  await publishSignal(needTags, { sdp: '', type: 'offer' });
}

async function answerOffer(event: NostrEvent): Promise<void> {
  if (!getPowerBudget().seeding) return;
  const hash = event.tags.find((t) => t[0] === 'x')?.[1];
  const kind = event.tags.find((t) => t[0] === 't' || t[0] === 'type')?.[1];
  if (!hash || kind !== 'offer') return;

  const now = Date.now();
  if (now - windowStart > QUOTA_WINDOW_MS) {
    windowStart = now;
    windowSeededBytes = 0;
  }
  if (activePushes >= MAX_CONCURRENT_PUSHES) return;
  if (windowSeededBytes >= MAX_WINDOW_SEED_BYTES) return;
  if (now - (lastPushByHash.get(hash) ?? 0) < HASH_COOLDOWN_MS) return;
  if (now - (lastPushByPeer.get(event.pubkey) ?? 0) < PEER_COOLDOWN_MS) return;

  if (await isMuted(hash)) return;
  if (!(await hasHash(hash))) return;
  const blob = await readFile(hash);
  if (!blob || blob.size > MAX_OFFER_REPLY_BYTES) return;
  if (windowSeededBytes + blob.size > MAX_WINDOW_SEED_BYTES) return;

  // Ne JAMAIS enregistrer le demandeur comme seeder (empêche l'empoisonnement de hashSeeders).
  lastPushByHash.set(hash, now);
  lastPushByPeer.set(event.pubkey, now);
  if (lastPushByHash.size > 500) lastPushByHash.clear();
  if (lastPushByPeer.size > 500) lastPushByPeer.clear();

  activePushes += 1;
  windowSeededBytes += blob.size;
  try {
    // Livraison de prévisualisations publiques uniquement, signée par clé jetable, sans WebRTC public.
    const packed = await splitPublicBlob(blob);
    await pushChunksOverRelay(hash, packed.chunks, packed.byteSize);
  } finally {
    activePushes = Math.max(0, activePushes - 1);
  }
}

export function startSeeder(): () => void {
  return relayHub.subscribe(
    [{ kinds: [KIND_SIGNAL], since: Math.floor(Date.now() / 1000) - 90, limit: 80 }],
    (ev) => {
      if (!verifyEvent(ev)) return;
      const kind = ev.tags.find((t) => t[0] === 't' || t[0] === 'type')?.[1];
      if (kind === 'offer') {
        void answerOffer(ev);
      }
    },
  );
}

export async function fetchPreview(hash: string): Promise<Blob | null> {
  if (await isMuted(hash)) return null;
  const local = await readFile(hash);
  if (local) return local;
  await announceNeed(hash);
  await sleep(1500);
  const mid = await readFile(hash);
  if (mid) return mid;
  await sleep(1200);
  return readFile(hash);
}

/**
 * Blind Push (Master Blueprint §4.2) :
 * Pousse proactivement la Couche 1 vers les pairs de confiance et en transit RAM pour protéger l'IP de l'auteur.
 */
export async function seedBlob(hash: string, blob: Blob, owned: boolean, blindPush = false): Promise<void> {
  const packed = await splitPublicBlob(blob);
  const targetHash = hash || packed.hash;
  await storeChunks(targetHash, packed.chunks, owned);
  void enforceCacheCap();
  const self = peekLocalPubkey();
  if (self) recordSeeder(targetHash, self);
  if (blindPush && getPowerBudget().seeding && packed.byteSize <= MAX_OFFER_REPLY_BYTES) {
    await pushChunksOverRelay(targetHash, packed.chunks, packed.byteSize);
  }
}

export function activePeerCount(): number {
  return knownSwarmPeers.size;
}

export function closeSwarm(): void {
  for (const pc of connections.values()) pc.close();
  connections.clear();
}
