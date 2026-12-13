/**
 * Format des messages Glimium v1 — voir docs/GLIMIUM-PROTOCOLE.md.
 * Portage TypeScript de glimium-protocol/reference/glimium.mjs : `classify` doit donner
 * exactement les mêmes résultats (vérifié par tests/chat-protocol.test.ts sur les vecteurs).
 */

export const KIND = {
  TEXT: 14,
  FILE: 15,
  REACTION: 7,
  DELETE: 5,
  PROFILE: 0,
  SEEN: 21410,
  TYPING: 21411,
  INLINE_FILE: 21415,
  INLINE_PART: 21416,
  CALL_OFFER: 21420,
  CALL_ANSWER: 21421,
  CALL_ICE: 21422,
  CALL_END: 21423,
  /** Relais d'appel prêté par un contact (identifiants TURN temporaires). */
  RELAY_OFFER: 21430,
  /** Message de contrôle de groupe (§5.2 : membres/admins/sujets) — toujours chiffré NIP-17. */
  GROUP_CONTROL: 21417,
  /** Préférences de confidentialité par conversation (accord mutuel captures/téléchargement éphémère). */
  PRIVACY_PREF: 21418,
} as const;

export interface PrivacyPref {
  screenshots: boolean;
  ephemeralDownload: boolean;
}

export interface ConversationPrivacy {
  mine: PrivacyPref;
  mineAt: number;
  peers: Record<string, PrivacyPref & { at: number }>;
}

export const DEFAULT_PRIVACY: PrivacyPref = { screenshots: false, ephemeralDownload: false };

/**
 * Accord mutuel strict : une permission n'est active que si moi ET l'autre (ou tous les autres
 * membres d'un groupe) l'avons activée. Par défaut les deux sont désactivées.
 */
export function effectivePrivacy(
  entry: ConversationPrivacy | undefined,
  others: string[],
): {
  mine: PrivacyPref;
  screenshots: boolean;
  ephemeralDownload: boolean;
  otherScreenshots: boolean;
  otherEphemeralDownload: boolean;
} {
  const mine = entry?.mine ?? DEFAULT_PRIVACY;
  const peers = entry?.peers ?? {};
  const list = others.map((p) => p.toLowerCase()).filter(Boolean);
  const otherScreenshots = list.length > 0 && list.every((p) => Boolean(peers[p]?.screenshots));
  const otherEphemeralDownload = list.length > 0 && list.every((p) => Boolean(peers[p]?.ephemeralDownload));
  return {
    mine,
    screenshots: Boolean(mine.screenshots && otherScreenshots),
    ephemeralDownload: Boolean(mine.ephemeralDownload && otherEphemeralDownload),
    otherScreenshots,
    otherEphemeralDownload,
  };
}

export const FX = [
  'wizz', 'confetti', 'hearts', 'disco', 'boom', 'knock', 'kiss', 'laugh',
  'smash', 'idea', 'peek', 'ufo', 'splash', 'bow', 'dance',
] as const;
export type Fx = (typeof FX)[number];

/** Texte de repli lu par les applis qui ne connaissent pas les effets (§3.2). */
export const FX_FALLBACK: Record<Fx, string> = {
  wizz: '⚡ Wizz !', confetti: '🎉 Confettis !', hearts: '💕 Des cœurs !', disco: '🪩 Disco !',
  boom: '💥 Boum !', knock: '✊ Toc toc !', kiss: '😘 Bisou !', laugh: '😂 Mort de rire !',
  smash: '🔨 Bam !', idea: '💡 Idée !', peek: '👀 Coucou !', ufo: '🛸 OVNI !', splash: '💦 Splash !',
  bow: '🙇 Révérence !', dance: 'On danse !',
};

/** Réactions acceptées aussi par undr (sa liste blanche) : on s'y limite pour rester compatible. */
export const REACTIONS = ['🔥', '💀', '😭', '🫶', '👀'] as const;

/** Durées d'éphémère acceptées (secondes après lecture). */
export const TTLS = [0, 60, 300] as const;
export type Ttl = (typeof TTLS)[number];

/** Marque posée dans nos rumeurs (chiffrées) : l'autre côté sait qu'il parle à Glimium. */
export const CLIENT_TAG = ['client', 'glimium'] as const;

/**
 * Groupes (§5.1 du protocole) : une rumeur de groupe porte un tag `p` par membre — rien de
 * plus, c'est du NIP-17 pur. Le groupe *est* l'ensemble des clés (expéditeur + tags `p`) ;
 * son nom vient du dernier tag `subject` vu sur une rumeur de cet ensemble. Ajouter ou
 * retirer quelqu'un change l'ensemble, donc change de conversation (comme le veut NIP-17) —
 * pas de message « membres » séparé à maintenir. `GROUP_PREFIX` distingue, côté appli, une
 * clé de fil "peer" normale (une clé publique) d'une clé de fil de groupe, dans les mêmes
 * Record<string, …> partout.
 */
export const GROUP_PREFIX = 'g:';
export const SUBJECT_TAG = 'subject';

/**
 * Extension locale §5.2 (au-dessus de NIP-17, toujours chiffrée, sans relais particulier) :
 * un groupe « logique » garde un identifiant stable (`gid`) même quand son ensemble de
 * membres change en dessous — chaque changement de membres crée un nouveau fil NIP-17
 * (nouveau `groupKeyOf`), mais toutes ses rumeurs portent le même tag `gid`, ce qui permet
 * à l'appli de les présenter comme UNE seule conversation continue (« chapitres »).
 * Les messages de contrôle (kind GROUP_CONTROL) propagent les changements de membres/admins/
 * sujets ; ils sont gift-wrap comme n'importe quelle rumeur, donc toujours chiffrés de bout
 * en bout — seuls les membres du nouveau chapitre peuvent les lire.
 */
export const GID_TAG = 'gid';
/** Tag de sujet (fil façon forum) sur un message texte normal — réutilise le tag standard `t`. */
export const TOPIC_TAG = 't';

export type GroupControlAction = 'add-member' | 'remove-member' | 'set-admin' | 'unset-admin' | 'create-topic' | 'set-picture' | 'join-request';

export interface GroupControl {
  action: GroupControlAction;
  gid: string;
  /** Membres actuels (après l'action), moi compris — présent pour add/remove-member. */
  members?: string[];
  name?: string;
  /** Photo de profil du groupe (data URL compressée ou URL https). */
  picture?: string;
  /** Pubkey ciblée par set-admin/unset-admin. */
  pubkey?: string;
  topic?: string;
  /** Secret d'invitation (join-request uniquement) — voir core/chat/invite.ts. */
  secret?: string;
}

export function isGroupControlAction(v: unknown): v is GroupControlAction {
  return (
    v === 'add-member' ||
    v === 'remove-member' ||
    v === 'set-admin' ||
    v === 'unset-admin' ||
    v === 'create-topic' ||
    v === 'set-picture' ||
    v === 'join-request'
  );
}

export interface Rumor {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
}

export type ChatType =
  | 'text' | 'effect' | 'file' | 'reaction' | 'delete' | 'profile' | 'seen' | 'typing'
  | 'inline-file' | 'inline-part' | 'call-offer' | 'call-answer' | 'call-ice' | 'call-end' | 'relay-offer'
  | 'group-control'
  | 'privacy-pref'
  | 'ignored' | 'unknown';

export interface Classified {
  type: ChatType;
  display: 'bubble' | 'line' | 'none';
  legacy: boolean;
  ttl: number;
  fx?: Fx;
  emoji?: string;
  targets?: string[];
  /** Nom de groupe porté par cette rumeur (tag `subject`), quel que soit son type (§5.1). */
  subject?: string;
  /** Identifiant de groupe logique (tag `gid`, §5.2), quel que soit le type. */
  gid?: string;
  /** Sujet façon forum (tag `t`) porté par un message texte normal. */
  topic?: string;
  /** Contenu décodé d'un message de contrôle de groupe (type === 'group-control'). */
  control?: GroupControl;
  /** Préférences de confidentialité (type === 'privacy-pref'). */
  privacy?: PrivacyPref;
}

const HEX32 = /^[0-9a-f]{64}$/;
const tag = (r: Pick<Rumor, 'tags'>, name: string) => r.tags.find((t) => t[0] === name)?.[1];
const targetsOf = (r: Pick<Rumor, 'tags'>) => r.tags.filter((t) => t[0] === 'e' && HEX32.test(t[1] || '')).map((t) => t[1]);
const ttlOf = (r: Pick<Rumor, 'tags'>) => {
  const v = Number(tag(r, 'ttl'));
  return v === 60 || v === 300 ? v : 0;
};

const LEGACY: Record<string, ChatType> = {
  msg: 'text', seen: 'seen', type: 'typing', del: 'delete', react: 'reaction', fx: 'effect',
  file: 'inline-file', part: 'inline-part', face: 'profile',
  offer: 'ignored', answer: 'ignored', ice: 'ignored', hang: 'ignored', call: 'ignored', talk: 'ignored',
};
const BY_KIND: Record<number, ChatType> = {
  [KIND.FILE]: 'file', [KIND.REACTION]: 'reaction', [KIND.DELETE]: 'delete', [KIND.PROFILE]: 'profile',
  [KIND.SEEN]: 'seen', [KIND.TYPING]: 'typing', [KIND.INLINE_FILE]: 'inline-file', [KIND.INLINE_PART]: 'inline-part',
  [KIND.CALL_OFFER]: 'call-offer', [KIND.CALL_ANSWER]: 'call-answer', [KIND.CALL_ICE]: 'call-ice', [KIND.CALL_END]: 'call-end',
  [KIND.RELAY_OFFER]: 'relay-offer',
  [KIND.GROUP_CONTROL]: 'group-control',
  [KIND.PRIVACY_PREF]: 'privacy-pref',
};

export function isFx(v: unknown): v is Fx {
  return typeof v === 'string' && (FX as readonly string[]).includes(v);
}

/** Que faire de cette rumeur ? Mêmes règles que la référence (§3). */
export function classify(r: Pick<Rumor, 'kind' | 'tags' | 'content'>): Classified {
  const out: Classified = { type: 'unknown', display: 'none', legacy: false, ttl: 0 };
  const subject = tag(r, SUBJECT_TAG);
  if (subject) out.subject = subject;
  const gid = tag(r, GID_TAG);
  if (gid) out.gid = gid;
  const topic = tag(r, TOPIC_TAG);
  if (topic) out.topic = topic;
  if (r.kind === KIND.TEXT) {
    const mark = tag(r, 'berid');
    if (mark !== undefined) {
      out.legacy = true;
      out.type = LEGACY[mark] ?? 'unknown';
    } else {
      out.type = tag(r, 'fx') ? 'effect' : 'text';
    }
  } else {
    out.type = BY_KIND[r.kind] ?? 'unknown';
  }
  if (out.type === 'group-control') {
    try {
      const parsed = JSON.parse(r.content) as Partial<GroupControl>;
      if (isGroupControlAction(parsed.action) && typeof parsed.gid === 'string' && parsed.gid) {
        out.control = parsed as GroupControl;
      } else {
        return { ...out, type: 'unknown', display: 'none' };
      }
    } catch {
      return { ...out, type: 'unknown', display: 'none' };
    }
  }
  if (out.type === 'privacy-pref') {
    try {
      const parsed = JSON.parse(r.content) as Partial<PrivacyPref>;
      if (typeof parsed.screenshots === 'boolean' && typeof parsed.ephemeralDownload === 'boolean') {
        out.privacy = { screenshots: parsed.screenshots, ephemeralDownload: parsed.ephemeralDownload };
      } else {
        return { ...out, type: 'unknown', display: 'none' };
      }
    } catch {
      return { ...out, type: 'unknown', display: 'none' };
    }
  }
  out.ttl = ttlOf(r);
  if (out.type === 'text') out.display = r.content.trim() ? 'bubble' : 'none';
  if (out.type === 'file') out.display = 'bubble';
  if (out.type === 'effect') {
    const fx = tag(r, 'fx');
    if (!isFx(fx)) return { ...out, type: 'unknown', display: 'none' };
    out.fx = fx;
    out.display = 'line';
  }
  if (out.type === 'reaction') {
    out.emoji = out.legacy ? tag(r, 'emoji') || '' : r.content;
    if (!out.emoji || [...out.emoji].length > 8) return { ...out, type: 'unknown', display: 'none' };
  }
  if (out.type === 'seen' || out.type === 'delete' || out.type === 'reaction') out.targets = targetsOf(r);
  return out;
}

export function isGlimiumRumor(r: Pick<Rumor, 'tags'>): boolean {
  return r.tags.some((t) => t[0] === CLIENT_TAG[0] && t[1] === CLIENT_TAG[1]);
}

/** Tous les destinataires `p` d'une rumeur (ses membres, hors expéditeur). */
export function pTagsOf(r: Pick<Rumor, 'tags'>): string[] {
  return r.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]);
}

/** Clé de fil canonique d'un groupe : l'ensemble trié des membres (expéditeur compris) — §5.1. */
export function groupKeyOf(members: string[]): string {
  return GROUP_PREFIX + [...new Set(members)].sort().join(',');
}
