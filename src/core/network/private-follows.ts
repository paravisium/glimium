/**
 * Liste d’abonnements privée (NIP-51 kind 30000).
 *
 * Avant : kind 3 public avec un tag `p` par abonnement → tout le monde voyait qui
 * tu suis. Ici la liste est chiffrée pour soi (NIP-44, conversationKey avec sa
 * propre pubkey). Un kind 3 vide est publié en parallèle pour écraser l’ancienne
 * liste publique sur les relais.
 *
 * Pas de swarmNoteTags : ces listes ne doivent pas apparaître dans les packs
 * de démarrage Catacombium (#t / client).
 */
import { finalizeEvent, getPublicKey, type Event as NostrEvent, type EventTemplate } from 'nostr-tools/pure';
import { nip44 } from 'nostr-tools';
import { sanitizeFollows } from '@/core/swarm';

/** Identifiant NIP-51 de la liste chiffrée pour soi. */
export const PRIVATE_FOLLOWS_D = 'glimium-follows';
/** Identifiant NIP-51 du transfert vers le compte de secours. */
export const FOLLOWS_HANDOFF_D = 'glimium-follows-handoff';

const HEX64 = /^[0-9a-f]{64}$/i;

function asPubkeyTags(follows: string[]): string[][] {
  return sanitizeFollows(follows).map((p) => ['p', p.toLowerCase()]);
}

function pubsFromPayload(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed)) return null;
  const pubs: string[] = [];
  for (const row of parsed) {
    if (!Array.isArray(row) || row[0] !== 'p' || typeof row[1] !== 'string') continue;
    if (!HEX64.test(row[1])) continue;
    pubs.push(row[1].toLowerCase());
  }
  return sanitizeFollows(pubs);
}

/** Construit l’événement kind 30000 chiffré pour soi (non signé : à passer à signAndSend). */
export function buildPrivateFollows(sk: Uint8Array, follows: string[], createdAt?: number): EventTemplate {
  const self = getPublicKey(sk);
  const plain = JSON.stringify(asPubkeyTags(follows));
  const content = nip44.encrypt(plain, nip44.getConversationKey(sk, self));
  return {
    kind: 30000,
    created_at: createdAt ?? Math.floor(Date.now() / 1000),
    tags: [['d', PRIVATE_FOLLOWS_D]],
    content,
  };
}

/**
 * Lit une liste privée. Renvoie null si l’événement n’est pas le nôtre, mal formé,
 * ou si le déchiffrement échoue — jamais d’exception.
 */
export function readPrivateFollows(sk: Uint8Array, event: NostrEvent): string[] | null {
  try {
    if (event.kind !== 30000) return null;
    const self = getPublicKey(sk);
    if (event.pubkey !== self) return null;
    const d = event.tags.find((t) => t[0] === 'd')?.[1];
    if (d !== PRIVATE_FOLLOWS_D) return null;
    const plain = nip44.decrypt(event.content, nip44.getConversationKey(sk, self));
    return pubsFromPayload(JSON.parse(plain));
  } catch {
    return null;
  }
}

/** Kind 30000 handoff : chiffré pour le compte de secours uniquement. */
export function buildFollowsHandoff(
  sk: Uint8Array,
  backupPubkey: string,
  follows: string[],
  createdAt = Math.floor(Date.now() / 1000),
): NostrEvent {
  const plain = JSON.stringify(asPubkeyTags(follows.slice(0, 500)));
  const content = nip44.encrypt(plain, nip44.getConversationKey(sk, backupPubkey));
  return finalizeEvent(
    {
      kind: 30000,
      created_at: createdAt,
      tags: [['d', FOLLOWS_HANDOFF_D]],
      content,
    },
    sk,
  ) as NostrEvent;
}

/**
 * Déchiffre un handoff avec la clé du compte de secours + la pubkey de l’ancien compte.
 * Renvoie null si échec (jamais d’exception).
 */
export function readFollowsHandoff(backupSk: Uint8Array, fromPubkey: string, event: NostrEvent): string[] | null {
  try {
    if (event.kind !== 30000) return null;
    if (event.pubkey !== fromPubkey) return null;
    const d = event.tags.find((t) => t[0] === 'd')?.[1];
    if (d !== FOLLOWS_HANDOFF_D) return null;
    if (!HEX64.test(fromPubkey)) return null;
    const plain = nip44.decrypt(event.content, nip44.getConversationKey(backupSk, fromPubkey));
    return pubsFromPayload(JSON.parse(plain));
  } catch {
    return null;
  }
}
