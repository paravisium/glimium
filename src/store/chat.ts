/**
 * Messagerie Glimium : état des conversations et actions.
 * Le format sur le réseau est dans core/chat (testé hors ligne) ; ici on gère
 * l'affichage, le stockage local (Dexie) et l'envoi via les relais.
 */
import { create } from 'zustand';
import { getPublicKey } from 'nostr-tools/pure';
import type { Event as NostrEvent } from 'nostr-tools';
import { getSecretKey } from '@/core/crypto/vault';
import { safeMime } from '@/lib/safe-mime';
import { db } from '@/core/storage/dexie-db';
import { dmRelaysFor, enqueueOutbox } from '@/core/network/gossip-outbox';
import { relayHub } from '@/core/network/relay-pool';
import { buildGroupControlRumor, buildGroupRumor, buildRumor, wrapForGroupAndSelf, wrapForPeerAndSelf, type ChatEvent, type ChatPayload } from '@/core/chat/engine';
import {
  DEFAULT_PRIVACY,
  effectivePrivacy,
  FX_FALLBACK,
  GROUP_PREFIX,
  type ConversationPrivacy,
  type Fx,
  type GroupControl,
  type PrivacyPref,
  type Ttl,
} from '@/core/chat/protocol';
export { effectivePrivacy, type ConversationPrivacy };
import { keyOfGid, othersOf, useGroups } from '@/store/groups';
import { playFx } from '@/core/chat/fx';
import { FAST_MAX, fetchRemoteFile, parseFileRumor, sealMedia, uploadAnywhere, type RemoteFile } from '@/core/chat/blossom';
import { getMediaMode, mediaServers, trustedMediaHost } from '@/lib/media-prefs';
import { isFollowed } from '@/lib/follows-cache';
import { play, vibrate } from '@/lib/sfx';
import { toast } from '@/ui/toast';
import { t } from '@/lib/i18n';
import { isLiveNotice } from '@/lib/notify';

/** Textes de groupe arrivés avant le `add-member` (course relais) — rejoués dès que le groupe existe. */
const orphanGroupMsgs = new Map<string, ChatEvent[]>();

function queueOrphanGroup(ev: ChatEvent): void {
  if (ev.rumor.created_at < now() - 180) return;
  const key = ev.peer;
  const list = orphanGroupMsgs.get(key) ?? [];
  if (list.some((x) => x.rumor.id === ev.rumor.id) || list.length >= 30) return;
  list.push(ev);
  orphanGroupMsgs.set(key, list);
}

export function flushOrphanGroup(key: string): void {
  const list = orphanGroupMsgs.get(key);
  if (!list?.length) return;
  orphanGroupMsgs.delete(key);
  for (const ev of list) useChat.getState().absorb(ev);
}

export interface ChatMedia {
  mime: string;
  name: string;
  url?: string;
  blob?: Blob;
  progress?: string;
  /** Clé stable pour le cache d’analyse NSFW (id message / fid). */
  cacheKey?: string;
  /** Réception en cours : avancement 0..1 et début d’image déjà décodable (URL blob:). */
  frac?: number;
  partial?: string;
  /** Fichier déposé sur un serveur média (kind 15) : de quoi le (re)télécharger. */
  remote?: RemoteFile;
  /** Expéditeur inconnu et serveur inconnu : on attend un tap avant de télécharger. */
  needsTap?: boolean;
  error?: string;
}

export interface ChatMsg {
  id: string;
  peer: string;
  from: string;
  mine: boolean;
  created_at: number;
  type: 'text' | 'effect' | 'media' | 'call';
  text: string;
  fx?: Fx;
  ttl: number;
  /** Sujet façon forum (groupes uniquement) — voir core/chat/protocol.ts TOPIC_TAG. */
  topic?: string;
  status?: 'sending' | 'sent' | 'seen' | 'failed';
  reacts: Record<string, string>;
  viewed?: boolean;
  /** Horodatage (ms) de la première lecture locale ou du « vu » reçu — secours si expiresAt manque en base. */
  readAt?: number;
  /** Photo / vidéo reçue réellement affichée à l’écran (le compte à rebours part de là). */
  displayed?: boolean;
  expiresAt?: number;
  media?: ChatMedia;
}

interface InlineJob {
  from: string;
  peer: string;
  at: number;
  n: number;
  parts: string[];
  mime: string;
  name: string;
  ttl: number;
}

interface ChatState {
  threads: Record<string, ChatMsg[]>;
  typing: Record<string, number>;
  /** Ouvrir l'enregistreur vocal dans cette conversation (après un appel impossible). */
  voiceFor: string | null;
  sendVoice: (peer: string, blob: Blob, ms: number) => Promise<void>;
  glimium: Record<string, true>;
  vanish: Record<string, Ttl>;
  /** Préférences de confidentialité (captures d'écran & téléchargement éphémère) par conversation. */
  privacy: Record<string, ConversationPrivacy>;
  /** Contacts bloqués : plus rien d'eux n'arrive (messages, wizz, « écrit… »). */
  blocked: Record<string, number>;
  /** Conversations effacées : on ignore tout ce qui est plus ancien que cette date. */
  cleared: Record<string, number>;
  active: string | null;
  hydrate: () => Promise<void>;
  reset: () => void;
  absorb: (ev: ChatEvent) => void;
  setActive: (peer: string | null) => void;
  markViewed: (peer: string) => void;
  mediaDisplayed: (peer: string, id: string) => void;
  /** `ttl` force une durée d'éphémère pour ce message (mode discret : 60 s après lecture). */
  sendText: (peer: string, text: string, opts?: { ttl?: Ttl; topic?: string }) => Promise<void>;
  sendEffect: (peer: string, fx: Fx) => Promise<void>;
  sendImage: (peer: string, file: File) => Promise<void>;
  sendFile: (peer: string, file: File) => Promise<void>;
  downloadMedia: (peer: string, id: string) => Promise<void>;
  react: (peer: string, id: string, emoji: string) => Promise<void>;
  remove: (peer: string, id: string) => Promise<void>;
  typingPulse: (peer: string) => void;
  setVanish: (peer: string, ttl: Ttl) => void;
  setPrivacyPref: (peer: string, patch: Partial<PrivacyPref>) => Promise<void>;
  hideMessage: (peer: string, id: string) => void;
  clearConversation: (peer: string) => Promise<void>;
  /** Retire les lignes d'effets (wizz…) et d'appels, garde les vrais messages. */
  tidyConversation: (peer: string) => Promise<number>;
  block: (peer: string) => Promise<void>;
  unblock: (peer: string) => void;
  /**
   * Crée le groupe en local puis annonce le premier `add-member` à chaque membre
   * (sinon les autres appareils n’ont aucune entrée et ne voient jamais le groupe).
   */
  createGroup: (name: string, members: string[], picture?: string) => Promise<string>;
  setGroupPicture: (key: string, picture: string) => Promise<void>;
  /** Ajoute un membre (admin uniquement) — §5.2 : nouveau chapitre chiffré, même fil affiché. */
  addMember: (key: string, pubkey: string) => Promise<void>;
  /** Retire un membre (admin uniquement) : il ne recevra plus rien à partir de maintenant. */
  removeMember: (key: string, pubkey: string) => Promise<void>;
  /** Republie le roster complet (répare les appareils où un admin a disparu de la liste). */
  announceRoster: (key: string) => Promise<void>;
  setAdmin: (key: string, pubkey: string, admin: boolean) => Promise<void>;
  createTopic: (key: string, topic: string) => Promise<void>;
  /** Rejoindre un groupe via un code d'invitation (core/chat/invite.ts). */
  joinViaInvite: (payload: { c: string; gid: string; n: string; s: string }) => Promise<void>;
}

const CHUNK = 16000;
const MAX_PARTS = 480;
const MAX_IMAGE = 1_200_000;
const seenIds = new Set<string>();
/** Messages supprimés « pour moi » : ils ne reviennent pas à la prochaine synchro. */
const hiddenIds = new Set<string>();
const jobs = new Map<string, InlineJob>();
/** Aperçus partiels (début de l’image reçu) à libérer. */
const partials = new Map<string, { url: string; k: number }>();
/** Photos complétées pendant cette session : l’interface joue l’apparition une seule fois. */
export const freshMedia = new Set<string>();
/** Temps laissé à l’animation d’apparition avant de lancer le compte à rebours éphémère. */
const REVEAL_MS = 1400;
type VanishAnimator = (peer: string, ids: string[]) => Promise<void>;
let vanishAnimator: VanishAnimator | null = null;
const dying = new Set<string>();
/** L’écran de conversation fournit l’animation de disparition (désintégration). */
export function setVanishAnimator(fn: VanishAnimator | null): void {
  vanishAnimator = fn;
}

function releasePartial(fid: string): void {
  const p = partials.get(fid);
  if (p) URL.revokeObjectURL(p.url);
  partials.delete(fid);
}

/** Message reçu dont le média n’est pas encore complet : on ne le compte pas comme « vu ». */
function stillLoading(m: ChatMsg): boolean {
  if (m.mine || m.type !== 'media') return false;
  if (!m.media?.url || m.media.progress) return true;
  const visual = /^(image|video)\//.test(m.media.mime);
  return visual && !m.displayed;
}
let lastFx = 0;
let lastTyping = 0;
const now = () => Math.floor(Date.now() / 1000);

function me(): string {
  return getPublicKey(getSecretKey());
}

function isVisible(peer: string): boolean {
  return useChat.getState().active === peer && typeof document !== 'undefined' && !document.hidden;
}

/** Échéance réelle d'un message éphémère (ttl = secondes après lecture, cf. GLIMIUM-PROTOCOLE §3). */
function expireDeadline(m: Pick<ChatMsg, 'ttl' | 'readAt' | 'expiresAt'>): number | undefined {
  if (m.expiresAt) return m.expiresAt;
  if (m.ttl > 0 && m.readAt) return m.readAt + m.ttl * 1000;
  return undefined;
}

function isExpired(m: ChatMsg, t0 = Date.now()): boolean {
  const at = expireDeadline(m);
  return at !== undefined && at <= t0;
}

function armVanish(m: ChatMsg, at = Date.now()): Partial<ChatMsg> {
  if (!m.ttl) return { readAt: m.readAt ?? at };
  return { readAt: m.readAt ?? at, expiresAt: m.expiresAt ?? at + m.ttl * 1000 };
}

function purgeExpiredThreads(): void {
  const t0 = Date.now();
  for (const [peer, list] of Object.entries(useChat.getState().threads)) {
    const gone = list.filter((m) => isExpired(m, t0) && !dying.has(m.id)).map((m) => m.id);
    if (!gone.length) continue;
    const animate = vanishAnimator;
    if (!animate || !isVisible(peer)) {
      drop(peer, gone);
      continue;
    }
    // Conversation à l’écran : on joue la désintégration, puis on efface pour de bon.
    for (const id of gone) dying.add(id);
    const done = () => {
      for (const id of gone) dying.delete(id);
      drop(peer, gone);
    };
    const guard = new Promise<void>((r) => setTimeout(r, 4000));
    void Promise.race([animate(peer, gone).catch(() => {}), guard]).then(done);
  }
}

/** Oublie définitivement des messages (éphémères expirés, suppression…) — empêche la resynchro de les recréer. */
function forgetMessageIds(ids: string[]): void {
  if (!ids.length) return;
  for (const id of ids) hiddenIds.add(id);
  void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.hidden', [...hiddenIds].slice(-5000)));
}

function inlineFid(r: { tags: string[][] }): string {
  const fid = r.tags.find((t) => t[0] === 'fid')?.[1] ?? '';
  return /^[0-9a-f]{64}$/.test(fid) ? fid : '';
}

function persist(m: ChatMsg): void {
  const { media, ...rest } = m;
  const row = {
    ...rest,
    to: m.mine ? m.peer : '',
    mine: m.mine ? 1 : 0,
    media: media
      ? {
          mime: media.mime, name: media.name, blob: media.blob, progress: media.progress,
          cacheKey: media.cacheKey ?? `dm:${m.id}`, remote: media.remote, needsTap: media.needsTap,
        }
      : undefined,
  };
  void import('@/core/crypto/data-seal')
    .then(async ({ sealMessageRow, hasDataKey }) => {
      const out = hasDataKey() ? await sealMessageRow(row as never) : row;
      await db.direct_messages.put(out as never);
    })
    .catch(() => {});
}

function upsert(peer: string, msg: ChatMsg, patch?: (m: ChatMsg) => ChatMsg): void {
  useChat.setState((s) => {
    const list = s.threads[peer] ?? [];
    const i = list.findIndex((m) => m.id === msg.id);
    const next = i >= 0
      ? list.map((m, j) => {
          if (j !== i) return m;
          if (patch) return patch(m);
          // Ne pas écraser viewed/readAt avec undefined (rattrapage live).
          return {
            ...m,
            ...msg,
            viewed: msg.viewed ?? m.viewed,
            readAt: msg.readAt ?? m.readAt,
            expiresAt: msg.expiresAt ?? m.expiresAt,
            displayed: msg.displayed ?? m.displayed,
            status: msg.status ?? m.status,
            reacts: Object.keys(msg.reacts ?? {}).length ? msg.reacts : m.reacts,
          };
        })
      : [...list, msg];
    next.sort((a, b) => a.created_at - b.created_at);
    return { threads: { ...s.threads, [peer]: next } };
  });
  const saved = useChat.getState().threads[peer]?.find((m) => m.id === msg.id);
  if (saved) persist(saved);
}

function update(peer: string, id: string, fn: (m: ChatMsg) => ChatMsg): void {
  const cur = useChat.getState().threads[peer]?.find((m) => m.id === id);
  if (cur) upsert(peer, cur, fn);
}

function drop(peer: string, ids: string[]): void {
  if (!ids.length) return;
  forgetMessageIds(ids);
  const gone = new Set(ids);
  useChat.setState((s) => {
    const list = s.threads[peer] ?? [];
    for (const m of list) if (gone.has(m.id) && m.media?.url) URL.revokeObjectURL(m.media.url);
    return { threads: { ...s.threads, [peer]: list.filter((m) => !gone.has(m.id)) } };
  });
  void db.direct_messages.bulkDelete(ids).catch(() => {});
}

/**
 * Construit la rumeur et ses enveloppes pour une clé de fil : conversation à deux (une
 * clé publique) ou groupe (§5.1 : un ensemble de membres) — même magasin `threads`, même
 * tout le reste. Le nom du groupe part en tag `subject` sur chaque vrai message texte :
 * le dernier vu gagne (chez moi comme chez les autres), donc pas de message à part à maintenir.
 */
function buildAndWrap(
  sk: Uint8Array,
  peer: string,
  payload: ChatPayload,
  glim: boolean,
): { rumor: ReturnType<typeof buildRumor>; wraps: NostrEvent[]; recipients: string[] } {
  if (peer.startsWith(GROUP_PREFIX)) {
    const group = useGroups.getState().groups[peer];
    // othersOf = members ∪ admins ∪ creator (sans moi) — évite d’oublier le PC créateur.
    const members = group ? othersOf(group) : [];
    const gid = group?.gid;
    const subject = payload.type === 'text' ? group?.name : undefined;
    const topic = payload.type === 'text' ? payload.topic : undefined;
    const rumor = buildGroupRumor(sk, members, payload, true, { gid, subject, topic });
    return { rumor, wraps: wrapForGroupAndSelf(rumor, sk, members), recipients: members };
  }
  const rumor = buildRumor(sk, peer, payload, glim);
  return { rumor, wraps: wrapForPeerAndSelf(rumor, sk, peer), recipients: [peer] };
}

/**
 * Envoie un message de contrôle de groupe (§5.2) aux destinataires donnés (le nouveau chapitre
 * pour un add/remove-member) et met à jour mon propre magasin tout de suite (sans attendre
 * l'aller-retour réseau de ma propre copie, pour que l'écran réagisse sans délai).
 */
async function sendGroupControl(recipients: string[], control: GroupControl): Promise<void> {
  const sk = getSecretKey();
  const rumor = buildGroupControlRumor(sk, recipients, control);
  const wraps = wrapForGroupAndSelf(rumor, sk, recipients);
  useGroups.getState().applyControl(me(), control, rumor.created_at, true);
  for (const ev of wraps) await enqueueOutbox(ev);
  const relaySet = new Set<string>();
  for (const r of [...recipients, me()]) for (const u of await dmRelaysFor(r)) relaySet.add(u);
  const targets = [...relaySet];
  try {
    const results = await Promise.all(wraps.map((ev) => relayHub.publish(ev, targets)));
    for (let i = 0; i < wraps.length; i++) if ((results[i] ?? 0) > 0) await db.outbox_queue.delete(wraps[i].id);
  } catch {
    /* la file d'envoi réessaiera */
  }
}

/** Demande d'adhésion (code d'invitation) : simple message privé chiffré classique vers l'admin. */
async function sendJoinRequest(adminPubkey: string, gid: string, secret: string): Promise<void> {
  const sk = getSecretKey();
  const control: GroupControl = { action: 'join-request', gid, secret };
  const rumor = buildGroupControlRumor(sk, [adminPubkey], control);
  const wraps = wrapForGroupAndSelf(rumor, sk, [adminPubkey]);
  for (const ev of wraps) await enqueueOutbox(ev);
  const relaySet = new Set<string>();
  for (const r of [adminPubkey, me()]) for (const u of await dmRelaysFor(r)) relaySet.add(u);
  const targets = [...relaySet];
  try {
    const results = await Promise.all(wraps.map((ev) => relayHub.publish(ev, targets)));
    for (let i = 0; i < wraps.length; i++) if ((results[i] ?? 0) > 0) await db.outbox_queue.delete(wraps[i].id);
  } catch {
    /* la file d'envoi réessaiera */
  }
}

/** Liste « membres après action », moi compris — obligatoire dans le payload de contrôle (§5.2). */
function membersIncludingSelf(others: string[]): string[] {
  const self = me().toLowerCase();
  const re = /^[0-9a-f]{64}$/i;
  return [...new Set([self, ...others.map((m) => String(m).toLowerCase())])].filter((m) => re.test(m));
}

/** Reçu une demande d'adhésion : si elle correspond à une invitation active et que j'en suis admin, j'accepte. */
async function handleJoinRequest(joiner: string, control: GroupControl): Promise<void> {
  if (!control.secret) return;
  const { inviteStorageKey, openInviteRow } = await import('@/core/crypto/data-seal');
  const hashedKey = await inviteStorageKey(control.secret);
  let storedKey = hashedKey;
  let raw = await db.invites.get(hashedKey).catch(() => undefined);
  if (!raw) {
    storedKey = control.secret;
    raw = await db.invites.get(control.secret).catch(() => undefined);
  }
  if (!raw || raw.revoked || raw.gid !== control.gid) return;
  const invite = await openInviteRow(raw);
  if (invite.secret !== control.secret) return;
  const key = keyOfGid(control.gid);
  const group = useGroups.getState().groups[key];
  if (!group || !useGroups.getState().isAdmin(key)) return;
  if (useGroups.getState().isMember(key, joiner)) return;
  const others = [...new Set([...othersOf(group), joiner.toLowerCase()])];
  await sendGroupControl(others, {
    action: 'add-member',
    gid: control.gid,
    members: membersIncludingSelf(others),
    name: group.name,
  });
  // Invitation à usage unique : évite qu'une vieille join-request ré-ajoute quelqu'un après un retrait.
  await db.invites.update(storedKey, { revoked: 1 }).catch(() => {});
}

/** Publie les enveloppes. Renvoie le nombre d'accusés (0 = rien n'est parti tout de suite). */
async function ship(peer: string, payload: ChatPayload): Promise<{ id: string; acks: number }> {
  const sk = getSecretKey();
  const isGroup = peer.startsWith(GROUP_PREFIX);
  const glim = isGroup || !!useChat.getState().glimium[peer];
  const { rumor, wraps, recipients } = buildAndWrap(sk, peer, payload, glim);
  const durable = payload.type !== 'typing';
  if (durable) for (const ev of wraps) await enqueueOutbox(ev);
  const relaySet = new Set<string>();
  for (const r of [...recipients, me()]) for (const u of await dmRelaysFor(r)) relaySet.add(u);
  const targets = [...relaySet];
  let acks = 0;
  try {
    const results = await Promise.all(wraps.map((ev: NostrEvent) => relayHub.publish(ev, targets)));
    acks = results[0] ?? 0;
    if (durable) {
      for (let i = 0; i < wraps.length; i++) if ((results[i] ?? 0) > 0) await db.outbox_queue.delete(wraps[i].id);
    }
  } catch {
    /* la file d'envoi réessaiera */
  }
  return { id: rumor.id, acks };
}

/** Signal d'appel (§6) : enveloppé comme un message, jamais mis en file d'attente durable. */
export async function sendCallSignal(peer: string, payload: ChatPayload): Promise<number> {
  const sk = getSecretKey();
  const rumor = buildRumor(sk, peer, payload, true);
  const wraps = wrapForPeerAndSelf(rumor, sk, peer);
  const targets = [...new Set([...(await dmRelaysFor(peer)), ...(await dmRelaysFor(me()))])];
  try {
    const results = await Promise.all(wraps.map((ev: NostrEvent) => relayHub.publish(ev, targets)));
    return results[0] ?? 0;
  } catch {
    return 0;
  }
}

/** Ligne d'historique d'appel dans la conversation (locale, jamais envoyée). */
export function addCallLine(peer: string, text: string, mine: boolean, at = now()): void {
  const id = rid();
  upsert(peer, { id, peer, from: mine ? me() : peer, mine, created_at: at, type: 'call', text, ttl: 0, reacts: {}, viewed: true });
}

/** Redimensionne / recompresse une photo. Mode rapide : plus grande et plus nette. */
async function compressImage(file: File, fast = false): Promise<{ blob: Blob; dim?: string }> {
  const bmp = await createImageBitmap(file);
  const max = fast ? 2560 : 1600;
  const cap = fast ? 4_000_000 : MAX_IMAGE;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  let q = fast ? 0.9 : 0.86;
  for (let i = 0; i < 8; i++) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= cap) return { blob, dim: `${c.width}x${c.height}` };
    q -= 0.1;
  }
  throw new Error('Image trop lourde, même compressée.');
}

async function blobToB64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: safeMime(sniffImageMime(u, mime)) });
}

/** Corrige image/jpeg perdu en application/octet-stream (vieux clients). */
function sniffImageMime(bytes: Uint8Array, declared: string): string {
  const base = declared.split(';')[0].trim().toLowerCase();
  if (base.startsWith('image/') && base !== 'image/octet-stream') return base;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return base || 'application/octet-stream';
}

/**
 * Début d’image déjà reçu (parties contiguës depuis 0) → blob affichable :
 * un JPEG tronqué se décode jusqu’à la ligne reçue. Seulement pour les images.
 */
function partialPreview(fid: string, job: InlineJob): string | undefined {
  let k = 0;
  while (k < job.parts.length && job.parts[k]) k++;
  if (!k) return undefined;
  const prev = partials.get(fid);
  if (prev && prev.k === k) return prev.url;
  try {
    const head = job.parts.slice(0, k).join('');
    const blob = b64ToBlob(head, job.mime || 'application/octet-stream');
    if (!blob.type.startsWith('image/')) return undefined;
    const url = URL.createObjectURL(blob);
    if (prev) URL.revokeObjectURL(prev.url);
    partials.set(fid, { url, k });
    return url;
  } catch {
    return undefined;
  }
}

function takeInline(ev: ChatEvent): void {
  const r = ev.rumor;
  const fid = inlineFid(r);
  if (!fid || hiddenIds.has(fid)) return;
  // Copie réseau de notre propre envoi : ne pas reconstruire si déjà affiché (évite le retour après expiration).
  if (ev.mine) {
    const cur = useChat.getState().threads[ev.peer]?.find((m) => m.id === fid);
    if (cur?.media?.url && !cur.media.progress) return;
  }
  const job: InlineJob = jobs.get(fid) ?? { from: r.pubkey, peer: ev.peer, at: r.created_at, n: 0, parts: [], mime: '', name: '', ttl: 0 };
  if (ev.cls.type === 'inline-file') {
    let meta: { mime?: string; name?: string; parts?: number };
    try {
      meta = JSON.parse(r.content);
    } catch {
      return;
    }
    const n = Number(meta.parts);
    if (!n || n > MAX_PARTS) return;
    job.n = n;
    job.mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(meta.mime ?? '') ? meta.mime! : 'application/octet-stream';
    job.name = String(meta.name ?? '').slice(0, 80);
    job.ttl = ev.cls.ttl;
    job.at = r.created_at;
    if (job.parts.length !== n) job.parts = Array(n).fill('') as string[];
  } else {
    const i = Number(r.tags.find((x) => x[0] === 'i')?.[1]);
    const n = Number(r.tags.find((x) => x[0] === 'n')?.[1]);
    if (!Number.isInteger(i) || i < 0 || !n || i >= n || n > MAX_PARTS) return;
    if (job.parts.length !== n) job.parts = Array(n).fill('') as string[];
    job.n = n;
    job.parts[i] = r.content;
  }
  jobs.set(fid, job);
  const got = job.parts.filter(Boolean).length;
  const base: ChatMsg = {
    id: fid, peer: ev.peer, from: job.from, mine: ev.mine, created_at: job.at, type: 'media', text: '',
    ttl: job.ttl, reacts: {}, media: { mime: job.mime || 'application/octet-stream', name: job.name, progress: `${got}/${job.n || '?'}` },
  };
  if (!job.n || got < job.n || !job.mime) {
    const frac = job.n ? got / job.n : 0;
    const partial = partialPreview(fid, job);
    upsert(ev.peer, base, (m) => ({
      ...m,
      media: { ...(m.media ?? base.media!), progress: base.media!.progress, frac, partial: partial ?? m.media?.partial },
    }));
    return;
  }
  try {
    const blob = b64ToBlob(job.parts.join(''), job.mime);
    const mime = blob.type || job.mime;
    jobs.delete(fid);
    const url = URL.createObjectURL(blob);
    releasePartial(fid);
    if (!ev.mine) freshMedia.add(fid);
    upsert(ev.peer, { ...base, media: { mime, name: job.name, blob, url, cacheKey: `dm:${fid}` } }, (m) => {
      if (m.media?.url && m.media.url !== url) URL.revokeObjectURL(m.media.url);
      return {
        ...m,
        ttl: job.ttl,
        media: { mime, name: job.name, blob, url, cacheKey: `dm:${fid}` },
      };
    });
    if (!ev.mine) {
      incoming(ev.peer);
      if (isVisible(ev.peer)) useChat.getState().markViewed(ev.peer);
    }
  } catch {
    jobs.delete(fid);
  }
}

function incoming(peer: string): void {
  if (isVisible(peer)) {
    useChat.getState().markViewed(peer);
    return;
  }
  play('ping');
  vibrate(12);
}


const rid = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Remplace l’id provisoire d’une bulle par l’id définitif (celui de la rumeur envoyée). */
function rekey(peer: string, oldId: string, newId: string, patch: (m: ChatMsg) => ChatMsg): void {
  useChat.setState((s) => ({
    threads: { ...s.threads, [peer]: (s.threads[peer] ?? []).map((m) => (m.id === oldId ? patch({ ...m, id: newId }) : m)) },
  }));
  void db.direct_messages.delete(oldId).catch(() => {});
  const saved = useChat.getState().threads[peer]?.find((m) => m.id === newId);
  if (saved) persist(saved);
}

/** Publie une rumeur déjà construite (peer + copie pour mes autres appareils). */
async function shipRumor(peer: string, rumor: ReturnType<typeof buildRumor>, sk: Uint8Array): Promise<number> {
  const wraps = wrapForPeerAndSelf(rumor, sk, peer);
  for (const ev of wraps) await enqueueOutbox(ev);
  const targets = [...new Set([...(await dmRelaysFor(peer)), ...(await dmRelaysFor(rumor.pubkey))])];
  try {
    const results = await Promise.all(wraps.map((ev) => relayHub.publish(ev, targets)));
    for (let i = 0; i < wraps.length; i++) if ((results[i] ?? 0) > 0) await db.outbox_queue.delete(wraps[i].id);
    return results[0] ?? 0;
  } catch {
    return 0;
  }
}

/** Mode rapide : chiffre, dépose sur un serveur média, envoie l’adresse + la clé (kind 15). */
async function sendFast(peer: string, id: string, blob: Blob, mime: string, name: string, ttl: Ttl, dim?: string): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sealed = await sealMedia(bytes);
  const url = await uploadAnywhere(mediaServers(), sealed, (p) => {
    update(peer, id, (m) => ({ ...m, media: m.media ? { ...m.media, progress: `${Math.round(p * 100)}/100`, frac: p } : m.media }));
  });
  const file: RemoteFile = { url, mime, algo: 'aes-gcm', key: sealed.key, nonce: sealed.nonce, x: sealed.x, ox: sealed.ox, size: bytes.length, name, dim };
  // Le fichier est déposé : à partir d’ici, plus de repli vers les relais (il ne partirait pas deux fois).
  let acks = 0;
  let finalId = id;
  try {
    const sk = getSecretKey();
    const rumor = buildRumor(sk, peer, { type: 'file', file, ttl }, !!useChat.getState().glimium[peer]);
    seenIds.add(rumor.id);
    rekey(peer, id, rumor.id, (m) => ({ ...m, created_at: rumor.created_at, media: m.media ? { ...m.media, remote: file, progress: '100/100', frac: 1 } : m.media }));
    finalId = rumor.id;
    acks = await shipRumor(peer, rumor, sk);
  } catch {
    acks = 0;
  }
  const rumor = { id: finalId };
  update(peer, rumor.id, (m) => ({
    ...m, status: m.status === 'seen' ? 'seen' : acks > 0 ? 'sent' : 'failed',
    media: m.media ? { ...m.media, progress: undefined, frac: undefined } : m.media,
  }));
}

/** Mode confidentiel : morceaux chiffrés par les relais, quatre à la fois. */
async function sendInline(peer: string, fid: string, blob: Blob, mime: string, name: string, ttl: Ttl): Promise<void> {
  const b64 = await blobToB64(blob);
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK) chunks.push(b64.slice(i, i + CHUNK));
  if (chunks.length > MAX_PARTS) throw new Error(t('media.tooBigPrivate'));
  update(peer, fid, (m) => ({ ...m, media: m.media ? { ...m.media, progress: `0/${chunks.length}` } : m.media }));
  let ok = true;
  const meta = await ship(peer, { type: 'inline-file', fid, meta: { mime, name, bytes: blob.size, parts: chunks.length }, ttl });
  ok &&= meta.acks > 0;
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const i = next++;
      const r = await ship(peer, { type: 'inline-part', fid, i, n: chunks.length, data: chunks[i], ttl });
      ok &&= r.acks > 0;
      done++;
      update(peer, fid, (m) => ({ ...m, media: m.media ? { ...m.media, progress: `${done}/${chunks.length}` } : m.media }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker));
  update(peer, fid, (m) => ({ ...m, status: ok ? 'sent' : 'failed', media: m.media ? { ...m.media, progress: undefined, frac: undefined } : m.media }));
}

async function knownPeer(peer: string): Promise<boolean> {
  if (useChat.getState().threads[peer]?.some((m) => m.mine)) return true;
  const follows = await (await import('@/core/crypto/data-seal')).getSealedMeta<string[]>('follows', []);
  return follows.includes(peer);
}

/** Reçoit un kind 15 : bulle tout de suite, téléchargement si l’expéditeur ou le serveur est connu. */
async function takeRemote(ev: ChatEvent, f: RemoteFile): Promise<void> {
  const r = ev.rumor;
  const auto = ev.mine || trustedMediaHost(f.url) || (await knownPeer(ev.peer));
  upsert(ev.peer, {
    id: r.id, peer: ev.peer, from: r.pubkey, mine: ev.mine, created_at: r.created_at, type: 'media', text: '',
    ttl: ev.cls.ttl, reacts: {}, status: ev.mine ? 'sent' : undefined,
    media: { mime: f.mime, name: f.name, remote: f, cacheKey: `dm:${r.id}`, needsTap: !auto, progress: auto ? '0/100' : undefined, frac: 0 },
  });
  if (!ev.mine) incoming(ev.peer);
  if (auto) await useChat.getState().downloadMedia(ev.peer, r.id);
}

export const useChat = create<ChatState>((set, get) => ({
  threads: {},
  typing: {},
  voiceFor: null,

  sendVoice: async (peer, blob, ms) => {
    // Message vocal = un fichier audio comme une photo (même chiffrement, même chemin).
    const mime = (blob.type || 'audio/webm').split(';')[0];
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    const file = new File([blob], `vocal-${Math.max(1, Math.round(ms / 1000))}s.${ext}`, { type: mime });
    await get().sendImage(peer, file);
  },
  glimium: {},
  vanish: {},
  privacy: {},
  blocked: {},
  cleared: {},
  active: null,

  hydrate: async () => {
    const { getSealedMeta, openMessageRow } = await import('@/core/crypto/data-seal');
    const { getMeta, setMeta } = await import('@/core/storage/dexie-db');
    const [rows, glimium, vanish, privacy, blocked, cleared, hidden, viewedMigrated] = await Promise.all([
      db.direct_messages.orderBy('created_at').toArray().catch(() => []),
      getSealedMeta<Record<string, true>>('chat.glimium', {}),
      getSealedMeta<Record<string, Ttl>>('chat.vanish', {}),
      getSealedMeta<Record<string, ConversationPrivacy>>('chat.privacy', {}),
      getSealedMeta<Record<string, number>>('chat.blocked', {}),
      getSealedMeta<Record<string, number>>('chat.cleared', {}),
      getSealedMeta<string[]>('chat.hidden', []),
      getMeta<number>('chat.viewed.v1', 0),
    ]);
    for (const id of hidden) hiddenIds.add(id);
    // Ancien sealMessageRow jetait `viewed` → pastilles fantômes à chaque relance.
    // Une fois : ce qui est déjà en base = lu ; ensuite viewed est conservé au seal.
    const migrateViewed = !viewedMigrated;
    const threads: Record<string, ChatMsg[]> = {};
    const toReseal: ChatMsg[] = [];
    for (const raw0 of rows) {
      const opened = await openMessageRow(raw0 as { id: string; peer: string; from: string; created_at: number; mine: number; sealed?: number; blob?: ArrayBuffer; iv?: ArrayBuffer; text?: string; to?: string });
      const raw = opened as unknown as ChatMsg & { text?: string; mine: number | boolean };
      const mine = !!raw.mine;
      const viewed = migrateViewed && !mine ? true : raw.viewed;
      const m: ChatMsg = {
        id: raw.id, peer: raw.peer, from: raw.from, mine, created_at: raw.created_at,
        type: raw.type ?? 'text', text: raw.text ?? '', fx: raw.fx, ttl: raw.ttl ?? 0,
        topic: raw.topic, status: raw.status === 'sending' ? 'failed' : raw.status, reacts: raw.reacts ?? {},
        viewed, readAt: raw.readAt, expiresAt: raw.expiresAt, displayed: raw.displayed,
        media: raw.media
          ? {
              ...raw.media,
              url: raw.media.blob ? URL.createObjectURL(raw.media.blob) : undefined,
              cacheKey: raw.media.cacheKey ?? `dm:${raw.id}`,
            }
          : undefined,
      };
      if (blocked[m.peer] || hiddenIds.has(m.id) || m.created_at <= (cleared[m.peer] ?? 0)) continue;
      if (isExpired(m)) {
        void db.direct_messages.delete(m.id);
        continue;
      }
      seenIds.add(m.id);
      (threads[m.peer] ??= []).push(m);
      if (migrateViewed) toReseal.push(m);
    }
    set({ threads, glimium, vanish, privacy, blocked, cleared });
    if (migrateViewed) {
      for (const m of toReseal) persist(m);
      await setMeta('chat.viewed.v1', 1);
    }
    purgeExpiredThreads();
    // Remarque sécurité : on NE matérialise plus de fiche groupe depuis des messages
    // quelconques déjà stockés (ex-`ensureFromRumor`) — un simple texte porte des tags
    // (`gid`, `p`) entièrement choisis par son expéditeur, donc rien ne prouve qu'il décrit
    // un vrai groupe. Seul un message de contrôle `add-member` fait foi (voir absorb() et
    // store/groups.ts applyControl) : il vient forcément d'un admin, puisque c'est lui qui
    // nous a inclus dans ses destinataires.
  },

  reset: () => {
    seenIds.clear();
    hiddenIds.clear();
    jobs.clear();
    set({ threads: {}, typing: {}, glimium: {}, vanish: {}, privacy: {}, blocked: {}, cleared: {}, active: null });
  },

  absorb: (ev) => {
    const r = ev.rumor;
    const peer = ev.peer;
    const fid = inlineFid(r);
    // Blocage : sur la clé du fil (DM) OU sur l'expéditeur (groupes g:…).
    if (get().blocked[peer] || get().blocked[r.pubkey] || hiddenIds.has(r.id) || (fid && hiddenIds.has(fid)) || r.created_at <= (get().cleared[peer] ?? 0)) return;
    if (ev.glimium && !ev.mine && !get().glimium[peer]) {
      const glimium = { ...get().glimium, [peer]: true as const };
      set({ glimium });
      void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.glimium', glimium));
    }
    if (ev.cls.type === 'privacy-pref' && ev.cls.privacy) {
      if (seenIds.has(r.id)) return;
      seenIds.add(r.id);
      const cur = get().privacy[peer] ?? { mine: { ...DEFAULT_PRIVACY }, mineAt: 0, peers: {} };
      const at = r.created_at;
      let next: ConversationPrivacy | null = null;
      if (ev.mine) {
        if (at >= cur.mineAt) {
          next = { ...cur, mine: ev.cls.privacy, mineAt: at };
        }
      } else {
        const sender = r.pubkey.toLowerCase();
        const prev = cur.peers[sender];
        if (!prev || at >= prev.at) {
          next = { ...cur, peers: { ...cur.peers, [sender]: { ...ev.cls.privacy, at } } };
        }
      }
      if (next) {
        const privacy = { ...get().privacy, [peer]: next };
        set({ privacy });
        void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.privacy', privacy));
      }
      return;
    }
    if (ev.cls.type === 'group-control' && ev.cls.control) {
      if (seenIds.has(r.id)) return;
      seenIds.add(r.id);
      const control = ev.cls.control;
      if (control.action === 'join-request') {
        if (!ev.mine) void handleJoinRequest(r.pubkey, control);
        return;
      }
      // Synchrone : un texte qui suit immédiatement l’add-member ne doit pas être droppé.
      const trusted = ev.mine || isFollowed(r.pubkey);
      const ok = useGroups.getState().applyControl(r.pubkey, control, r.created_at, trusted);
      if (ok && (control.action === 'add-member' || control.action === 'remove-member')) {
        flushOrphanGroup(keyOfGid(control.gid));
      }
      return;
    }
    // Groupe connu : seuls membres/admins peuvent poster / renommer (membre retiré / inconnu → ignoré).
    if (peer.startsWith(GROUP_PREFIX) && !ev.mine) {
      const g = useGroups.getState().groups[peer];
      if (!g || !useGroups.getState().isMember(peer, r.pubkey)) {
        // Souvent : texte avant add-member sur le même relais — on garde 3 min.
        if (!g) queueOrphanGroup(ev);
        return;
      }
    }
    if (peer.startsWith(GROUP_PREFIX) && ev.cls.subject) useGroups.getState().noteSubject(peer, ev.cls.subject, r.created_at);
    switch (ev.cls.type) {
      case 'text':
      case 'effect': {
        if (seenIds.has(r.id)) return;
        seenIds.add(r.id);
        const effect = ev.cls.type === 'effect';
        upsert(peer, {
          id: r.id, peer, from: r.pubkey, mine: ev.mine, created_at: r.created_at,
          type: effect ? 'effect' : 'text', text: r.content, fx: ev.cls.fx, ttl: ev.cls.ttl, topic: ev.cls.topic,
          status: ev.mine ? 'sent' : undefined, reacts: {},
        });
        if (ev.mine) return;
        set((s) => ({ typing: { ...s.typing, [peer]: 0 } }));
        // « fresh » seul ne suffit pas : au relance le rattrapage rejouait les 90 dernières secondes.
        const fresh = r.created_at >= now() - 90 && isLiveNotice(r.created_at);
        if (effect && ev.cls.fx && fresh && typeof document !== 'undefined' && !document.hidden) playFx(ev.cls.fx);
        else if (fresh) incoming(peer);
        if (effect && isVisible(peer)) get().markViewed(peer);
        return;
      }
      case 'seen': {
        if (ev.mine) return;
        const ids = new Set(ev.cls.targets ?? []);
        for (const m of get().threads[peer] ?? []) {
          if (!ids.has(m.id) || !m.mine) continue;
          update(peer, m.id, (x) => ({ ...x, status: 'seen', ...armVanish(x, x.type === 'media' ? Date.now() + REVEAL_MS : Date.now()) }));
        }
        return;
      }
      case 'typing':
        if (!ev.mine && r.created_at >= now() - 30) set((s) => ({ typing: { ...s.typing, [peer]: Date.now() } }));
        return;
      case 'reaction': {
        for (const id of ev.cls.targets ?? []) {
          update(peer, id, (m) => ({ ...m, reacts: { ...m.reacts, [r.pubkey]: ev.cls.emoji ?? '' } }));
        }
        return;
      }
      case 'delete': {
        const ids = (ev.cls.targets ?? []).filter((id) => get().threads[peer]?.find((m) => m.id === id)?.from === r.pubkey);
        if (ids.length) drop(peer, ids);
        return;
      }
      case 'inline-file':
      case 'inline-part':
        takeInline(ev);
        return;
      case 'file': {
        if (seenIds.has(r.id) || hiddenIds.has(r.id)) return;
        seenIds.add(r.id);
        const f = parseFileRumor(r);
        if (f && f.size <= FAST_MAX) {
          void takeRemote(ev, f);
          return;
        }
        const name = r.tags.find((x) => x[0] === 'name')?.[1] ?? 'fichier';
        upsert(peer, {
          id: r.id, peer, from: r.pubkey, mine: ev.mine, created_at: r.created_at, type: 'text',
          text: `📎 ${name}`, ttl: 0, reacts: {}, status: ev.mine ? 'sent' : undefined,
        });
        if (!ev.mine) incoming(peer);
        return;
      }
      default:
        return;
    }
  },

  setActive: (peer) => {
    set({ active: peer });
    if (peer) get().markViewed(peer);
  },

  mediaDisplayed: (peer, id) => {
    const m = get().threads[peer]?.find((x) => x.id === id);
    if (!m || m.displayed) return;
    update(peer, id, (x) => ({ ...x, displayed: true }));
    if (isVisible(peer)) get().markViewed(peer);
  },

  markViewed: (peer) => {
    const ids: string[] = [];
    for (const m of get().threads[peer] ?? []) {
      if (m.mine || m.viewed) continue;
      // Photo encore en route : le compte à rebours ne démarre qu’une fois l’image arrivée et affichée.
      if (stillLoading(m)) continue;
      ids.push(m.id);
      const at = m.type === 'media' ? Date.now() + REVEAL_MS : Date.now();
      update(peer, m.id, (x) => ({ ...x, viewed: true, ...armVanish(x, at) }));
    }
    if (ids.length) void ship(peer, { type: 'seen', ids }).catch(() => {});
  },

  sendText: async (peer, text, opts) => {
    const ttl = opts?.ttl ?? get().vanish[peer] ?? 0;
    const sk = getSecretKey();
    const isGroup = peer.startsWith(GROUP_PREFIX);
    const glim = isGroup || !!get().glimium[peer];
    // L'id est connu avant l'envoi : la bulle s'affiche tout de suite, puis passe à « Envoyé ».
    const { rumor, wraps, recipients } = buildAndWrap(sk, peer, { type: 'text', text, ttl, topic: opts?.topic }, glim);
    seenIds.add(rumor.id);
    upsert(peer, {
      id: rumor.id, peer, from: rumor.pubkey, mine: true, created_at: rumor.created_at, type: 'text',
      text, ttl, topic: opts?.topic, status: 'sending', reacts: {},
    });
    play('send');
    for (const ev of wraps) await enqueueOutbox(ev);
    const relaySet = new Set<string>();
    for (const r of [...recipients, me()]) for (const u of await dmRelaysFor(r)) relaySet.add(u);
    const targets = [...relaySet];
    let acks = 0;
    try {
      const results = await Promise.all(wraps.map((ev) => relayHub.publish(ev, targets)));
      acks = results[0] ?? 0;
      for (let i = 0; i < wraps.length; i++) if ((results[i] ?? 0) > 0) await db.outbox_queue.delete(wraps[i].id);
    } catch {
      /* file d'envoi */
    }
    update(peer, rumor.id, (m) => (m.status === 'seen' ? m : { ...m, status: acks > 0 ? 'sent' : 'failed' }));
  },

  sendEffect: async (peer, fx) => {
    if (Date.now() - lastFx < 2500) {
      toast(t('chat.wizz.slow'));
      return;
    }
    lastFx = Date.now();
    playFx(fx);
    const { id, acks } = await ship(peer, { type: 'effect', fx });
    seenIds.add(id);
    upsert(peer, {
      id, peer, from: me(), mine: true, created_at: now(), type: 'effect', text: FX_FALLBACK[fx], fx, ttl: 0,
      status: acks > 0 ? 'sent' : 'failed', reacts: {},
    });
  },

  sendImage: async (peer, file) => {
    const ttl = get().vanish[peer] ?? 0;
    const fast = getMediaMode() === 'fast';
    const photo = /^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || (!fast && /^image\/gif$/i.test(file.type));
    const shot = photo ? await compressImage(file, fast) : { blob: file as Blob, dim: undefined };
    const blob = shot.blob;
    const mime = blob === file ? file.type || 'application/octet-stream' : 'image/jpeg';
    const name = photo && mime === 'image/jpeg' ? 'photo.jpg' : (file.name || 'fichier').slice(0, 80);
    if (blob.size > (fast ? FAST_MAX : MAX_PARTS * CHUNK * 0.74)) throw new Error(t(fast ? 'media.tooBig' : 'media.tooBigPrivate'));
    const id = rid();
    seenIds.add(id);
    upsert(peer, {
      id, peer, from: me(), mine: true, created_at: now(), type: 'media', text: '', ttl,
      status: 'sending', reacts: {}, media: { mime, name, blob, url: URL.createObjectURL(blob), progress: '0/100', frac: 0, cacheKey: `dm:${id}` },
    });
    play('send');
    if (fast) {
      try {
        await sendFast(peer, id, blob, mime, name, ttl, shot.dim);
        return;
      } catch {
        // Aucun serveur média joignable : on passe par les relais, sans rien perdre.
        if (blob.size > MAX_PARTS * CHUNK * 0.74) {
          update(peer, id, (m) => ({ ...m, status: 'failed', media: m.media ? { ...m.media, progress: undefined } : m.media }));
          toast(t('media.failed'));
          return;
        }
        toast(t('media.fallback'));
      }
    }
    await sendInline(peer, id, blob, mime, name, ttl);
  },

  sendFile: async (peer, file) => {
    const ttl = get().vanish[peer] ?? 0;
    const fast = getMediaMode() === 'fast';
    const blob: Blob = file;
    const mime = file.type || 'application/octet-stream';
    const name = (file.name || 'fichier').slice(0, 80);
    if (blob.size > (fast ? FAST_MAX : MAX_PARTS * CHUNK * 0.74)) throw new Error(t(fast ? 'media.tooBig' : 'media.tooBigPrivate'));
    const id = rid();
    seenIds.add(id);
    upsert(peer, {
      id, peer, from: me(), mine: true, created_at: now(), type: 'media', text: '', ttl,
      status: 'sending', reacts: {}, media: { mime, name, blob, url: URL.createObjectURL(blob), progress: '0/100', frac: 0, cacheKey: `dm:${id}` },
    });
    play('send');
    if (fast) {
      try {
        await sendFast(peer, id, blob, mime, name, ttl);
        return;
      } catch {
        if (blob.size > MAX_PARTS * CHUNK * 0.74) {
          update(peer, id, (m) => ({ ...m, status: 'failed', media: m.media ? { ...m.media, progress: undefined } : m.media }));
          toast(t('media.failed'));
          return;
        }
        toast(t('media.fallback'));
      }
    }
    await sendInline(peer, id, blob, mime, name, ttl);
  },

  downloadMedia: async (peer, id) => {
    const m = get().threads[peer]?.find((x) => x.id === id);
    const f = m?.media?.remote;
    if (!m || !f || m.media?.url) return;
    update(peer, id, (x) => ({ ...x, media: x.media ? { ...x.media, needsTap: false, error: undefined, progress: '0/100', frac: 0 } : x.media }));
    try {
      const plain = await fetchRemoteFile(f, (p) => {
        update(peer, id, (x) => ({ ...x, media: x.media ? { ...x.media, progress: `${Math.round(p * 100)}/100`, frac: p } : x.media }));
      });
      const blob = new Blob([plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer], { type: safeMime(f.mime) });
      const url = URL.createObjectURL(blob);
      if (!m.mine) freshMedia.add(id);
      update(peer, id, (x) => ({ ...x, media: x.media ? { ...x.media, blob, url, progress: undefined, frac: undefined } : x.media }));
      if (!m.mine && isVisible(peer)) get().markViewed(peer);
    } catch (e) {
      const code = e instanceof Error && 'code' in e ? String((e as { code: string }).code) : 'download';
      update(peer, id, (x) => ({ ...x, media: x.media ? { ...x.media, progress: undefined, frac: undefined, error: code } : x.media }));
    }
  },

  react: async (peer, id, emoji) => {
    const self = me();
    update(peer, id, (m) => ({ ...m, reacts: { ...m.reacts, [self]: emoji } }));
    vibrate(10);
    await ship(peer, { type: 'react', id, emoji }).catch(() => {});
  },

  remove: async (peer, id) => {
    const m = get().threads[peer]?.find((x) => x.id === id);
    if (!m?.mine) return;
    drop(peer, [id]);
    toast(t('chat.deleted'));
    await ship(peer, { type: 'delete', ids: [id] }).catch(() => {});
  },

  typingPulse: (peer) => {
    if (Date.now() - lastTyping < 2500) return;
    lastTyping = Date.now();
    void ship(peer, { type: 'typing' }).catch(() => {});
  },

  hideMessage: (peer, id) => {
    drop(peer, [id]);
    toast(t('chat.deleted'));
  },

  clearConversation: async (peer) => {
    const ids = (get().threads[peer] ?? []).map((m) => m.id);
    forgetMessageIds(ids);
    const latest = Math.max(now(), ...(get().threads[peer] ?? []).map((m) => m.created_at));
    const cleared = { ...get().cleared, [peer]: latest };
    set((s) => {
      const threads = { ...s.threads };
      delete threads[peer];
      return { cleared, threads, active: s.active === peer ? null : s.active };
    });
    await import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.cleared', cleared));
    await db.direct_messages.where('peer').equals(peer).delete().catch(() => db.direct_messages.bulkDelete(ids));
  },

  tidyConversation: async (peer) => {
    const ids = (get().threads[peer] ?? []).filter((m) => m.type === 'effect' || m.type === 'call').map((m) => m.id);
    if (!ids.length) return 0;
    forgetMessageIds(ids);
    const drop = new Set(ids);
    set((s) => ({ threads: { ...s.threads, [peer]: (s.threads[peer] ?? []).filter((m) => !drop.has(m.id)) } }));
    await db.direct_messages.bulkDelete(ids).catch(() => {});
    return ids.length;
  },

  block: async (peer) => {
    const blocked = { ...get().blocked, [peer]: now() };
    set({ blocked });
    await import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.blocked', blocked));
    void import('@/lib/inbox-native').then(({ pushInboxSession }) => pushInboxSession());
    await get().clearConversation(peer);
  },

  unblock: (peer) => {
    const blocked = { ...get().blocked };
    delete blocked[peer];
    set({ blocked });
    void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.blocked', blocked));
    void import('@/lib/inbox-native').then(({ pushInboxSession }) => pushInboxSession());
  },

  setVanish: (peer, ttl) => {
    const vanish = { ...get().vanish, [peer]: ttl };
    set({ vanish });
    void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.vanish', vanish));
  },

  setPrivacyPref: async (peer, patch) => {
    const cur = get().privacy[peer] ?? { mine: { ...DEFAULT_PRIVACY }, mineAt: 0, peers: {} };
    const nextMine: PrivacyPref = {
      screenshots: patch.screenshots ?? cur.mine.screenshots,
      ephemeralDownload: patch.ephemeralDownload ?? cur.mine.ephemeralDownload,
    };
    const nextEntry: ConversationPrivacy = {
      ...cur,
      mine: nextMine,
      mineAt: Math.floor(Date.now() / 1000),
    };
    const privacy = { ...get().privacy, [peer]: nextEntry };
    set({ privacy });
    void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta('chat.privacy', privacy));
    await ship(peer, {
      type: 'privacy-pref',
      screenshots: nextMine.screenshots,
      ephemeralDownload: nextMine.ephemeralDownload,
    });
  },

  createGroup: async (name, members, picture) => {
    const key = useGroups.getState().createGroup(name, members, picture);
    const group = useGroups.getState().groups[key];
    if (!group) throw new Error('createGroup: groupe introuvable après écriture locale');
    // Premier contact réseau : sans ça, PC / autres téléphones n’ont jamais l’entrée `groups`.
    const others = othersOf(group);
    await sendGroupControl(others, {
      action: 'add-member',
      gid: group.gid,
      members: membersIncludingSelf(others),
      name: group.name,
      ...(group.picture ? { picture: group.picture } : {}),
    });
    return key;
  },

  setGroupPicture: async (key, picture) => {
    const group = useGroups.getState().groups[key];
    if (!group || !useGroups.getState().isAdmin(key)) return;
    useGroups.getState().setPicture(key, picture);
    await sendGroupControl(othersOf(group), {
      action: 'set-picture',
      gid: group.gid,
      picture,
    });
  },

  addMember: async (key, pubkey) => {
    const group = useGroups.getState().groups[key];
    const pk = pubkey.toLowerCase();
    if (!group || !useGroups.getState().isAdmin(key) || useGroups.getState().isMember(key, pk)) return;
    const others = [...new Set([...othersOf(group), pk])];
    await sendGroupControl(others, {
      action: 'add-member',
      gid: group.gid,
      members: membersIncludingSelf(others),
      name: group.name,
      ...(group.picture ? { picture: group.picture } : {}),
    });
  },

  removeMember: async (key, pubkey) => {
    const group = useGroups.getState().groups[key];
    const pk = pubkey.toLowerCase();
    if (!group || !useGroups.getState().isAdmin(key) || !useGroups.getState().isMember(key, pk)) return;
    const others = othersOf(group).filter((m) => m !== pk);
    // pubkey n'est volontairement pas destinataire : il n'apprend jamais ce chapitre.
    await sendGroupControl(others, {
      action: 'remove-member',
      gid: group.gid,
      members: membersIncludingSelf(others),
      name: group.name,
    });
  },

  /** Renvoie le roster complet (répare les téléphones où le créateur avait disparu de la liste). */
  announceRoster: async (key) => {
    const group = useGroups.getState().groups[key];
    if (!group || !useGroups.getState().isAdmin(key)) return;
    const others = othersOf(group);
    if (!others.length) return;
    await sendGroupControl(others, {
      action: 'add-member',
      gid: group.gid,
      members: membersIncludingSelf(others),
      name: group.name,
      ...(group.picture ? { picture: group.picture } : {}),
    });
  },

  setAdmin: async (key, pubkey, admin) => {
    const group = useGroups.getState().groups[key];
    const pk = pubkey.toLowerCase();
    if (!group || !useGroups.getState().isAdmin(key) || !useGroups.getState().isMember(key, pk)) return;
    await sendGroupControl(othersOf(group), { action: admin ? 'set-admin' : 'unset-admin', gid: group.gid, pubkey: pk });
  },

  createTopic: async (key, topic) => {
    const group = useGroups.getState().groups[key];
    const name = topic.trim().slice(0, 40);
    if (!group || !name || group.topics.includes(name)) return;
    useGroups.getState().addTopic(key, name);
    await sendGroupControl(othersOf(group), { action: 'create-topic', gid: group.gid, topic: name });
  },

  joinViaInvite: async (payload) => {
    await sendJoinRequest(payload.c, payload.gid, payload.s);
  },
}));

/** Efface les messages éphémères arrivés à échéance et oublie les « écrit… » périmés. */
if (typeof window !== 'undefined') {
  window.setInterval(() => {
    if (document.hidden || document.documentElement.classList.contains('win-hidden')) return;
    purgeExpiredThreads();
    const s = useChat.getState();
    const keys = Object.keys(s.typing);
    if (!keys.length) return;
    const t0 = Date.now();
    const active = Object.entries(s.typing).filter(([, at]) => at && t0 - at < 6000);
    if (active.length !== keys.length) useChat.setState({ typing: Object.fromEntries(active) });
  }, 2000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) purgeExpiredThreads();
  });
}
