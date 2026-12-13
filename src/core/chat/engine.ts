/**
 * Moteur de messagerie Glimium : fabrique et ouvre les enveloppes (NIP-17 / 44 / 59).
 * Aucun accès à l'interface ni au stockage ici : tout est testable hors ligne.
 *
 * Compatibilité (GLIMIUM-PROTOCOLE.md §9.2) :
 * - un contact déjà vu en Glimium (marque client=glimium) reçoit le format v1 ;
 * - sinon on parle « undr » pour les contrôles (vu, écrit…, réactions, suppression),
 *   que Catacombium ignore désormais proprement. Le texte et les wizz passent partout.
 */
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, type Event as NostrEvent } from 'nostr-tools/pure';
import { unwrapEvent } from 'nostr-tools/nip59';
import * as nip44 from 'nostr-tools/nip44';
import { isTrustedRumor } from '@/core/crypto/dm-filter';
import { fileTags, type RemoteFile } from './blossom';
import {
  CLIENT_TAG, FX_FALLBACK, GID_TAG, GROUP_PREFIX, KIND, SUBJECT_TAG, TOPIC_TAG,
  classify, groupKeyOf, isGlimiumRumor, pTagsOf, type Classified, type Fx, type GroupControl, type Rumor, type Ttl,
} from './protocol';

export interface ChatEvent {
  rumor: Rumor;
  cls: Classified;
  /** Interlocuteur : l'autre personne de la conversation (même pour mes propres copies). */
  peer: string;
  mine: boolean;
  glimium: boolean;
  /** id de l'enveloppe 1059 reçue. */
  wrapId: string;
}

export type ChatPayload =
  | { type: 'text'; text: string; ttl?: Ttl; replyTo?: string; topic?: string }
  | { type: 'effect'; fx: Fx }
  | { type: 'seen'; ids: string[] }
  | { type: 'typing' }
  | { type: 'react'; id: string; emoji: string }
  | { type: 'delete'; ids: string[] }
  | { type: 'inline-file'; fid: string; meta: { mime: string; name: string; bytes: number; parts: number; seconds?: number }; ttl?: Ttl }
  | { type: 'inline-part'; fid: string; i: number; n: number; data: string; ttl?: Ttl }
  | { type: 'file'; file: RemoteFile; ttl?: Ttl }
  | { type: 'call-offer'; callId: string; sdp: string; media: 'audio' | 'video' }
  | { type: 'call-answer'; callId: string; sdp: string }
  | { type: 'call-ice'; callId: string; candidates: unknown[] }
  | { type: 'call-end'; callId: string; reason: 'hangup' | 'reject' | 'busy' | 'timeout' | 'failed' }
  | { type: 'relay-offer'; urls: string[]; username: string; credential: string; until: number }
  | { type: 'privacy-pref'; screenshots: boolean; ephemeralDownload: boolean };

const now = () => Math.floor(Date.now() / 1000);

/** Calcule kind/content/tags pour une rumeur, destinataire(s) déjà posés en tags `p`. */
function rumorFields(pTags: string[][], payload: ChatPayload, glimiumPeer: boolean): { kind: number; content: string; tags: string[][] } {
  const p = pTags;
  const ttlTag = (ttl?: Ttl) => (ttl ? [['ttl', String(ttl)]] : []);
  let kind: number = KIND.TEXT;
  let content = '';
  let tags: string[][] = [];
  switch (payload.type) {
    case 'text':
      content = payload.text;
      tags = [...p, ...ttlTag(payload.ttl), ...(payload.replyTo ? [['e', payload.replyTo, '', 'reply']] : [])];
      break;
    case 'effect':
      // Texte de repli + marque undr : undr joue l'effet, les autres lisent le texte (§3.2).
      content = FX_FALLBACK[payload.fx];
      tags = [...p, ['fx', payload.fx], ['berid', 'fx']];
      break;
    case 'seen':
      tags = [...p, ...payload.ids.slice(0, 40).map((id) => ['e', id])];
      if (glimiumPeer) kind = KIND.SEEN;
      else tags.push(['berid', 'seen']);
      break;
    case 'typing':
      tags = [...p];
      if (glimiumPeer) kind = KIND.TYPING;
      else tags.push(['berid', 'type']);
      break;
    case 'react':
      if (glimiumPeer) {
        kind = KIND.REACTION;
        content = payload.emoji;
        tags = [...p, ['e', payload.id], ['k', '14']];
      } else {
        tags = [...p, ['berid', 'react'], ['e', payload.id], ['emoji', payload.emoji]];
      }
      break;
    case 'delete':
      tags = [...p, ...payload.ids.map((id) => ['e', id])];
      if (glimiumPeer) kind = KIND.DELETE;
      else tags.push(['berid', 'del']);
      break;
    case 'inline-file':
      // Toujours le format undr (kind 14 + berid file) : undr ne lit pas les kinds 21415/21416.
      content = JSON.stringify({ ...payload.meta, seconds: payload.meta.seconds ?? 0 });
      tags = [...p, ['fid', payload.fid], ['berid', 'file'], ...ttlTag(payload.ttl)];
      break;
    case 'file':
      // NIP-17 kind 15 : adresse du fichier chiffré + clé, lisible par tout client NIP-17.
      kind = KIND.FILE;
      content = payload.file.url;
      tags = [...p, ...fileTags(payload.file), ...ttlTag(payload.ttl)];
      break;
    case 'call-offer':
      kind = KIND.CALL_OFFER;
      content = JSON.stringify({ type: 'offer', sdp: payload.sdp });
      tags = [...p, ['call-id', payload.callId], ['media', payload.media]];
      break;
    case 'call-answer':
      kind = KIND.CALL_ANSWER;
      content = JSON.stringify({ type: 'answer', sdp: payload.sdp });
      tags = [...p, ['call-id', payload.callId]];
      break;
    case 'call-ice':
      kind = KIND.CALL_ICE;
      content = JSON.stringify(payload.candidates.slice(0, 40));
      tags = [...p, ['call-id', payload.callId]];
      break;
    case 'call-end':
      kind = KIND.CALL_END;
      content = payload.reason;
      tags = [...p, ['call-id', payload.callId]];
      break;
    case 'relay-offer':
      kind = KIND.RELAY_OFFER;
      content = JSON.stringify({ urls: payload.urls.slice(0, 4), username: payload.username, credential: payload.credential, until: payload.until });
      tags = [...p];
      break;
    case 'privacy-pref':
      kind = KIND.PRIVACY_PREF;
      content = JSON.stringify({ screenshots: Boolean(payload.screenshots), ephemeralDownload: Boolean(payload.ephemeralDownload) });
      tags = [...p];
      break;
    case 'inline-part':
      content = payload.data;
      tags = [...p, ['fid', payload.fid], ['i', String(payload.i)], ['n', String(payload.n)], ['berid', 'part'], ...ttlTag(payload.ttl)];
      break;
  }
  return { kind, content, tags };
}

function finalizeRumor(sk: Uint8Array, f: { kind: number; content: string; tags: string[][] }): Rumor {
  const r = { kind: f.kind, content: f.content, tags: [...f.tags, [...CLIENT_TAG]], created_at: now(), pubkey: getPublicKey(sk) } as Omit<Rumor, 'id'>;
  return { ...r, id: getEventHash(r) };
}

/** Rumeur (non signée) prête à emballer, pour une conversation à deux. */
export function buildRumor(sk: Uint8Array, peer: string, payload: ChatPayload, glimiumPeer: boolean): Rumor {
  return finalizeRumor(sk, rumorFields([['p', peer]], payload, glimiumPeer));
}

/**
 * Rumeur de groupe (§5.1) : un tag `p` par membre (hors moi) — rien d'autre ne distingue un
 * groupe d'un message à deux, l'ensemble des clés (moi + ces membres) *est* le groupe.
 * `subject`, quand fourni, porte le nom du groupe : le dernier vu gagne, chez tout le monde.
 * Chaque membre (et moi-même) reçoit son propre cadeau (NIP-59) ; voir `wrapForGroupAndSelf`.
 */
export function buildGroupRumor(
  sk: Uint8Array,
  members: string[],
  payload: ChatPayload,
  glimiumPeer = true,
  opts?: { gid?: string; subject?: string; topic?: string },
): Rumor {
  const pTags = members.map((m) => ['p', m]);
  const { kind, content, tags } = rumorFields(pTags, payload, glimiumPeer);
  const extra: string[][] = [];
  if (opts?.gid) extra.push([GID_TAG, opts.gid]);
  if (opts?.subject) extra.push([SUBJECT_TAG, opts.subject]);
  if (opts?.topic) extra.push([TOPIC_TAG, opts.topic]);
  return finalizeRumor(sk, { kind, content, tags: extra.length ? [...tags, ...extra] : tags });
}

/**
 * Rumeur de contrôle de groupe (§5.2) : annonce un changement de membres/admins/sujets à
 * l'ensemble des destinataires `p` fournis (le NOUVEAU chapitre pour add/remove-member).
 * Toujours chiffrée (gift-wrap NIP-59 comme toute rumeur) — propre à Glimium, pas de repli undr.
 */
export function buildGroupControlRumor(sk: Uint8Array, recipients: string[], control: GroupControl): Rumor {
  const pTags = recipients.map((m) => ['p', m]);
  return finalizeRumor(sk, { kind: KIND.GROUP_CONTROL, content: JSON.stringify(control), tags: [...pTags, [GID_TAG, control.gid]] });
}

/**
 * Emballe pour un destinataire. Dates du sceau et du cadeau = heure réelle :
 * les relais undr comptent leur conservation depuis cette date (§2).
 */
export function wrapRumor(rumor: Rumor, sk: Uint8Array, recipient: string, expiration?: number): NostrEvent {
  const at = now();
  const seal = finalizeEvent(
    { kind: 13, created_at: at, tags: [], content: nip44.encrypt(JSON.stringify(rumor), nip44.getConversationKey(sk, recipient)) },
    sk,
  );
  const eph = generateSecretKey();
  const tags = [['p', recipient]];
  if (expiration) tags.push(['expiration', String(expiration)]);
  return finalizeEvent(
    { kind: 1059, created_at: at, tags, content: nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(eph, recipient)) },
    eph,
  );
}

const SILENT_KINDS = new Set<number>([KIND.SEEN, KIND.TYPING, KIND.DELETE, KIND.REACTION, KIND.INLINE_PART, KIND.RELAY_OFFER]);
const SILENT_MARKS = new Set(['seen', 'type', 'del', 'react', 'part']);
const DAY = 86400;

/**
 * Durée de vie d'un signal « silencieux » (vu, écrit…, suppression, réaction, morceau de fichier),
 * posée en clair sur l'enveloppe (NIP-40). Elle sert à deux choses :
 * - les relais l'effacent d'eux-mêmes ;
 * - le service de notification Android, qui ne déchiffre rien, sait qu'il ne doit pas sonner.
 * Contrepartie : un relais voit qu'il s'agit d'un signal et pas d'un message.
 * null = vrai message (texte, wizz, photo) : pas d'expiration, notification.
 */
/**
 * Appels (§6) : tout expire vite. L'offre a une durée à part (75 s) : c'est ce qui permet
 * au service Android, sans clé, de faire sonner le téléphone appli fermée.
 */
export const CALL_OFFER_LIFE = 75;
/** Fin d'appel : durée à part (110 s) pour que le téléphone arrête de sonner quand l'appelant raccroche. */
export const CALL_END_LIFE = 110;
export const CALL_SIGNAL_LIFE = 120;

export function silentLifetime(rumor: Pick<Rumor, 'kind' | 'tags'>): number | null {
  if (rumor.kind === KIND.CALL_OFFER) return CALL_OFFER_LIFE;
  if (rumor.kind === KIND.CALL_END) return CALL_END_LIFE;
  if (rumor.kind === KIND.CALL_ANSWER || rumor.kind === KIND.CALL_ICE) return CALL_SIGNAL_LIFE;
  const mark = rumor.tags.find((t) => t[0] === 'berid')?.[1];
  const typing = rumor.kind === KIND.TYPING || mark === 'type';
  if (typing) return 120;
  if (SILENT_KINDS.has(rumor.kind) || (mark && SILENT_MARKS.has(mark))) return 7 * DAY;
  return null;
}

/** Cadeau pour le contact + copie pour soi (synchro multi-appareil). Pas de copie pour « écrit… ». */
export function wrapForPeerAndSelf(rumor: Rumor, sk: Uint8Array, peer: string): NostrEvent[] {
  const me = getPublicKey(sk);
  const life = silentLifetime(rumor);
  const typing = rumor.kind === KIND.TYPING || rumor.tags.some((t) => t[0] === 'berid' && t[1] === 'type');
  // Offre et candidats d'appel : inutiles sur mes autres appareils (et une offre y ferait sonner).
  // Prêt de relais : envoyé à chaque contact, et une seule fois à moi-même (pas de copie par contact).
  const noSelf = typing || rumor.kind === KIND.CALL_OFFER || rumor.kind === KIND.CALL_ICE || rumor.kind === KIND.RELAY_OFFER;
  const exp = life ? now() + life : undefined;
  const out = [wrapRumor(rumor, sk, peer, exp)];
  if (!noSelf && peer !== me) out.push(wrapRumor(rumor, sk, me, exp));
  return out;
}

/**
 * Cadeaux pour un groupe : chaque membre (et moi-même, pour mes autres appareils) reçoit
 * sa propre enveloppe 1059, scellée séparément — NIP-17 ne prévoit pas de cadeau partagé.
 * Pas de copie pour « écrit… » (comme en tête-à-tête).
 */
export function wrapForGroupAndSelf(rumor: Rumor, sk: Uint8Array, members: string[]): NostrEvent[] {
  const me = getPublicKey(sk);
  const life = silentLifetime(rumor);
  const exp = life ? now() + life : undefined;
  const typing = rumor.kind === KIND.TYPING || rumor.tags.some((t) => t[0] === 'berid' && t[1] === 'type');
  const others = [...new Set(members)].filter((m) => m && m !== me);
  const recipients = typing ? others : [...others, me];
  return recipients.map((r) => wrapRumor(rumor, sk, r, exp));
}

/** Ouvre une enveloppe reçue. null = pas pour moi, illisible, ou piégée (§2). */
export function openChat(wrap: NostrEvent, sk: Uint8Array): ChatEvent | null {
  if (wrap.kind !== 1059) return null;
  const me = getPublicKey(sk);
  let rumor: Rumor;
  try {
    rumor = unwrapEvent(wrap, sk) as Rumor;
  } catch {
    return null;
  }
  if (!isTrustedRumor(rumor, me)) return null;
  const cls = classify(rumor);
  if (cls.type === 'unknown' || cls.type === 'ignored') return null;
  const mine = rumor.pubkey === me;
  // Deux tags `p` ou plus : un groupe (§5.1). Un seul : une conversation à deux, comme avant.
  // Clé de fil d'un groupe (§5.2) : `gid` stable quand il est présent (groupe « nouveau style »,
  // insensible aux changements de membres) ; sinon l'ancien calcul par ensemble de membres
  // (groupes créés avant cette extension, ou tout message qui n'a jamais porté de `gid`).
  const pTags = pTagsOf(rumor);
  const peer = cls.gid
    ? GROUP_PREFIX + cls.gid
    : pTags.length >= 2
      ? groupKeyOf([rumor.pubkey, ...pTags])
      : mine
        ? pTags.find((p) => p !== me) ?? me
        : rumor.pubkey;
  return { rumor, cls, peer, mine, glimium: isGlimiumRumor(rumor), wrapId: wrap.id };
}
