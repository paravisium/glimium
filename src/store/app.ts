import { App as CapApp } from '@capacitor/app';
import { getLockDelayS, shouldLockOnResume } from '@/lib/lock-delay';
import { Capacitor } from '@capacitor/core';
import Dexie from 'dexie';
import { create } from 'zustand';
import { finalizeEvent, getPublicKey, type Event as NostrEvent, type EventTemplate } from 'nostr-tools/pure';
import { nip19 } from 'nostr-tools';
import {
  createIdentity,
  exportBackupMnemonic,
  ensureBackupKey,
  exportMnemonic,
  getLocalPubkey,
  getSecretKey,
  peekSecretKey,
  hasKleniumKeys,
  hasVault,
  isPinEnabled,
  isWebAuthnEnabled,
  lockVault,
  registerWebAuthn,
  restoreFromMnemonic,
  setPins,
  unlockWithKleniumKey,
  unlockWithWebAuthn,
  webAuthnAvailable,
  unlockWithMasterKey,
  unlockWithPin,
  PIN_MIN,
} from '@/core/crypto/vault';
import {
  loadPreparedKillSwitch,
  refreshKillSwitch,
  setDuressAlertDelay,
  SUCCESSOR_D,
  triggerDuress,
  type DuressAlertDelayS,
} from '@/core/crypto/killswitch';
import { mineEvent } from '@/core/crypto/pow';
import { certifyCapture } from '@/core/crypto/proof-of-capture';
import { db, getMeta, setMeta, type ProfileRow, type StoredEvent } from '@/core/storage/dexie-db';
import { getSealedMeta, setSealedMeta } from '@/core/crypto/data-seal';
import { setFollowsCache } from '@/lib/follows-cache';
import { indexNote, indexProfile, searchLocal, type SearchHit } from '@/core/storage/local-search';
import { enforceCacheCap } from '@/core/storage/lru-cleaner';
import { followList, ingestContacts, recomputeWoT, setSelf, trustOf, type TrustDistance } from '@/core/intelligence/wot-engine';
import { relayHub, type RelayState } from '@/core/network/relay-pool';
import { dmRelaysFor, enqueueOutbox, flushOutbox, relaysFor } from '@/core/network/gossip-outbox';
import { lockBackgroundInboxSession, markWrapSeen, maybeNotifyWrap, pushInboxSession, startBackgroundInbox, stopBackgroundInbox } from '@/lib/inbox-native';
import { useSafety } from '@/store/safety';
import { fetchDeadDrops } from '@/core/network/deaddrop';
import { filterRelaysByDoh, probeDoh } from '@/core/network/doh-resolver';
import {
  broadcastMeshPacket,
  buildSharePayload,
  detectMeshMode,
  parseOfflinePacket,
  startMeshSync,
  pullLanPacks,
  startMeshWatch,
  type MeshMode,
} from '@/core/network/lan-mesh';
import { startBatteryGovernor, getPowerBudget, type PowerBudget } from '@/core/media-swarm/battery-governor';
import { encodeGhost, encodeVideoLayers } from '@/core/media-swarm/ghost-codec';
import { cacheUsage, sha256Hex, splitAndEncrypt, storeChunks } from '@/core/media-swarm/chunk-manager';
import { activePeerCount, closeSwarm, registerGossipHandler, seedBlob, startSeeder } from '@/core/media-swarm/webrtc-swarm';
import { ghostOn } from '@/lib/ghost';
import {
  hydrateProfiles,
  hydrateReactions,
  hydrateReposts,
  hydrateReplies,
  ingestEvent,
  purgeForeignNotes,
  hydrateDeletions,
  isDeleted,
  likedBy,
  reactionCount,
  repostCount,
  repostedBy,
  refreshMutes,
  replyCount,
  replyIdsOf,
  scoreOf,
} from '@/engine/ingest';
import { isReplyNote, parentId, replyTags, rootId } from '@/lib/nostr-reply';
import { originalIdOfRepost, parseRepostedEvent, serializeRepostedEvent } from '@/lib/nostr-repost';
import { encodeAvatar, handleFromPubkey, identiconDataUrl, isPlaceholderName } from '@/lib/persona';
import { STARTER_PACKS } from '@/features/onboarding/packs';
import { mutePubkey, mutedSet, unmuteTarget } from '@/core/intelligence/moderation-labels';
import { defaultWeights, getRankWeights, setRankWeights, type RankWeights } from '@/core/intelligence/edge-ranker';
import type { ChatEvent } from '@/core/chat/engine';
import { useChat } from '@/store/chat';
import { isGroupKey, useGroups } from '@/store/groups';
import { t } from '@/lib/i18n';
import { isAllowedRelayUrl } from '@/lib/local-net';
import { markShortPin } from '@/lib/pin-strength';
import { useStatus } from '@/store/status';
import {
  isNetworkNote,
  isRetiredNote,
  isSwarmNote,
  LISTEN_TAGS,
  sanitizeFollows,
  swarmNoteTags,
} from '@/core/swarm';
import { fetchCatacombFollowLists } from '@/core/network/nip51';
import {
  buildPrivateFollows,
  FOLLOWS_HANDOFF_D,
  PRIVATE_FOLLOWS_D,
  readFollowsHandoff,
} from '@/core/network/private-follows';
import { markLiveNotices, maybeAskNotifications } from '@/lib/notify';
import { clearNativePick, isNativePickOpen } from '@/lib/media-pick';
import { appOrigin } from '@/lib/display';

export type Phase = 'boot' | 'onboarding' | 'pins' | 'lock' | 'app';
export type Tab = 'feed' | 'messages' | 'groups' | 'moi' | 'settings';
export type FeedSort = 'edge' | 'chrono';

export interface NoteView {
  event: StoredEvent;
  profile?: ProfileRow;
  score: number;
  trust: TrustDistance;
  likes: number;
  liked: boolean;
  reposts: number;
  reposted: boolean;
  replies: number;
  /** Note d’origine, si c’est un partage (kind 6). */
  original?: NoteView;
  /** Photo / note parente, si on a partagé un commentaire. */
  quoted?: NoteView;
  /** Réponse la plus pertinente affichée directement sous la publication dans le fil (façon X). */
  topReply?: NoteView;
}

export interface ReplyTarget {
  id: string;
  pubkey: string;
}

export interface ThreadMsg {
  id: string;
  from: string;
  text: string;
  created_at: number;
  mine: boolean;
}

interface AppState {
  phase: Phase;
  tab: Tab;
  sort: FeedSort;
  pubkey: string | null;
  npub: string;
  mnemonicOnce: string | null;
  backupMnemonicOnce: string | null;
  notes: NoteView[];
  profiles: Record<string, ProfileRow>;
  follows: string[];
  mutes: string[];
  relays: RelayState[];
  mesh: MeshMode;
  meshHosts: string[];
  doh: { ok: boolean; resolver?: string; latencyMs: number } | null;
  power: PowerBudget;
  cacheBytes: number;
  peers: number;
  search: string;
  hits: SearchHit[];
  interactions: number;
  pinReady: boolean;
  webauthnReady: boolean;
  webauthnOk: boolean;
  kleniumReady: boolean;
  weights: RankWeights;
  composeOpen: boolean;
  quoteTarget: NoteView | null;
  studioOpen: boolean;
  studioIntent: 'gallery' | 'camera' | null;
  profileOpen: boolean;
  viewingPubkey: string | null;
  personNotes: NoteView[];
  threadId: string | null;
  threadRoot: NoteView | null;
  threadReplies: NoteView[];
  threadParent: ReplyTarget | null;
  threadFocus: boolean;
  dmPeer: string | null;
  publishing: boolean;
  error: string | null;
  inbox: ChatEvent[];
  threads: Record<string, ThreadMsg[]>;
  decoy: boolean;
  migrationFrom: string | null;
  /** État du compte de secours (messages d’urgence pré-signés). */
  emergency: { preparedAt: number; follows: number; alertDelayS: DuressAlertDelayS } | null;
  /** Dernière recherche dans les boîtes aux lettres. */
  dropReport: { channels: string[]; signedAt: number; at: number } | null;
  boot: () => Promise<void>;
  completeOnboarding: (packIds: string[], pin: string, duress: string) => Promise<void>;
  finishLaunchPins: (pin: string, duress: string) => Promise<void>;
  unlock: (pin: string) => Promise<void>;
  setTab: (t: Tab) => void;
  setSort: (s: FeedSort) => void;
  setSearch: (q: string) => void;
  publishNote: (text: string, extraTags?: string[][]) => Promise<void>;
  publishMedia: (file: Blob, caption: string, origin?: 'camera' | 'gallery') => Promise<void>;
  publishVoice: (file: Blob, durationSec: number, caption?: string, extraTags?: string[][]) => Promise<void>;
  react: (id: string, author: string) => Promise<void>;
  sendDm: (to: string, text: string) => Promise<void>;
  setPinPair: (pin: string, duress: string) => Promise<void>;
  setDuressAlertDelay: (delayS: DuressAlertDelayS) => Promise<void>;
  toggleCompose: (v?: boolean) => void;
  openQuote: (note: NoteView) => void;
  toggleStudio: (v?: boolean, intent?: 'gallery' | 'camera' | null) => void;
  toggleProfile: (v?: boolean) => void;
  openPerson: (pubkey: string) => Promise<void>;
  closePerson: () => void;
  openThread: (id: string, intent?: 'read' | 'reply', parent?: ReplyTarget | null) => Promise<void>;
  closeThread: () => void;
  setThreadParent: (parent: ReplyTarget | null) => void;
  replyTo: (text: string) => Promise<void>;
  openMessages: (pubkey: string) => void;
  setDmPeer: (pubkey: string | null) => void;
  updateProfile: (name: string, photo?: Blob | null) => Promise<void>;
  refreshCache: () => Promise<void>;
  addRelay: (url: string) => Promise<void>;
  recoverDrops: () => Promise<void>;
  refreshEmergency: () => Promise<void>;
  /** Aperçu du handoff d’abonnements (migration) — sans fusionner. */
  previewHandoffFollows: (from: string) => Promise<string[] | null>;
  /** Fusionne un handoff confirmé et republie la liste privée. */
  applyHandoffFollows: (handed: string[]) => Promise<number>;
  follow: (pubkey: string) => Promise<void>;
  unfollow: (pubkey: string) => Promise<void>;
  mutePerson: (pubkey: string) => Promise<void>;
  unmutePerson: (pubkey: string) => Promise<void>;
  repost: (id: string, author: string) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  setWeights: (w: Partial<RankWeights>) => Promise<void>;
  enableWebAuthn: () => Promise<void>;
  unlockBiometric: () => Promise<void>;
  unlockKlenium: () => Promise<void>;
  refreshKlenium: () => Promise<void>;
  importOfflineBundle: (raw: string) => Promise<{ events: number; relays: number }>;
  restoreAccount: (mnemonic: string, backupMnemonic: string | undefined, pin: string, duress: string) => Promise<void>;
  lockIfProtected: () => void;
}

let unsubLive: (() => void) | null = null;
let unsubHttp: (() => void) | null = null;
let stopMesh: (() => void) | null = null;
let meshPulse: number | undefined;
let stopSeeder: (() => void) | null = null;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

let killSwitchTimer: ReturnType<typeof setTimeout> | undefined;
let feedDebounce: ReturnType<typeof setTimeout> | undefined;
let feedDebounceStarted = 0;
let feedBusy = false;
let feedAgain = false;

/** Les événements live arrivent par rafales : on reconstruit le fil au plus toutes les ~400 ms. */
function requestFeedReload() {
  const now = Date.now();
  if (!feedDebounceStarted) feedDebounceStarted = now;
  const wait = now - feedDebounceStarted > 1200 ? 0 : 400;
  clearTimeout(feedDebounce);
  feedDebounce = setTimeout(() => {
    feedDebounce = undefined;
    feedDebounceStarted = 0;
    void useApp.getState().reloadFeed();
  }, wait);
}

let countPatchTimer: ReturnType<typeof setTimeout> | undefined;
function patchNoteCounts(n: NoteView, self: string | null): NoteView {
  return {
    ...n,
    likes: reactionCount(n.event.id),
    liked: likedBy(n.event.id, self),
    reposts: repostCount(n.event.id),
    reposted: repostedBy(n.event.id, self),
    replies: replyCount(n.event.id),
    original: n.original ? patchNoteCounts(n.original, self) : n.original,
    quoted: n.quoted ? patchNoteCounts(n.quoted, self) : n.quoted,
  };
}

/** Un like n’a pas besoin de relire toute la base. */
function requestCountPatch() {
  clearTimeout(countPatchTimer);
  countPatchTimer = setTimeout(() => {
    const self = peekSelf();
    const s = useApp.getState();
    useApp.setState({
      notes: s.notes.map((n) => patchNoteCounts(n, self)),
      threadRoot: s.threadRoot ? patchNoteCounts(s.threadRoot, self) : null,
      threadReplies: s.threadReplies.map((n) => patchNoteCounts(n, self)),
      personNotes: s.personNotes.map((n) => patchNoteCounts(n, self)),
    });
  }, 160);
}

async function warmLocalCaches(): Promise<void> {
  try {
    const evs = await recentByKind(1, 300);
    for (let i = 0; i < evs.length; i++) {
      try {
        indexNote(evs[i]);
      } catch {
        /* note locale illisible */
      }
      if (i % 64 === 63) await new Promise((r) => setTimeout(r, 0));
    }
    const profs = await db.profiles.toCollection().limit(80).toArray();
    for (const p of profs) {
      try {
        indexProfile(p);
      } catch {
        /* profil local illisible */
      }
    }
    await hydrateDeletions();
    await hydrateReactions();
    await hydrateReposts();
    await hydrateReplies();
    await startBatteryGovernor();
    await refreshMutes();
  } catch {
    /* le coffre et l’écran passent avant l’index */
  }
}

/** Affiche l’app tout de suite ; le réseau et le fil arrivent derrière. */
async function paintAndLive(pubkey: string, extra: Record<string, unknown> = {}): Promise<void> {
  setSelf(pubkey);
  const follows = sanitizeFollows(await getSealedMeta<string[]>('follows', []));
  setFollowsCache(follows);
  const incoming = await getMeta<{ from?: string } | null>('migration.incoming', null);
  useApp.setState({
    phase: 'app',
    pubkey,
    npub: toNpub(pubkey),
    follows,
    error: null,
    webauthnOk: webAuthnAvailable(),
    weights: getRankWeights(),
    migrationFrom: incoming?.from ?? null,
    ...extra,
  });
  // Hydrater DMs/groupes AVANT le live : sinon le rattrapage 1059 rejoue sons/notifs.
  await hydrateInbox();
  goLive(pubkey, follows);
  void adoptAuthorRelays([pubkey, ...follows]);
  void ensureLocalPersona(pubkey);
  maybeAskNotifications();
  void flushOutbox((ev) => relayHub.publish(ev));
  void useSafety.getState().hydrate(pubkey);
  // Écoute appli fermée (Android) : clé publique + relais où l'on reçoit ses messages.
  void dmRelaysFor(pubkey).then((dm) => startBackgroundInbox(pubkey, [...dm, ...relayHub.list()]));
  void isolateNetwork(pubkey).then((next) => {
    if (useApp.getState().pubkey !== pubkey) return;
    if (next.join(',') !== follows.join(',')) {
      setFollowsCache(next);
      useApp.setState({ follows: next });
      attachLive(pubkey, next);
    }
    requestFeedReload();
  });
  void useApp.getState().reloadFeed();
  void warmLocalCaches().then(() => requestFeedReload());
  watchLan();
  void probeDoh().then((doh) => {
    useApp.setState({ doh });
    if (doh.ok) void useApp.getState().recoverDrops();
  });
  void loadPreparedKillSwitch()
    .then((ks) => {
      if (ks) {
        useApp.setState({
          emergency: { preparedAt: ks.preparedAt, follows: ks.follows, alertDelayS: ks.alertDelayS },
        });
      }
    })
    .catch(() => undefined);
  void getMeta('interactions', 0).then((n) => useApp.setState({ interactions: n }));
  // Comptes déjà existants : publier une fois la liste privée si pas encore fait.
  void getMeta<number>('follows.private_at', 0).then((privateAt) => {
    if (privateAt > 0 || !follows.length) return;
    void publishPrivateFollows(follows).catch(() => {
      /* coffre fermé / hors-ligne */
    });
  });
}

/** Re-signe les messages d’urgence peu après chaque changement (abonnements, profil, ouverture). */
function scheduleKillSwitch(delay = 4000) {
  clearTimeout(killSwitchTimer);
  // Pas encore préparé : on le fait tout de suite, la protection ne doit pas attendre.
  if (!useApp.getState().emergency) delay = Math.min(delay, 300);
  killSwitchTimer = setTimeout(() => {
    const st = useApp.getState();
    if (st.decoy || !st.pubkey) return;
    void st.refreshEmergency();
  }, delay);
}

let blackoutTimer: ReturnType<typeof setTimeout> | undefined;
let lastDropSearch = 0;
/** Si plus aucun relais ne répond, on va chercher de nouvelles adresses dans les boîtes aux lettres. */
function watchBlackout(relays: RelayState[]) {
  const anyOpen = relays.some((r) => r.status === 'open');
  if (anyOpen || !relays.length) {
    clearTimeout(blackoutTimer);
    blackoutTimer = undefined;
    return;
  }
  if (blackoutTimer) return;
  blackoutTimer = setTimeout(() => {
    blackoutTimer = undefined;
    const st = useApp.getState();
    if (st.relays.some((r) => r.status === 'open')) return;
    if (Date.now() - lastDropSearch < 5 * 60_000) return;
    lastDropSearch = Date.now();
    void st.recoverDrops();
  }, 12_000);
}

function goLive(pubkey: string, follows: string[]) {
  scheduleKillSwitch();
  ingestContacts({
    kind: 3,
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    content: '',
    tags: follows.map((p) => ['p', p]),
    id: 'local-contacts',
    sig: '',
  } as NostrEvent);
  recomputeWoT();
  attachLive(pubkey, follows);
  attachMesh();
  registerGossipHandler(onLiveEvent);
  stopSeeder?.();
  stopSeeder = startSeeder();
}

function toNpub(pubkey: string): string {
  try {
    return nip19.npubEncode(pubkey);
  } catch {
    return pubkey;
  }
}

const POLITICS = /élection|assemblée nationale|macron|mélenchon|\brn\b|\blfi\b/i;

async function recentByKind(kind: number, cap: number): Promise<StoredEvent[]> {
  try {
    return await db.events
      .where('[kind+created_at]')
      .between([kind, Dexie.minKey], [kind, Dexie.maxKey])
      .reverse()
      .limit(cap)
      .toArray();
  } catch {
    return (await db.events.where('kind').equals(kind).reverse().sortBy('created_at')).slice(0, cap);
  }
}

async function attachOriginals(views: NoteView[]): Promise<NoteView[]> {
  const want = new Set<string>();
  const embedded = new Map<string, StoredEvent>();
  for (const v of views) {
    if (v.event.kind === 6) {
      const id = originalIdOfRepost(v.event.tags);
      const parsed = parseRepostedEvent(v.event.content);
      if (parsed && !isDeleted(parsed.id, parsed.pubkey)) embedded.set(parsed.id, { ...parsed, score: 0, seen_at: 0 });
      if (id) want.add(id);
      else if (parsed) want.add(parsed.id);
    } else if (v.event.kind === 1) {
      const qId = v.event.tags.find((t) => t[0] === 'q')?.[1];
      if (qId && qId !== v.event.id) want.add(qId);
    }
  }
  if (!want.size) return views;
  const ids = [...want];
  const rows = await db.events.bulkGet(ids);
  const found = new Map<string, StoredEvent>();
  ids.forEach((id, i) => {
    const row = rows[i] ?? embedded.get(id);
    if (row && !isDeleted(row.id, row.pubkey)) found.set(id, row);
  });
  const extra = new Set<string>();
  for (const ev of found.values()) {
    if (!isReplyNote(ev.kind, ev.tags)) continue;
    const ctx = rootId(ev.tags) || parentId(ev.tags);
    if (ctx && !found.has(ctx)) extra.add(ctx);
  }
  if (extra.size) {
    const more = await db.events.bulkGet([...extra]);
    [...extra].forEach((id, i) => {
      if (more[i]) found.set(id, more[i]!);
    });
  }
  if (!found.size) return views;
  const nested = await viewsForEvents([...found.values()]);
  const nmap = new Map(nested.map((n) => [n.event.id, n]));
  return views.map((v) => {
    if (v.event.kind === 6) {
      const id = originalIdOfRepost(v.event.tags) ?? parseRepostedEvent(v.event.content)?.id;
      const original = id ? nmap.get(id) : undefined;
      if (!original) return v;
      const ctxId = isReplyNote(original.event.kind, original.event.tags)
        ? rootId(original.event.tags) || parentId(original.event.tags)
        : null;
      const quoted = ctxId && ctxId !== original.event.id ? nmap.get(ctxId) : undefined;
      return { ...v, original, quoted };
    }
    if (v.event.kind === 1) {
      const qId = v.event.tags.find((t) => t[0] === 'q')?.[1];
      const quoted = qId && qId !== v.event.id ? nmap.get(qId) : undefined;
      if (!quoted) return v;
      return { ...v, quoted };
    }
    return v;
  });
}

async function attachTopReplies(views: NoteView[]): Promise<NoteView[]> {
  const byParent = new Map<string, string[]>();
  const allReplyIds = new Set<string>();
  for (const v of views) {
    const target = v.original ?? v;
    const kids = replyIdsOf(target.event.id);
    if (!kids.length) continue;
    byParent.set(v.event.id, kids);
    for (const id of kids) allReplyIds.add(id);
  }
  if (!allReplyIds.size) return views;
  const ids = [...allReplyIds];
  const rows = await db.events.bulkGet(ids);
  const evMap = new Map<string, StoredEvent>();
  ids.forEach((id, i) => {
    const ev = rows[i];
    if (ev && ev.kind === 1 && !isDeleted(ev.id, ev.pubkey) && !isRetiredNote(ev.tags)) evMap.set(id, ev);
  });
  if (!evMap.size) return views;

  const chosen = new Map<string, StoredEvent>();
  for (const v of views) {
    const kids = byParent.get(v.event.id);
    if (!kids) continue;
    const candidates = kids.map((id) => evMap.get(id)).filter((e): e is StoredEvent => Boolean(e));
    if (!candidates.length) continue;
    candidates.sort((a, b) => {
      const likeDiff = reactionCount(b.id) - reactionCount(a.id);
      if (likeDiff !== 0) return likeDiff;
      const trustDiff = trustOf(a.pubkey) - trustOf(b.pubkey);
      if (trustDiff !== 0) return trustDiff;
      const repDiff = replyCount(b.id) - replyCount(a.id);
      if (repDiff !== 0) return repDiff;
      return b.created_at - a.created_at;
    });
    chosen.set(v.event.id, candidates[0]!);
  }
  if (!chosen.size) return views;

  const pubs = [...new Set([...chosen.values()].map((e) => e.pubkey))];
  const profs = await db.profiles.bulkGet(pubs);
  const pmap = new Map(pubs.map((p, i) => [p, profs[i]]));
  const self = peekSelf();

  return views.map((v) => {
    const best = chosen.get(v.event.id);
    if (!best) return v;
    return { ...v, topReply: toView(best, pmap.get(best.pubkey), self) };
  });
}

async function buildViews(sort: FeedSort): Promise<NoteView[]> {
  let events = (await Promise.all([recentByKind(1, 160), recentByKind(6, 60), recentByKind(42, 30)])).flat();
  if (getRankWeights().hidePolitics) {
    events = events.filter((e) => !POLITICS.test(e.content));
  }
  events = events.filter((e) => !isReplyNote(e.kind, e.tags));
  events = events.filter((e) => !isDeleted(e.id, e.pubkey));
  const self = peekSelf();
  events = events.filter((e) => !isRetiredNote(e.tags) && (e.pubkey === self || isSwarmNote(e.tags)));
  const views = await viewsForEvents(events);
  if (sort === 'edge') views.sort((a, b) => b.score - a.score);
  else views.sort((a, b) => b.event.created_at - a.event.created_at);
  return attachTopReplies(await attachOriginals(views.slice(0, 60)));
}

function toView(event: StoredEvent, profile: ProfileRow | undefined, self: string | null): NoteView {
  return {
    event,
    profile,
    score: scoreOf(event),
    trust: trustOf(event.pubkey),
    likes: reactionCount(event.id),
    liked: likedBy(event.id, self),
    reposts: repostCount(event.id),
    reposted: repostedBy(event.id, self),
    replies: replyCount(event.id),
  };
}

async function viewsForEvents(events: StoredEvent[]): Promise<NoteView[]> {
  const pubs = [...new Set(events.map((e) => e.pubkey))];
  const profs = await db.profiles.bulkGet(pubs);
  const pmap = new Map(pubs.map((p, i) => [p, profs[i]]));
  const self = peekSelf();
  return events.map((event) => toView(event, pmap.get(event.pubkey), self));
}

async function authorViews(pubkey: string): Promise<NoteView[]> {
  const rows = await db.events.where('pubkey').equals(pubkey).toArray();
  const events = rows
    .filter(
      (e) =>
        (e.kind === 1 || e.kind === 6 || e.kind === 42) &&
        !isReplyNote(e.kind, e.tags) &&
        !isDeleted(e.id, e.pubkey) &&
        !isRetiredNote(e.tags),
    )
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, 80);
  const profile = await db.profiles.get(pubkey);
  const self = peekSelf();
  return events.map((event) => toView(event, profile, self));
}

async function eventById(id: string): Promise<StoredEvent | undefined> {
  const local = await db.events.get(id);
  if (local) return local;
  const ev = await relayHub.get({ ids: [id] });
  if (!ev) return undefined;
  await ingestEvent(ev);
  return db.events.get(id);
}

function collectThreadEvents(root: string, pool: StoredEvent[]): StoredEvent[] {
  const byParent = new Map<string, StoredEvent[]>();
  for (const e of pool) {
    if (e.id === root || e.kind !== 1) continue;
    const p = parentId(e.tags);
    if (!p) continue;
    const arr = byParent.get(p) ?? [];
    arr.push(e);
    byParent.set(p, arr);
  }
  const out: StoredEvent[] = [];
  const queue = [root];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    for (const kid of byParent.get(id) ?? []) {
      if (seen.has(kid.id)) continue;
      seen.add(kid.id);
      out.push(kid);
      queue.push(kid.id);
    }
  }
  return out.sort((a, b) => a.created_at - b.created_at);
}

async function loadThread(id: string): Promise<{ root: NoteView | null; replies: NoteView[] }> {
  const seen = new Set<string>([id]);
  const queue = [id];
  const kidIds: string[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const kid of replyIdsOf(cur)) {
      if (seen.has(kid)) continue;
      seen.add(kid);
      kidIds.push(kid);
      queue.push(kid);
    }
  }
  let related: StoredEvent[] = [];
  if (kidIds.length) {
    related = (await db.events.bulkGet(kidIds)).filter((e): e is StoredEvent => Boolean(e));
  } else {
    related = collectThreadEvents(id, await recentByKind(1, 250));
  }
  related = related.filter((e) => !isDeleted(e.id, e.pubkey));
  related.sort((a, b) => a.created_at - b.created_at);
  const rootEvent = await eventById(id);
  const views = await viewsForEvents(rootEvent ? [rootEvent, ...related] : related);
  const root = views.find((v) => v.event.id === id) ?? null;
  const replies = views.filter((v) => v.event.id !== id);
  return { root, replies };
}

async function signAndSend(tmpl: EventTemplate, powBits?: number): Promise<NostrEvent> {
  const sk = getSecretKey();
  const pubkey = getPublicKey(sk);
  const bits = powBits ?? (tmpl.kind === 1 || tmpl.kind === 42 || tmpl.kind === 1311 ? 16 : 0);
  const event = bits > 0 ? await mineEvent(tmpl, pubkey, sk, bits) : finalizeEvent(tmpl, sk);
  await enqueueOutbox(event);
  const writes = [...new Set([...relayHub.list(), ...(await relaysFor(pubkey, 'write'))])];
  try {
    const ok = await relayHub.publish(event, writes);
    if (ok > 0) await db.outbox_queue.delete(event.id);
  } catch {
    /* outbox gardera */
  }
  await ingestEvent(event);
  return event;
}

/** Publie la liste chiffrée + un kind 3 vide pour écraser l’ancienne liste publique. */
async function publishPrivateFollows(follows: string[]): Promise<void> {
  const sk = getSecretKey();
  const prev = await getMeta<number>('follows.private_at', 0);
  const now = Math.floor(Date.now() / 1000);
  // Strictement croissant : deux pubs dans la même seconde restent ordonnées.
  const createdAt = Math.max(now, prev + 1);
  const privateEv = await signAndSend(buildPrivateFollows(sk, follows, createdAt));
  await setMeta('follows.private_at', privateEv.created_at);
  await signAndSend({
    kind: 3,
    created_at: Math.max(Math.floor(Date.now() / 1000), privateEv.created_at),
    tags: [],
    content: '',
  });
}

let reattachTimer: ReturnType<typeof setTimeout> | undefined;

async function rememberSwarmPeer(peer: string): Promise<void> {
  const self = peekSelf();
  if (!self || peer === self) return;
  const peers = await getMeta<string[]>('swarm.peers', []);
  if (peers.includes(peer)) return;
  await setMeta('swarm.peers', [...peers, peer].slice(-300));
  if (reattachTimer) clearTimeout(reattachTimer);
  reattachTimer = setTimeout(() => {
    const st = useApp.getState();
    if (st.pubkey) attachLive(st.pubkey, st.follows);
  }, 800);
}

async function genuineSwarmPeers(follows: string[]): Promise<string[]> {
  const stored = (await getMeta<string[]>('swarm.peers', [])).slice(-80);
  const keep: string[] = [];
  for (const p of stored) {
    if (!p || follows.includes(p)) continue;
    const sample = await db.events.where('pubkey').equals(p).limit(8).toArray();
    if (sample.some((e) => isSwarmNote(e.tags))) keep.push(p);
  }
  return keep;
}

async function ensureLocalPersona(pubkey: string): Promise<void> {
  const me = await db.profiles.get(pubkey);
  const label = me?.display_name || me?.name || '';
  if (me?.picture && label && !isPlaceholderName(label)) return;
  const handle = handleFromPubkey(pubkey);
  await signAndSend({
    kind: 0,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: JSON.stringify({
      name: handle,
      display_name: handle,
      about: me?.about || 'sur Glimium',
      picture: me?.picture || identiconDataUrl(pubkey, 128),
    }),
  });
}

function peekSelf(): string | null {
  try {
    return getLocalPubkey();
  } catch {
    return null;
  }
}

async function isolateNetwork(self: string): Promise<string[]> {
  const raw = await getSealedMeta<string[]>('follows', []);
  const follows = sanitizeFollows(raw);
  if (follows.join(',') !== [...new Set(raw.filter(Boolean))].join(',')) {
    await setSealedMeta('follows', follows);
    void pushInboxSession();
    try {
      await publishPrivateFollows(follows);
    } catch {
      /* coffre encore fermé */
    }
  }
  const lastPurge = await getMeta('purge.v2b.at', 0);
  if (Date.now() - lastPurge > 30 * 60_000) {
    if (!lastPurge) await setMeta('swarm.peers', []);
    await purgeForeignNotes(self);
    await setMeta('purge.v2b.at', Date.now());
  }
  return follows;
}

async function adoptAuthorRelays(authors: string[]): Promise<void> {
  const lists = await Promise.all(authors.slice(0, 24).map((p) => relaysFor(p, 'read')));
  const extra = [...new Set(lists.flat())].slice(0, 12);
  for (const url of extra) relayHub.addRelay(url);
}

async function hydrateInbox(): Promise<void> {
  await Promise.all([useChat.getState().hydrate(), useGroups.getState().hydrate()]).catch(() => {});
  void useSafety.getState().checkPeople(Object.keys(useChat.getState().threads).filter((p) => !isGroupKey(p)));
}

const reactingLock = new Set<string>();

function onLiveEvent(event: NostrEvent) {
  if (event.kind === 30315) {
    useStatus.getState().ingest(event);
    return;
  }
  if (isSwarmNote(event.tags)) void rememberSwarmPeer(event.pubkey);
  void ingestEvent(event).then(async (dm) => {
    if (event.kind === 1059) {
      // Toujours marquer vu côté Android (y compris mes copies / bloqués) :
      // sinon le service re-notifie DM et groupes au passage en arrière-plan.
      markWrapSeen(event);
      // Pas de notification pour un contact bloqué ni pour les accusés « vu » / « écrit… » / réactions.
      if (!dm) maybeNotifyWrap(event, useApp.getState().pubkey);
      else if (!dm.mine && !useChat.getState().blocked[dm.peer]) {
        const t = dm.cls.type;
        if (t === 'text' || t === 'file' || t === 'inline-file' || t === 'effect') {
          maybeNotifyWrap(event, useApp.getState().pubkey, {
            rumorId: dm.rumor.id,
            rumorCreatedAt: dm.rumor.created_at,
          });
        }
        if (!isGroupKey(dm.peer)) void useSafety.getState().checkPeople([dm.peer]);
      }
    }
    if (dm) useApp.getState().absorbDm(dm);
    if (event.kind === 1776) {
      void Promise.all([
        getMeta<{ from?: string } | null>('migration.incoming', null),
        getSealedMeta<string[]>('follows', []),
      ]).then(([row, follows]) => {
        useApp.setState({
          ...(row?.from ? { migrationFrom: row.from } : {}),
          follows,
        });
      });
    }
    if (event.kind === 0) {
      const row = await db.profiles.get(event.pubkey);
      if (!row) return;
      useApp.setState((s) => ({
        profiles: { ...s.profiles, [event.pubkey]: row },
        notes: s.notes.map((n) => (n.event.pubkey === event.pubkey ? { ...n, profile: row } : n)),
      }));
      return;
    }
    if (event.kind === 7 || event.kind === 9735) {
      requestCountPatch();
      return;
    }
    if (event.kind === 6) requestCountPatch();
    if (event.kind === 1 || event.kind === 6 || event.kind === 42 || event.kind === 5) requestFeedReload();
  });
}

function attachLive(pubkey: string, authors: string[]) {
  unsubLive?.();
  unsubHttp?.();
  // Rattrapage 48 h OK pour le fil — mais ne pas rejouer les notifications déjà vues.
  markLiveNotices(Math.floor(Date.now() / 1000) - 2);
  const since = Math.floor(Date.now() / 1000) - 48 * 3600;
  void genuineSwarmPeers(authors).then((swarm) => {
    const uniqueAuthors = [...new Set([pubkey, ...authors, ...swarm])];
    const filters = [
      { kinds: [0], authors: uniqueAuthors },
      { kinds: [1, 3, 5, 6, 7], authors: uniqueAuthors, since, limit: 400 },
      { kinds: [30000], authors: [pubkey], '#d': [PRIVATE_FOLLOWS_D], limit: 1 },
      { kinds: [1776], authors: uniqueAuthors, limit: 40 },
      { kinds: [30078], authors: uniqueAuthors, '#d': [SUCCESSOR_D], limit: 80 },
      { kinds: [1, 5, 6, 42], '#t': LISTEN_TAGS, since, limit: 300 },
      { kinds: [10002, 10050], authors: uniqueAuthors, limit: 80 },
      { kinds: [30315], authors: uniqueAuthors, limit: 120 },
      { kinds: [1985], since, limit: 80 },
      // Signalements (NIP-56) faits par les gens que je suis et mes modérateurs de confiance.
      { kinds: [1984, 1985], authors: [...new Set([...uniqueAuthors, ...useSafety.getState().moderators])], limit: 400 },
      { kinds: [1059], '#p': [pubkey], since: since - 2 * 3600, limit: 200 },
      { kinds: [1776], '#p': [pubkey], since, limit: 20 },
      { kinds: [7], '#p': [pubkey], since, limit: 200 },
      { kinds: [1, 42], '#p': [pubkey], since, limit: 200 },
      { kinds: [25050, 24242], since: Math.floor(Date.now() / 1000) - 120, limit: 40 },
      { kinds: [9735], since, limit: 40 },
    ];
    unsubLive = relayHub.subscribe(filters, onLiveEvent);
    unsubHttp = relayHub.startHttpPoll(
      [{ kinds: [1, 5, 6, 42], '#t': LISTEN_TAGS, since, limit: 80 }],
      onLiveEvent,
    );
    void hydrateProfiles(uniqueAuthors).then((got) => {
      if (got) requestFeedReload();
    });
    void adoptAuthorRelays(uniqueAuthors);
  });
}

function attachMesh(): void {
  stopMesh?.();
  if (meshPulse) window.clearInterval(meshPulse);
  stopMesh = startMeshSync((raw) => {
    try {
      const parsed = parseOfflinePacket(raw);
      for (const ev of parsed.events) {
        void ingestEvent(ev).then((dm) => {
          if (dm) useApp.getState().absorbDm(dm);
          void useApp.getState().reloadFeed();
        });
      }
      for (const url of parsed.relays) relayHub.addRelay(url);
    } catch {
      /* paquet mesh illisible */
    }
  });
  meshPulse = window.setInterval(() => {
    void db.events
      .orderBy('created_at')
      .reverse()
      .limit(6)
      .toArray()
      .then((evs) => {
        const st = useApp.getState();
        broadcastMeshPacket(buildSharePayload(appOrigin(), st.npub, relayHub.list(), evs));
      });
  }, 40000);
}

function stopLiveConnections(): void {
  unsubLive?.();
  unsubLive = null;
  unsubHttp?.();
  unsubHttp = null;
  stopMesh?.();
  stopMesh = null;
  if (meshPulse) {
    window.clearInterval(meshPulse);
    meshPulse = undefined;
  }
  stopSeeder?.();
  stopSeeder = null;
  closeSwarm();
}

function watchLan(): void {
  // Jamais de scan LAN en mode fantôme, ni tant qu'Internet fonctionne (évite 70 requêtes HTTP locales
  // au démarrage et l'injection de relais depuis un Wi-Fi public).
  if (ghostOn()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine) return;
  void startMeshWatch().then(async (hosts) => {
    if (!hosts.length) return;
    useApp.setState({ meshHosts: hosts });
    void setMeta('mesh.hosts', hosts);
    const packs = await pullLanPacks(hosts);
    for (const raw of packs) {
      try {
        const parsed = parseOfflinePacket(raw);
        // En découverte LAN passive, on n'importe que les événements signés vérifiés — jamais les relais tiers.
        for (const ev of parsed.events) await ingestEvent(ev);
      } catch {
        /* paquet LAN illisible */
      }
    }
    await useApp.getState().reloadFeed();
  });
}

interface AppStatePrivate extends AppState {
  absorbDm: (ev: ChatEvent) => void;
  reloadFeed: () => Promise<void>;
}

export const useApp = create<AppStatePrivate>((set, get) => ({
  phase: 'boot',
  tab: 'feed',
  sort: 'chrono',
  pubkey: null,
  npub: '',
  mnemonicOnce: null,
  backupMnemonicOnce: null,
  notes: [],
  profiles: {},
  follows: [],
  mutes: [],
  relays: [],
  mesh: detectMeshMode(),
  meshHosts: [],
  doh: null,
  power: getPowerBudget(),
  cacheBytes: 0,
  peers: 0,
  search: '',
  hits: [],
  interactions: 0,
  pinReady: false,
  webauthnReady: false,
  webauthnOk: false,
  kleniumReady: false,
  weights: { ...defaultWeights },
  composeOpen: false,
  quoteTarget: null,
  studioOpen: false,
  studioIntent: null,
  profileOpen: false,
  viewingPubkey: null,
  personNotes: [],
  threadId: null,
  threadRoot: null,
  threadReplies: [],
  threadParent: null,
  threadFocus: false,
  dmPeer: null,
  publishing: false,
  error: null,
  inbox: [],
  threads: {},
  decoy: false,
  migrationFrom: null,
  emergency: null,
  dropReport: null,

  absorbDm: (ev) => {
    // Signaux d'appel → store des appels ; le reste → messagerie (store/chat.ts).
    if (ev.cls.type.startsWith('call-')) {
      // Un contact bloqué ne peut pas appeler (les messages étaient déjà filtrés, pas les appels).
      if (!ev.mine && useChat.getState().blocked[ev.peer]) return;
      // Un inconnu (que je ne suis pas et à qui je n'ai jamais écrit) ne fait pas sonner :
      // pas de harcèlement nocturne, et pas de réponse qui révélerait mon adresse IP.
      if (!ev.mine && ev.cls.type === 'call-offer') {
        const known = get().follows.includes(ev.peer) || (useChat.getState().threads[ev.peer] ?? []).some((m) => m.mine);
        if (!known) {
          void import('@/store/chat').then(({ addCallLine }) => addCallLine(ev.peer, `📞 ${t('call.line.stranger')}`, false, ev.rumor.created_at));
          return;
        }
      }
      void import('@/store/call').then(({ useCall }) => useCall.getState().signal(ev));
      return;
    }
    if (ev.cls.type === 'relay-offer') {
      // Relais prêté : seulement de mes contacts, ou de moi-même (mon PC prête à mon téléphone).
      const self = get().pubkey;
      const from = ev.mine ? self : ev.peer;
      if (!from || (from !== self && !get().follows.includes(from))) return;
      if (ev.mine && ev.peer !== self) return;
      const content = ev.rumor.content;
      void import('@/core/call/peer-relays').then(({ saveRelayOffer }) => saveRelayOffer(from, content));
      return;
    }
    useChat.getState().absorb(ev);
  },

  reloadFeed: async () => {
    if (feedBusy) {
      feedAgain = true;
      return;
    }
    feedBusy = true;
    try {
      const { sort } = get();
      const notes = await buildViews(sort);
      const pubs = [
        ...new Set(
          notes.flatMap((n) =>
            [n.event.pubkey, n.original?.event.pubkey, n.quoted?.event.pubkey, n.topReply?.event.pubkey].filter(Boolean) as string[],
          ),
        ),
      ];
      const rows = pubs.length ? await db.profiles.bulkGet(pubs) : [];
      const threadId = get().threadId;
      let threadRoot = get().threadRoot;
      let threadReplies = get().threadReplies;
      if (threadId) {
        const t = await loadThread(threadId);
        threadRoot = t.root;
        threadReplies = t.replies;
      }
      const threadGone = Boolean(threadId && isDeleted(threadId));
      set((s) => {
        const profiles = { ...s.profiles };
        pubs.forEach((p, i) => {
          if (rows[i]) profiles[p] = rows[i]!;
        });
        return {
          notes,
          profiles,
          follows: sanitizeFollows(followList()),
          peers: activePeerCount(),
          threadId: threadGone ? null : s.threadId,
          threadRoot: threadGone ? null : threadRoot,
          threadReplies: threadGone ? [] : threadReplies,
          threadParent: threadGone ? null : s.threadParent,
          threadFocus: threadGone ? false : s.threadFocus,
        };
      });
      const authors = [
        ...new Set(notes.flatMap((n) => [n.event.pubkey, n.topReply?.event.pubkey].filter(Boolean) as string[])),
      ];
      void hydrateProfiles(authors).then((got) => {
        if (got) requestFeedReload();
      });
    } finally {
      feedBusy = false;
      if (feedAgain) {
        feedAgain = false;
        requestFeedReload();
      }
    }
  },

  boot: async () => {
    const attachShell = () => {
      relayHub.onStatus((relays) => {
        set({ relays });
        watchBlackout(relays);
      });
      window.addEventListener('online', () => {
        set({ mesh: detectMeshMode(true) });
        const st = get();
        if (st.phase === 'app' && st.pubkey) {
          relayHub.resetPool();
          attachLive(st.pubkey, st.follows);
          void flushOutbox((ev) => relayHub.publish(ev));
        }
      });
      window.addEventListener('offline', () => set({ mesh: detectMeshMode(false) }));
      if (!Capacitor.isNativePlatform()) {
        // Bureau (Linux/Windows) & Web : reconnexion propre au retour de la barre système / veille + garde-fou sockets zombies.
        let desktopHiddenAt = 0;
        const reconnectDesktop = (forceReset: boolean) => {
          const st = get();
          if (st.phase !== 'app' || !st.pubkey || navigator.onLine === false) return;
          if (forceReset) relayHub.resetPool();
          attachLive(st.pubkey, st.follows);
          void st.reloadFeed();
          void flushOutbox((ev) => relayHub.publish(ev));
        };
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) {
            desktopHiddenAt = Date.now();
            return;
          }
          const awayMs = desktopHiddenAt ? Date.now() - desktopHiddenAt : 0;
          desktopHiddenAt = 0;
          if (awayMs > 30_000 || !relayHub.hasOpenRelay()) {
            reconnectDesktop(!relayHub.hasOpenRelay() || awayMs > 5 * 60_000);
          }
        });
        window.setInterval(() => {
          const st = get();
          if (st.phase !== 'app' || !st.pubkey || navigator.onLine === false) return;
          const silentMs = Date.now() - relayHub.lastActivityAt();
          if (!relayHub.hasOpenRelay() || silentMs > 8 * 60_000) {
            reconnectDesktop(true);
          }
        }, 3 * 60_000);
      }
      if (Capacitor.isNativePlatform()) {
        let hiddenAt = 0;
        void CapApp.addListener('appStateChange', (s) => {
          if (!s.isActive) {
            if (isNativePickOpen()) return;
            hiddenAt = Date.now();
            // « Tout de suite » : on verrouille dès qu'on quitte l'appli (comportement d'avant).
            if (getLockDelayS() === 0) get().lockIfProtected();
            return;
          }
          const picking = isNativePickOpen();
          clearNativePick();
          const away = hiddenAt;
          hiddenAt = 0;
          if (!picking && shouldLockOnResume(away)) {
            get().lockIfProtected();
            if (get().phase === 'lock') return;
          }
          const st = get();
          if (st.phase !== 'app') return;
          if (st.pubkey) attachLive(st.pubkey, st.follows);
          void st.reloadFeed();
          void flushOutbox((ev) => relayHub.publish(ev));
        });
      }
    };
    try {
    await db.open();
    attachShell();

    const exists = await hasVault();
    if (!exists) {
      const id = await createIdentity();
      setSelf(id.pubkey);
      set({
        phase: 'onboarding',
        pubkey: id.pubkey,
        npub: toNpub(id.pubkey),
        mnemonicOnce: id.mnemonic,
        backupMnemonicOnce: id.backupMnemonic,
      });
      return;
    }

    const savedW = await getMeta<Partial<RankWeights> | null>('rank.weights', null);
    if (savedW) setRankWeights(savedW);

    const pin = await isPinEnabled();
    const bio = await isWebAuthnEnabled();
    const klen = await hasKleniumKeys();
    if (pin || bio || klen) {
      set({
        phase: 'lock',
        pinReady: pin,
        webauthnReady: bio,
        webauthnOk: webAuthnAvailable(),
        kleniumReady: klen,
        weights: getRankWeights(),
      });
      return;
    }

    await warmLocalCaches();
    const pubkey = await unlockWithMasterKey();
    const onboarded = await getMeta('onboarded', false);
    if (!onboarded) {
      setSelf(pubkey);
      set({ phase: 'onboarding', pubkey, npub: toNpub(pubkey) });
      return;
    }
    setSelf(pubkey);
    set({
      phase: 'pins',
      pubkey,
      npub: toNpub(pubkey),
      pinReady: false,
      webauthnOk: webAuthnAvailable(),
      weights: getRankWeights(),
    });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'démarrage impossible';
      try {
        const pin = await isPinEnabled();
        const bio = await isWebAuthnEnabled();
        const klen = await hasKleniumKeys();
        if ((await hasVault()) && (pin || bio || klen)) {
          set({
            error: msg,
            phase: 'lock',
            pinReady: pin,
            webauthnReady: bio,
            webauthnOk: webAuthnAvailable(),
            kleniumReady: klen,
          });
          return;
        }
      } catch {
        /* repli accueil */
      }
      set({ error: msg, phase: 'onboarding' });
    }
  },

  completeOnboarding: async (packIds, pin, duress) => {
    try {
      await setPins(pin, duress);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'codes invalides' });
      throw err;
    }
    const packs = STARTER_PACKS.filter((p) => packIds.includes(p.id));
    const listed = await fetchCatacombFollowLists(packIds).catch(() => []);
    const follows = sanitizeFollows([...packs.flatMap((p) => p.follows), ...listed]);
    const pubkey = getLocalPubkey();
    await setSealedMeta('follows', follows);
    void pushInboxSession();
    await setMeta('onboarded', true);
    await setMeta('packs', packIds);
    ingestContacts({
      kind: 3,
      pubkey,
      created_at: Math.floor(Date.now() / 1000),
      content: '',
      tags: follows.map((p) => ['p', p]),
      id: 'boot-contacts',
      sig: '',
    } as NostrEvent);
    recomputeWoT();

    const now = Math.floor(Date.now() / 1000);
    const relays = relayHub.list();
    await Promise.allSettled([
      signAndSend({
        kind: 0,
        created_at: now,
        tags: [],
        content: JSON.stringify({
          name: handleFromPubkey(pubkey),
          about: 'sur Glimium',
          display_name: handleFromPubkey(pubkey),
          picture: identiconDataUrl(pubkey, 128),
        }),
      }),
      publishPrivateFollows(follows),
      signAndSend({
        kind: 10002,
        created_at: now,
        tags: relays.map((r) => ['r', r]),
        content: '',
      }),
      signAndSend({
        kind: 10050,
        created_at: now,
        tags: relays.map((r) => ['relay', r]),
        content: '',
      }),
    ]);
    await purgeForeignNotes(pubkey);
    goLive(pubkey, follows);
    void useSafety.getState().hydrate(pubkey);
    void dmRelaysFor(pubkey).then((dm) => startBackgroundInbox(pubkey, [...dm, ...relayHub.list()]));
    void adoptAuthorRelays([pubkey, ...follows]);
    maybeAskNotifications();
    void probeDoh().then((doh) => {
      set({ doh });
      if (doh.ok) void get().recoverDrops();
    });
    watchLan();
    await get().reloadFeed();
    set({
      phase: 'app',
      follows,
      composeOpen: false,
      pinReady: true,
      webauthnOk: webAuthnAvailable(),
      webauthnReady: await isWebAuthnEnabled(),
      kleniumReady: await hasKleniumKeys(),
      weights: getRankWeights(),
      error: null,
    });
  },

  finishLaunchPins: async (pin, duress) => {
    try {
      await setPins(pin, duress);
      await paintAndLive(getLocalPubkey(), {
        pinReady: true,
        webauthnReady: await isWebAuthnEnabled(),
      kleniumReady: await hasKleniumKeys(),
        decoy: await getMeta('session.decoy', false),
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'codes invalides' });
      throw err;
    }
  },

  unlock: async (pin) => {
    try {
      const verdict = await unlockWithPin(pin);
      if (verdict === 'ok') markShortPin(pin.length < PIN_MIN);
      if (verdict === 'duress') {
        stopLiveConnections();
        const { deferred } = await triggerDuress((ev) => relayHub.publish(ev));
        // Code de panique : plus aucune conversation en mémoire (la base est déjà effacée),
        // et plus d'écoute en arrière-plan pour l'ancien compte.
        useChat.getState().reset();
        useGroups.getState().reset();
        useSafety.getState().reset();
        await stopBackgroundInbox();
        const id = await createIdentity();
        setSelf(id.pubkey);
        // Le faux compte doit survivre à un redémarrage, et envoyer discrètement
        // les messages d’urgence restés en attente dès que le réseau répond.
        // Enqueue retardé ici : dataKey du faux compte permet de sceller l’outbox.
        for (const row of deferred) {
          try {
            await enqueueOutbox(row.event, row.not_before);
          } catch {
            /* rien de plus */
          }
        }
        await setMeta('onboarded', true);
        await setMeta('session.decoy', true);
        void flushOutbox((ev) => relayHub.publish(ev));
        const retry = window.setInterval(() => {
          void db.outbox_queue.count().then((n) => {
            if (!n) window.clearInterval(retry);
            else void flushOutbox((ev) => relayHub.publish(ev));
          });
        }, 30_000);
        set({
          phase: 'app',
          decoy: true,
          pubkey: id.pubkey,
          npub: toNpub(id.pubkey),
          follows: [],
          notes: [],
          // Le faux compte doit ressembler à un compte tout neuf, jamais protégé.
          pinReady: false,
          webauthnReady: false,
          emergency: null,
          interactions: 0,
          threads: {},
          inbox: [],
          mutes: [],
          migrationFrom: null,
          error: null,
          mnemonicOnce: null,
          backupMnemonicOnce: null,
        });
        return;
      }
      await paintAndLive(getLocalPubkey(), {
        pinReady: true,
        webauthnReady: await isWebAuthnEnabled(),
      kleniumReady: await hasKleniumKeys(),
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'PIN invalide' });
    }
  },

  setTab: (tab) =>
    set((s) => ({
      tab,
      dmPeer:
        tab === 'messages'
          ? s.tab === 'messages' || (s.dmPeer && isGroupKey(s.dmPeer))
            ? null
            : s.dmPeer
          : tab === 'groups'
            ? s.tab === 'groups' || (s.dmPeer && !isGroupKey(s.dmPeer))
              ? null
              : s.dmPeer
            : null,
    })),
  setSort: (sort) => {
    set({ sort });
    void get().reloadFeed();
  },
  setSearch: (search) => {
    set({ search, hits: searchLocal(search) });
    if (searchTimer) clearTimeout(searchTimer);
    const q = search.trim();
    if (q.length < 3) return;
    searchTimer = setTimeout(() => {
      void relayHub.search(q).then(async (events) => {
        const self = get().pubkey;
        for (const ev of events) {
          if (!isNetworkNote(ev, self)) continue;
          await ingestEvent(ev);
        }
        if (useApp.getState().search.trim() !== q) return;
        set({ hits: searchLocal(q) });
        await get().reloadFeed();
      });
    }, 420);
  },

  publishNote: async (text, extraTags = []) => {
    const content = text.trim();
    if (!content) return;
    set({ publishing: true });
    try {
      await signAndSend({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: swarmNoteTags(extraTags),
        content,
      });
      const interactions = get().interactions + 1;
      await setMeta('interactions', interactions);
      set({ interactions, composeOpen: false, quoteTarget: null, publishing: false });
      await get().reloadFeed();
    } catch (err) {
      set({ publishing: false, error: err instanceof Error ? err.message : 'publication impossible' });
    }
  },

  publishMedia: async (file, caption, origin = 'gallery') => {
    set({ publishing: true, studioOpen: true });
    try {
      const video = file.type.startsWith('video/');
      if (video) {
        const layers = await encodeVideoLayers(file);
        const packed = await splitAndEncrypt(layers.preview);
        await storeChunks(packed.hash, packed.chunks, true);
        await seedBlob(packed.hash, layers.preview, true, true);
        const hdHash = await sha256Hex(await layers.hd.arrayBuffer());
        await seedBlob(hdHash, layers.hd, true, true);
        await signAndSend({
          kind: 1,
          created_at: Math.floor(Date.now() / 1000),
          tags: swarmNoteTags([
            ['ghost', layers.ghostDataUrl],
            ['x', packed.hash],
            ['hd', hdHash],
            ['m', layers.previewMime || file.type || 'video/mp4'],
          ]),
          content: caption.trim(),
        });
      } else {
        const ghost = await encodeGhost(file);
        const poc = origin === 'camera' ? await certifyCapture(file) : null;
        const packed = await splitAndEncrypt(ghost.preview);
        await storeChunks(packed.hash, packed.chunks, true);
        await seedBlob(packed.hash, ghost.preview, true, true);
        const hdHash = await sha256Hex(await ghost.hd.arrayBuffer());
        await seedBlob(hdHash, ghost.hd, true, false);
        await signAndSend({
          kind: 1,
          created_at: Math.floor(Date.now() / 1000),
          tags: swarmNoteTags([
            ['ghost', ghost.ghostDataUrl],
            ...(poc ? [poc.tag] : []),
            ['x', packed.hash],
            ['hd', hdHash],
            ['m', file.type],
          ]),
          content: caption.trim(),
        });
      }
      const interactions = get().interactions + 1;
      await setMeta('interactions', interactions);
      set({ interactions, studioOpen: false, publishing: false });
      await get().reloadFeed();
      await get().refreshCache();
    } catch (err) {
      set({ publishing: false, error: err instanceof Error ? err.message : 'média refusé' });
    }
  },

  publishVoice: async (file, durationSec, caption = '', extraTags = []) => {
    set({ publishing: true });
    try {
      const packed = await splitAndEncrypt(file);
      await storeChunks(packed.hash, packed.chunks, true);
      await seedBlob(packed.hash, file, true, true);
      const mime = file.type || 'audio/webm';
      await signAndSend({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: swarmNoteTags([
          ['x', packed.hash],
          ['m', mime],
          ['t', 'voice'],
          ['dur', String(Math.max(1, Math.round(durationSec)))],
          ...extraTags,
        ]),
        content: caption.trim(),
      });
      const interactions = get().interactions + 1;
      await setMeta('interactions', interactions);
      set({ interactions, composeOpen: false, publishing: false });
      await get().reloadFeed();
      await get().refreshCache();
    } catch (err) {
      set({ publishing: false, error: err instanceof Error ? err.message : 'vocal refusé' });
    }
  },

  react: async (id, author) => {
    const self = get().pubkey;
    if (!self || reactingLock.has(id)) return;
    reactingLock.add(id);
    const already = likedBy(id, self);
    const patch = (n: NoteView): NoteView => {
      const hit =
        n.event.id === id
          ? { ...n, liked: !already, likes: Math.max(0, n.likes + (already ? -1 : 1)) }
          : n;
      return {
        ...hit,
        original: n.original ? patch(n.original) : n.original,
        quoted: n.quoted ? patch(n.quoted) : n.quoted,
      };
    };
    set((s) => ({
      notes: s.notes.map(patch),
      personNotes: s.personNotes.map(patch),
      threadRoot: s.threadRoot ? patch(s.threadRoot) : null,
      threadReplies: s.threadReplies.map(patch),
    }));
    try {
      await signAndSend({
        kind: 7,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['e', id],
          ['p', author],
        ],
        content: already ? '-' : '+',
      });
      const interactions = get().interactions + 1;
      await setMeta('interactions', interactions);
      set({ interactions });
    } finally {
      reactingLock.delete(id);
    }
  },

  sendDm: async (to, text) => {
    let dest = to.trim();
    if (dest.startsWith('npub')) {
      try {
        const d = nip19.decode(dest);
        if (d.type === 'npub') dest = d.data;
      } catch {
        /* laisser tel quel */
      }
    }
    await useChat.getState().sendText(dest, text);
  },

  setPinPair: async (pin, duress) => {
    await setPins(pin, duress);
    markShortPin(false);
    set({ pinReady: true });
  },

  toggleCompose: (v) => {
    const open = v ?? !get().composeOpen;
    set({ composeOpen: open, quoteTarget: open ? get().quoteTarget : null });
  },
  openQuote: (note) => set({ composeOpen: true, quoteTarget: note }),
  toggleStudio: (v, intent) => {
    const open = v ?? !get().studioOpen;
    set({
      studioOpen: open,
      studioIntent: !open ? null : intent === undefined ? get().studioIntent : intent,
    });
  },
  toggleProfile: (v) => set({ profileOpen: v ?? !get().profileOpen }),
  openPerson: async (pubkey) => {
    if (!pubkey) return;
    const fromState = get().notes.filter((n) => n.event.pubkey === pubkey);
    const byId = new Map(fromState.map((n) => [n.event.id, n]));
    set({ viewingPubkey: pubkey, personNotes: [...byId.values()] });
    try {
      const local = await authorViews(pubkey);
      if (useApp.getState().viewingPubkey !== pubkey) return;
      for (const n of local) byId.set(n.event.id, n);
      set({ personNotes: [...byId.values()].sort((a, b) => b.event.created_at - a.event.created_at) });
      void relayHub.query({ kinds: [0, 1, 6], authors: [pubkey], limit: 80 }).then(async (events) => {
        if (useApp.getState().viewingPubkey !== pubkey) return;
        for (let i = 0; i < events.length; i += 8) {
          await Promise.all(events.slice(i, i + 8).map((ev) => ingestEvent(ev)));
          if (useApp.getState().viewingPubkey !== pubkey) return;
        }
        const next = await authorViews(pubkey);
        if (useApp.getState().viewingPubkey !== pubkey) return;
        for (const n of next) byId.set(n.event.id, n);
        const row = await db.profiles.get(pubkey);
        set((s) => ({
          personNotes: [...byId.values()].sort((a, b) => b.event.created_at - a.event.created_at),
          profiles: row ? { ...s.profiles, [pubkey]: row } : s.profiles,
        }));
      });
    } catch {
      /* le fil local suffit */
    }
  },
  closePerson: () => set({ viewingPubkey: null, personNotes: [] }),
  openThread: async (id, intent = 'read', parent = null) => {
    if (!id) return;
    const fromState =
      get().notes.find((n) => n.event.id === id) ||
      get().personNotes.find((n) => n.event.id === id) ||
      null;
    set({
      threadId: id,
      threadRoot: fromState,
      threadReplies: get().threadId === id ? get().threadReplies : [],
      threadParent: parent ?? (fromState ? { id: fromState.event.id, pubkey: fromState.event.pubkey } : { id, pubkey: '' }),
      threadFocus: intent === 'reply',
    });
    try {
      const local = await loadThread(id);
      set({
        threadRoot: local.root ?? fromState,
        threadReplies: local.replies,
        threadParent:
          parent ??
          (local.root
            ? { id: local.root.event.id, pubkey: local.root.event.pubkey }
            : fromState
              ? { id: fromState.event.id, pubkey: fromState.event.pubkey }
              : { id, pubkey: '' }),
      });
      const extra = await relayHub.query({ kinds: [1], '#e': [id], limit: 100 });
      for (const ev of extra) await ingestEvent(ev);
      if (!local.root) {
        const rootEv = await relayHub.get({ ids: [id] });
        if (rootEv) await ingestEvent(rootEv);
      }
      const next = await loadThread(id);
      set({
        threadRoot: next.root ?? fromState,
        threadReplies: next.replies,
      });
      const authors = [next.root?.event.pubkey, ...next.replies.map((r) => r.event.pubkey)].filter(
        (p): p is string => Boolean(p),
      );
      void hydrateProfiles(authors);
    } catch {
      /* le cache local suffit */
    }
  },
  closeThread: () =>
    set({ threadId: null, threadRoot: null, threadReplies: [], threadParent: null, threadFocus: false }),
  setThreadParent: (parent) => set({ threadParent: parent, threadFocus: Boolean(parent) }),
  replyTo: async (text) => {
    const content = text.trim();
    const root = get().threadRoot;
    const parent = get().threadParent;
    if (!content || !root) return;
    set({ publishing: true });
    try {
      const target =
        parent?.pubkey ? parent : { id: root.event.id, pubkey: root.event.pubkey };
      await signAndSend(
        {
          kind: 1,
          created_at: Math.floor(Date.now() / 1000),
          tags: swarmNoteTags(replyTags({ id: root.event.id, pubkey: root.event.pubkey }, target)),
          content,
        },
        0,
      );
      const interactions = get().interactions + 1;
      await setMeta('interactions', interactions);
      const t = await loadThread(root.event.id);
      set({
        interactions,
        publishing: false,
        threadFocus: false,
        threadParent: { id: root.event.id, pubkey: root.event.pubkey },
        threadRoot: t.root ?? root,
        threadReplies: t.replies,
      });
      await get().reloadFeed();
    } catch (err) {
      set({ publishing: false, error: err instanceof Error ? err.message : 'réponse impossible' });
    }
  },
  openMessages: (pubkey) =>
    set({
      tab: isGroupKey(pubkey) ? 'groups' : 'messages',
      dmPeer: pubkey,
      viewingPubkey: null,
      threadId: null,
      threadRoot: null,
      threadReplies: [],
      threadParent: null,
      threadFocus: false,
    }),
  setDmPeer: (pubkey) => set({ dmPeer: pubkey }),

  updateProfile: async (name, photo) => {
    set({ publishing: true });
    try {
      const pubkey = getLocalPubkey();
      const prev = get().profiles[pubkey];
      const display = name.trim() || handleFromPubkey(pubkey);
      let picture = prev?.picture || identiconDataUrl(pubkey, 128);
      if (photo) picture = await encodeAvatar(photo);
      await signAndSend({
        kind: 0,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: JSON.stringify({
          name: display,
          display_name: display,
          about: prev?.about || 'sur Glimium',
          picture,
        }),
      });
      scheduleKillSwitch();
      await get().reloadFeed();
      set({ profileOpen: false, publishing: false });
    } catch (err) {
      set({
        publishing: false,
        error: err instanceof Error ? err.message : 'profil refusé',
      });
    }
  },

  refreshCache: async () => {
    await enforceCacheCap();
    set({ cacheBytes: await cacheUsage(), power: getPowerBudget(), peers: activePeerCount() });
  },

  addRelay: async (url) => {
    if (!isAllowedRelayUrl(url)) throw new Error(t('relay.insecure'));
    relayHub.addRelay(url.trim());
    const pubkey = get().pubkey;
    if (!pubkey) return;
    const at = Math.floor(Date.now() / 1000);
    await signAndSend({ kind: 10002, created_at: at, tags: relayHub.list().map((r) => ['r', r]), content: '' });
    // Relais de messagerie (NIP-17) : sans ça, les messages privés n'arriveraient pas sur le nouveau relais.
    await signAndSend({ kind: 10050, created_at: at, tags: relayHub.list().slice(0, 10).map((r) => ['relay', r]), content: '' });
  },

  recoverDrops: async () => {
    lastDropSearch = Date.now();
    const report = await fetchDeadDrops((filter) => relayHub.query(filter));
    relayHub.setRelays(await filterRelaysByDoh(report.relays));
    set({ dropReport: { channels: report.channels, signedAt: report.signedAt, at: Date.now() } });
    const pubkey = get().pubkey;
    if (pubkey) goLive(pubkey, get().follows);
  },

  refreshEmergency: async () => {
    const pack = await refreshKillSwitch(get().follows, (ev) => relayHub.publish(ev));
    set({
      emergency: pack
        ? { preparedAt: pack.preparedAt, follows: pack.follows, alertDelayS: pack.alertDelayS }
        : null,
    });
  },

  setDuressAlertDelay: async (delayS) => {
    const pack = await setDuressAlertDelay(delayS);
    if (!pack) return;
    set({
      emergency: { preparedAt: pack.preparedAt, follows: pack.follows, alertDelayS: pack.alertDelayS },
    });
  },

  previewHandoffFollows: async (from) => {
    const sk = peekSecretKey();
    if (!sk || !from) return null;
    const events = await relayHub
      .query({ kinds: [30000], authors: [from], '#d': [FOLLOWS_HANDOFF_D], limit: 1 })
      .catch(() => []);
    const ev = events[0];
    if (!ev) return null;
    return readFollowsHandoff(sk, from, ev);
  },

  applyHandoffFollows: async (handed) => {
    const self = get().pubkey;
    if (!self || !handed.length) return 0;
    const merged = sanitizeFollows([...new Set([...get().follows, ...handed])]);
    setFollowsCache(merged);
    set({ follows: merged });
    await setSealedMeta('follows', merged);
    void pushInboxSession();
    ingestContacts({
      kind: 3,
      pubkey: self,
      created_at: Math.floor(Date.now() / 1000),
      content: '',
      tags: merged.map((p) => ['p', p]),
      id: 'handoff-contacts',
      sig: '',
    } as NostrEvent);
    recomputeWoT();
    await publishPrivateFollows(merged);
    goLive(self, merged);
    return merged.length;
  },

  follow: async (pubkey) => {
    const self = get().pubkey;
    if (!self || !pubkey || pubkey === self) return;
    const follows = sanitizeFollows([...new Set([...get().follows, pubkey])]);
    // Affichage immédiat : le bouton « Suivre » réagit sans attendre le réseau.
    setFollowsCache(follows);
    set({ follows });
    await setSealedMeta('follows', follows);
    void pushInboxSession();
    await publishPrivateFollows(follows);
    goLive(self, follows);
    await get().reloadFeed();
  },

  unmutePerson: async (pubkey) => {
    if (!pubkey) return;
    await unmuteTarget(pubkey);
    await refreshMutes();
    set({ mutes: [...(await mutedSet())] });
    await get().reloadFeed();
  },

  mutePerson: async (pubkey) => {
    if (!pubkey || pubkey === get().pubkey) return;
    await mutePubkey(pubkey);
    await refreshMutes();
    set({ mutes: [...(await mutedSet())] });
    const follows = sanitizeFollows(get().follows.filter((p) => p !== pubkey));
    await setSealedMeta('follows', follows);
    void pushInboxSession();
    get().closePerson();
    setFollowsCache(follows);
    set({ follows });
    await get().reloadFeed();
  },

  unfollow: async (pubkey) => {
    const self = get().pubkey;
    if (!self) return;
    const follows = sanitizeFollows(get().follows.filter((p) => p !== pubkey));
    setFollowsCache(follows);
    set({ follows });
    await setSealedMeta('follows', follows);
    void pushInboxSession();
    await publishPrivateFollows(follows);
    goLive(self, follows);
    await get().reloadFeed();
  },

  repost: async (id, author) => {
    const orig = await db.events.get(id);
    await signAndSend({
      kind: 6,
      created_at: Math.floor(Date.now() / 1000),
      tags: swarmNoteTags([
        ['e', id],
        ['p', author],
      ]),
      content: orig ? serializeRepostedEvent(orig) : '',
    });
    const interactions = get().interactions + 1;
    await setMeta('interactions', interactions);
    set({ interactions });
    requestCountPatch();
    await get().reloadFeed();
  },

  deleteNote: async (id) => {
    const self = get().pubkey;
    if (!self || !id) return;
    const root = get().threadRoot;
    const found =
      get().notes.find((n) => n.event.id === id)?.event ??
      get().personNotes.find((n) => n.event.id === id)?.event ??
      (root && root.event.id === id ? root.event : undefined) ??
      get().threadReplies.find((n) => n.event.id === id)?.event;
    const ev = found ?? (await db.events.get(id));
    if (!ev || ev.pubkey !== self) return;
    if (ev.kind !== 1 && ev.kind !== 6 && ev.kind !== 42) return;
    set({ publishing: true, error: null });
    try {
      await signAndSend({
        kind: 5,
        created_at: Math.floor(Date.now() / 1000),
        tags: swarmNoteTags([
          ['e', id],
          ['k', String(ev.kind)],
        ]),
        content: '',
      });
      const drop = (n: NoteView) => n.event.id !== id;
      const rootGone = get().threadId === id || get().threadRoot?.event.id === id;
      set((s) => ({
        publishing: false,
        notes: s.notes.filter(drop),
        personNotes: s.personNotes.filter(drop),
        threadId: rootGone ? null : s.threadId,
        threadRoot: rootGone ? null : s.threadRoot,
        threadReplies: s.threadReplies.filter(drop),
        threadParent: rootGone ? null : s.threadParent,
        threadFocus: rootGone ? false : s.threadFocus,
      }));
      await get().reloadFeed();
    } catch (err) {
      set({ publishing: false, error: err instanceof Error ? err.message : 'suppression impossible' });
    }
  },

  setWeights: async (w) => {
    const next = setRankWeights(w);
    await setMeta('rank.weights', next);
    set({ weights: next });
    await get().reloadFeed();
  },

  enableWebAuthn: async () => {
    try {
      await registerWebAuthn();
      set({ webauthnReady: true, webauthnOk: true, error: null });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'biométrie refusée' });
    }
  },

  unlockBiometric: async () => {
    try {
      const pubkey = await unlockWithWebAuthn();
      await paintAndLive(pubkey, { webauthnReady: true, webauthnOk: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'biométrie refusée';
      if (msg === 'annulé') return;
      set({ error: msg });
    }
  },

  unlockKlenium: async () => {
    set({ error: null });
    try {
      const pubkey = await unlockWithKleniumKey();
      await paintAndLive(pubkey, { kleniumReady: true });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'clé Klenium refusée' });
    }
  },

  refreshKlenium: async () => {
    set({ kleniumReady: await hasKleniumKeys() });
  },

  importOfflineBundle: async (raw) => {
    const parsed = parseOfflinePacket(raw);
    for (const r of parsed.relays) {
      relayHub.addRelay(r);
    }
    for (const ev of parsed.events) {
      await ingestEvent(ev);
    }
    if (parsed.npub && parsed.npub.startsWith('npub')) {
      try {
        const d = nip19.decode(parsed.npub);
        if (d.type === 'npub') await rememberSwarmPeer(d.data);
      } catch {
        /* npub ignoré */
      }
    }
    await get().reloadFeed();
    return { events: parsed.events.length, relays: parsed.relays.length };
  },

  restoreAccount: async (mnemonic, backupMnemonic, pin, duress) => {
    try {
      const pubkey = await restoreFromMnemonic(mnemonic);
      // Sans les mots de secours, un nouveau compte de secours sera créé (délai de 72 h avant usage).
      if (backupMnemonic?.trim()) await ensureBackupKey(backupMnemonic);
      await setPins(pin, duress);
      await setMeta('onboarded', true);
      await paintAndLive(pubkey, { pinReady: true });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'phrase invalide' });
      throw err;
    }
  },

  lockIfProtected: () => {
    const st = get();
    if (st.phase !== 'app') return;
    if (!st.pinReady && !st.webauthnReady && !st.kleniumReady) return;
    if (isNativePickOpen()) return;
    stopLiveConnections();
    lockVault();
    void lockBackgroundInboxSession();
    useChat.getState().reset();
    useGroups.getState().reset();
    set({
      phase: 'lock',
      error: null,
      notes: [],
      profiles: {},
      follows: [],
      mutes: [],
      inbox: [],
      threads: {},
      personNotes: [],
      viewingPubkey: null,
      threadId: null,
      threadRoot: null,
      threadReplies: [],
      threadParent: null,
      hits: [],
      dmPeer: null,
      mnemonicOnce: null,
      backupMnemonicOnce: null,
    });
  },
}));

export async function revealMnemonic(): Promise<{ main: string; backup: string }> {
  return { main: await exportMnemonic(), backup: await exportBackupMnemonic() };
}
