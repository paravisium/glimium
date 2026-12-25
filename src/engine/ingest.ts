import { judgeMigration, recordCommitment } from '@/core/crypto/killswitch';
import { verifyEvent, type Event as NostrEvent } from 'nostr-tools/pure';
import { db, getMeta, setMeta, type ProfileRow, type StoredEvent } from '@/core/storage/dexie-db';
import { getSealedMeta, setSealedMeta } from '@/core/crypto/data-seal';
import { discardNote, indexNote, indexProfile } from '@/core/storage/local-search';
import {
  countZeroBits,
  followList,
  ingestContacts,
  markCitizen,
  passesImmunity,
  recomputeWoT,
  trustOf,
} from '@/core/intelligence/wot-engine';
import { peekLocalPubkey, peekSecretKey } from '@/core/crypto/vault';
import { isNetworkNote, isSwarmNote, sanitizeFollows } from '@/core/swarm';
import { PRIVATE_FOLLOWS_D, readPrivateFollows } from '@/core/network/private-follows';
import { setFollowsCache } from '@/lib/follows-cache';
import { edgeScore, hasGhostOrPoc } from '@/core/intelligence/edge-ranker';
import { ingestLabel, mutedSet } from '@/core/intelligence/moderation-labels';
import { rememberDmRelays, rememberRoute } from '@/core/network/gossip-outbox';
import { openChat, type ChatEvent } from '@/core/chat/engine';
import { ingestChunkEvent } from '@/core/media-swarm/ws-chunk-relay';
import { relayHub } from '@/core/network/relay-pool';
import { parentId, rootId } from '@/lib/nostr-reply';
import { parseRepostedEvent } from '@/lib/nostr-repost';
import { pingIncoming } from '@/lib/notify';
import { emitSafety } from '@/core/safety/bus';

const repliesByNote = new Map<string, Set<string>>();
const zaps = new Map<string, number>();
const likesByNote = new Map<string, Map<string, { at: number; plus: boolean }>>();
const repostsByNote = new Map<string, Set<string>>();
/** id de note → pubkey de l’auteur qui a demandé la suppression (NIP-09). */
const deletedBy = new Map<string, string>();
let mutes = new Set<string>();
const askedProfiles = new Set<string>();

export function deletionIds(tags: string[][]): string[] {
  return [...new Set(tags.filter((t) => t[0] === 'e' && t[1]).map((t) => t[1]))];
}

export function isDeleted(id: string, author?: string): boolean {
  const by = deletedBy.get(id);
  if (!by) return false;
  if (!author) return true;
  return by === author;
}

export function forgetEvent(id: string): void {
  repliesByNote.delete(id);
  for (const set of repliesByNote.values()) set.delete(id);
  likesByNote.delete(id);
  repostsByNote.delete(id);
  zaps.delete(id);
}

export async function applyDeletion(event: NostrEvent): Promise<void> {
  if (event.kind !== 5) return;
  for (const id of deletionIds(event.tags)) {
    const target = await db.events.get(id);
    if (target && target.pubkey !== event.pubkey) continue;
    deletedBy.set(id, event.pubkey);
    if (target) {
      await db.events.delete(id);
      discardNote(id);
      forgetEvent(id);
    }
  }
  await db.events.put({ ...event, score: 0, seen_at: Date.now() });
}

export async function hydrateDeletions(): Promise<void> {
  const evs = await db.events.where('kind').equals(5).toArray();
  for (const ev of evs) await applyDeletion(ev);
}

function isLikeContent(content: string): boolean {
  const t = content.trim();
  if (!t || t === '-' || t === '👎') return false;
  return true;
}

export function applyReaction(event: { pubkey: string; created_at: number; content: string; tags: string[][] }): void {
  const target = event.tags.find((t) => t[0] === 'e')?.[1];
  if (!target) return;
  let m = likesByNote.get(target);
  if (!m) {
    m = new Map();
    likesByNote.set(target, m);
  }
  const prev = m.get(event.pubkey);
  if (prev && event.created_at < prev.at) return;
  m.set(event.pubkey, { at: event.created_at, plus: isLikeContent(event.content) });
}

export function reactionCount(id: string): number {
  const m = likesByNote.get(id);
  if (!m) return 0;
  let n = 0;
  for (const v of m.values()) if (v.plus) n += 1;
  return n;
}

export function likedBy(id: string, pubkey?: string | null): boolean {
  if (!pubkey) return false;
  return likesByNote.get(id)?.get(pubkey)?.plus ?? false;
}

export async function hydrateReactions(): Promise<void> {
  const evs = await db.events.where('kind').equals(7).sortBy('created_at');
  for (const ev of evs) applyReaction(ev);
}

export function applyRepost(event: { id?: string; kind?: number; pubkey: string; content?: string; tags: string[][] }): void {
  if (event.id && isDeleted(event.id, event.pubkey)) return;
  let target: string | undefined;
  if (event.kind === 6) {
    target = event.tags.find((t) => t[0] === 'e')?.[1] ?? (event.content ? parseRepostedEvent(event.content)?.id : undefined);
  } else if (event.kind === 1) {
    target = event.tags.find((t) => t[0] === 'q')?.[1];
  }
  if (!target) return;
  let s = repostsByNote.get(target);
  if (!s) {
    s = new Set();
    repostsByNote.set(target, s);
  }
  s.add(event.pubkey);
}

export function repostCount(id: string): number {
  return repostsByNote.get(id)?.size ?? 0;
}

export function repostedBy(id: string, pubkey?: string | null): boolean {
  if (!pubkey) return false;
  return repostsByNote.get(id)?.has(pubkey) ?? false;
}

export async function hydrateReposts(): Promise<void> {
  const evs = await db.events.where('kind').anyOf([1, 6]).toArray();
  for (const ev of evs) {
    if (ev.kind === 6 || ev.tags.some((t) => t[0] === 'q')) applyRepost(ev);
  }
}

function rememberReply(noteId: string, replyId: string): void {
  let s = repliesByNote.get(noteId);
  if (!s) {
    s = new Set();
    repliesByNote.set(noteId, s);
  }
  s.add(replyId);
}

export function applyReply(event: { id: string; kind?: number; tags: string[][] }): void {
  if (event.kind !== undefined && event.kind !== 1 && event.kind !== 42) return;
  const parent = parentId(event.tags);
  if (!parent || parent === event.id) return;
  rememberReply(parent, event.id);
  const root = rootId(event.tags);
  if (root && root !== parent && root !== event.id) rememberReply(root, event.id);
}

export function replyCount(id: string): number {
  return repliesByNote.get(id)?.size ?? 0;
}

export function replyIdsOf(id: string): string[] {
  return [...(repliesByNote.get(id) ?? [])];
}

export async function hydrateReplies(): Promise<void> {
  const evs = (await db.events.where('kind').anyOf([1, 42]).toArray()).filter((e) => e.kind === 1 || e.kind === 42);
  for (const ev of evs) applyReply(ev);
}

export async function refreshMutes(): Promise<void> {
  mutes = await mutedSet();
}

export function parseProfile(event: NostrEvent): ProfileRow {
  let name = '';
  let display_name = '';
  let about = '';
  let picture = '';
  let nip05 = '';
  let lud16 = '';
  let bot = false;
  try {
    const j = JSON.parse(event.content) as Record<string, string>;
    bot = (j as Record<string, unknown>).bot === true;
    name = j.name ?? '';
    display_name = j.display_name ?? j.displayName ?? '';
    about = j.about ?? '';
    picture = j.picture ?? '';
    nip05 = j.nip05 ?? '';
    lud16 = j.lud16 ?? '';
  } catch {
    /* profil cassé */
  }
  return {
    pubkey: event.pubkey,
    name,
    display_name,
    about,
    picture,
    nip05,
    ghost_avatar: '',
    lud16,
    bot: bot || undefined,
    trust_distance: trustOf(event.pubkey),
    updated_at: event.created_at,
  };
}

/** Applique une liste d’abonnements locale (WoT + cache + magasin scellé). */
async function applyLocalFollows(follows: string[], at: number, id: string): Promise<void> {
  const self = peekLocalPubkey();
  if (!self) return;
  const clean = sanitizeFollows(follows);
  await setSealedMeta('follows', clean);
  ingestContacts({
    kind: 3,
    pubkey: self,
    created_at: at,
    content: '',
    tags: clean.map((p) => ['p', p]),
    id,
    sig: '',
  } as NostrEvent);
  recomputeWoT();
  setFollowsCache(clean);
}

function strictVerifyTopLevel(ev: NostrEvent): boolean {
  if (!ev?.id || !ev.sig) return false;
  try {
    return verifyEvent({
      id: ev.id,
      pubkey: ev.pubkey,
      created_at: ev.created_at,
      kind: ev.kind,
      tags: ev.tags,
      content: ev.content,
      sig: ev.sig,
    });
  } catch {
    return false;
  }
}

export async function ingestEvent(event: NostrEvent): Promise<ChatEvent | null> {
  if (!strictVerifyTopLevel(event)) return null;
  if (mutes.has(event.pubkey) || mutes.has(event.id)) return null;

  if (event.kind === 3) {
    const self = peekLocalPubkey();
    const isSelf = !!self && event.pubkey === self;
    const hasP = event.tags.some((t) => t[0] === 'p' && t[1]);
    if (isSelf) {
      // Kind 3 vide (écrasement public) ou liste privée déjà en place : ne jamais vider le local.
      const privateAt = await getMeta<number>('follows.private_at', 0);
      if (!hasP || privateAt > 0) {
        /* ignore */
      } else {
        const changed = ingestContacts(event);
        recomputeWoT();
        if (changed) await setSealedMeta('follows', followList());
      }
    } else {
      ingestContacts(event);
      recomputeWoT();
    }
  }
  if (event.kind === 30000) {
    const self = peekLocalPubkey();
    const sk = peekSecretKey();
    const d = event.tags.find((t) => t[0] === 'd')?.[1];
    if (self && sk && event.pubkey === self && d === PRIVATE_FOLLOWS_D) {
      const follows = readPrivateFollows(sk, event);
      if (follows) {
        const privateAt = await getMeta<number>('follows.private_at', 0);
        if (event.created_at > privateAt) {
          await setMeta('follows.private_at', event.created_at);
          await applyLocalFollows(follows, event.created_at, `private-follows:${event.id}`);
        }
      }
    }
  }
  if (event.kind === 10002) await rememberRoute(event);
  if (event.kind === 10050) await rememberDmRelays(event);
  if (event.kind === 1985) {
    await ingestLabel(event);
    await refreshMutes();
    emitSafety(event);
  }
  if (event.kind === 1984) {
    emitSafety(event);
    return null;
  }
  if (event.kind === 24242) await ingestChunkEvent(event);
  if (event.kind === 30078) {
    await recordCommitment(event);
  }
  if (event.kind === 1776) {
    const verdict = await judgeMigration(event);
    if (verdict === 'rejected') return null;
    await db.events.put({ ...event, score: 0, seen_at: Date.now() });
    const successor = event.tags.find((t) => t[0] === 'p')?.[1];
    const self = peekLocalPubkey();
    if (self && successor === self && event.pubkey !== self) {
      // Handoff des abonnements : action manuelle dans ResilienceHub (pas d’auto-fusion).
      await setMeta('migration.incoming', { from: event.pubkey, at: event.created_at, id: event.id });
    }
    if (self && successor && successor !== self && followList().includes(event.pubkey)) {
      const follows = [...new Set([...followList(), successor])];
      await setSealedMeta('follows', follows);
      ingestContacts({
        kind: 3,
        pubkey: self,
        created_at: event.created_at,
        content: '',
        tags: follows.map((p) => ['p', p]),
        id: `migration:${event.id}`,
        sig: '',
      } as NostrEvent);
      recomputeWoT();
    }
    return null;
  }

  if (event.kind === 0) {
    const prev = await db.profiles.get(event.pubkey);
    if (prev && prev.updated_at > event.created_at) return null;
    const row = parseProfile(event);
    await db.profiles.put(row);
    indexProfile(row);
    return null;
  }

  if (event.kind === 5) {
    const self = peekLocalPubkey();
    if (!isNetworkNote(event, self)) return null;
    await applyDeletion(event);
    return null;
  }
  if (event.kind === 7) {
    applyReaction(event);
    await db.events.put({ ...event, score: 0, seen_at: Date.now() });
    return null;
  }
  if (event.kind === 9735) {
    const target = event.tags.find((t) => t[0] === 'e')?.[1];
    if (target) zaps.set(target, (zaps.get(target) ?? 0) + 1);
  }
  if (event.kind === 6) {
    applyRepost(event);
    const embedded = parseRepostedEvent(event.content);
    let nestedOk = false;
    if (embedded && embedded.id !== event.id && (embedded.kind === 1 || embedded.kind === 42) && embedded.sig) {
      try {
        nestedOk = verifyEvent(embedded);
      } catch {
        nestedOk = false;
      }
      if (nestedOk && !isDeleted(embedded.id, embedded.pubkey)) await ingestEvent(embedded);
    }
    if (!nestedOk) {
      const orig = event.tags.find((t) => t[0] === 'e')?.[1];
      if (orig && !(await db.events.get(orig))) {
        void relayHub.get({ ids: [orig] }).then((ev) => {
          if (ev) void ingestEvent(ev);
        });
      }
    }
  }
  if (event.kind === 1) {
    const qId = event.tags.find((t) => t[0] === 'q')?.[1];
    if (qId) {
      applyRepost(event);
      if (!(await db.events.get(qId))) {
        void relayHub.get({ ids: [qId] }).then((ev) => {
          if (ev) void ingestEvent(ev);
        });
      }
    }
  }

  if (event.kind === 1059) {
    const sk = peekSecretKey();
    return sk ? openChat(event, sk) : null;
  }

  if (event.kind === 40) {
    const self = peekLocalPubkey();
    if (!isNetworkNote(event, self)) return null;
    await db.events.put({ ...event, score: 0, seen_at: Date.now() });
    return null;
  }

  if (event.kind !== 1 && event.kind !== 6 && event.kind !== 42 && event.kind !== 1311 && event.kind !== 30311) {
    return null;
  }
  const self = peekLocalPubkey();
  if (!isNetworkNote(event, self)) return null;
  if (isDeleted(event.id, event.pubkey)) return null;
  if (isSwarmNote(event.tags) && countZeroBits(event.id) >= 16) markCitizen(event.pubkey);
  const parent = parentId(event.tags);
  const root = rootId(event.tags);
  let addressed = Boolean(self && event.tags.some((t) => t[0] === 'p' && t[1] === self));
  if (!addressed && event.kind === 6 && parseRepostedEvent(event.content)) addressed = true;
  if (!addressed && parent) addressed = Boolean(await db.events.get(parent));
  if (!addressed && root && root !== parent) addressed = Boolean(await db.events.get(root));
  if (!passesImmunity(event.pubkey, event.id, event.tags, 16, addressed)) return null;
  if (event.kind === 1 || event.kind === 42) {
    applyReply(event);
    void fetchProfileIfMissing(event.pubkey);
  }

  const media = hasGhostOrPoc(event.tags, event.content);
  const score = edgeScore({
    trust: trustOf(event.pubkey),
    replies: replyCount(event.id),
    relays: 1,
    zaps: zaps.get(event.id) ?? 0,
    hasMedia: media,
    createdAt: event.created_at,
  });

  const stored: StoredEvent = { ...event, score, seen_at: Date.now() };
  await db.events.put(stored);
  indexNote(stored);
  if (self && event.pubkey !== self && addressed && (event.kind === 1 || event.kind === 42)) pingIncoming(event);
  return null;
}

export async function purgeForeignNotes(self: string): Promise<number> {
  const kinds = [1, 6, 42, 1311, 30311];
  const all = (await db.events.where('kind').anyOf(kinds).toArray()).filter((e) => kinds.includes(e.kind));
  const keep = new Set<string>([self, ...(await getSealedMeta<string[]>('follows', [])), ...followList()]);
  const dropNotes: string[] = [];
  for (const e of all) {
    if (isNetworkNote(e, self)) {
      keep.add(e.pubkey);
      continue;
    }
    dropNotes.push(e.id);
    discardNote(e.id);
  }
  const extras = await db.events.where('kind').anyOf([7, 9735]).toArray();
  const extraDrop: string[] = [];
  for (const e of extras) {
    const target = e.tags.find((t) => t[0] === 'e')?.[1];
    if (keep.has(e.pubkey) || (target && (await db.events.get(target)))) continue;
    extraDrop.push(e.id);
  }
  const dropProfiles = (await db.profiles.toArray()).filter((p) => !keep.has(p.pubkey)).map((p) => p.pubkey);
  if (dropNotes.length || extraDrop.length) await db.events.bulkDelete([...dropNotes, ...extraDrop]);
  if (dropProfiles.length) await db.profiles.bulkDelete(dropProfiles);
  return dropNotes.length + extraDrop.length + dropProfiles.length;
}

async function fetchProfileIfMissing(pubkey: string): Promise<void> {
  if (!pubkey || askedProfiles.has(pubkey)) return;
  askedProfiles.add(pubkey);
  const row = await db.profiles.get(pubkey);
  if (row?.picture || row?.display_name || row?.name) return;
  const ev = await relayHub.get({ kinds: [0], authors: [pubkey] });
  if (ev) await ingestEvent(ev);
}

export async function hydrateProfiles(pubkeys: string[]): Promise<boolean> {
  const missing: string[] = [];
  for (const p of new Set(pubkeys)) {
    if (!p || askedProfiles.has(p)) continue;
    const row = await db.profiles.get(p);
    if (!row?.picture && !row?.display_name && !row?.name) missing.push(p);
  }
  if (!missing.length) return false;
  let got = false;
  for (let i = 0; i < missing.length; i += 40) {
    const slice = missing.slice(i, i + 40);
    for (const p of slice) askedProfiles.add(p);
    const events = await relayHub.query({ kinds: [0], authors: slice });
    for (const ev of events) {
      await ingestEvent(ev);
      got = true;
    }
  }
  return got;
}

export function scoreOf(event: StoredEvent): number {
  return edgeScore({
    trust: trustOf(event.pubkey),
    replies: replyCount(event.id),
    relays: 1,
    zaps: zaps.get(event.id) ?? 0,
    hasMedia: hasGhostOrPoc(event.tags, event.content),
    createdAt: event.created_at,
  });
}
