// Sécurité du contenu : marquage sensible (NIP-36 / NIP-32), signalements (NIP-56)
// et décision de blocage automatique par confiance. Module pur, sans état global.
import type { EventTemplate } from 'nostr-tools/pure';

export type Category = 'csam' | 'gore' | 'illegal' | 'nudity' | 'spam' | 'harass' | 'other';
export type Sensitive = 'nsfw' | 'gore';

/** Catégories qui bannissent la personne, pas seulement le contenu. */
export const SEVERE: ReadonlySet<Category> = new Set(['csam', 'gore', 'illegal']);
export const REPORT_NS = 'social.glimium.report';

/** Type NIP-56 publié pour chaque catégorie (le détail part dans un label NIP-32). */
const NIP56_OF: Record<Category, string> = {
  csam: 'illegal',
  gore: 'other',
  illegal: 'illegal',
  nudity: 'nudity',
  spam: 'spam',
  harass: 'profanity',
  other: 'other',
};

const NIP56_TO: Record<string, Category> = {
  nudity: 'nudity',
  illegal: 'illegal',
  spam: 'spam',
  malware: 'spam',
  impersonation: 'spam',
  profanity: 'harass',
  other: 'other',
};

/** Labels NIP-32 reconnus (les nôtres et ceux d’autres modérateurs Nostr). */
const LABEL_TO: Record<string, Category> = {
  csam: 'csam',
  'child-abuse': 'csam',
  cp: 'csam',
  pedo: 'csam',
  gore: 'gore',
  nsfl: 'gore',
  violence: 'gore',
  illegal: 'illegal',
  crime: 'illegal',
  terrorism: 'illegal',
  nudity: 'nudity',
  nsfw: 'nudity',
  porn: 'nudity',
  sexual: 'nudity',
  spam: 'spam',
  spam_bot: 'spam',
  malware: 'spam',
  scam: 'spam',
  harass: 'harass',
  harassment: 'harass',
  toxic: 'harass',
  hate: 'harass',
};

const NSFW_WORDS = ['nsfw', 'porn', 'porno', 'nude', 'nudes', 'nudity', 'xxx', 'sex', 'hentai', 'onlyfans', 'boobs', 'lewd', 'r18', 'adult', '18plus'];
const GORE_WORDS = ['gore', 'nsfl', 'blood', 'snuff', 'death', 'violence', 'graphic'];

function word(set: string[], w: string): boolean {
  return set.includes(w.toLowerCase().replace(/^#/, '').replace(/[^a-z0-9+]/g, ''));
}

/**
 * Le contenu se déclare-t-il sensible ? (avertissement NIP-36, auto-label NIP-32,
 * hashtags). Retourne 'gore' si c’est de la violence, sinon 'nsfw', sinon null.
 */
export function sensitiveOf(tags: string[][], content = ''): Sensitive | null {
  let hit: Sensitive | null = null;
  const mark = (s: Sensitive) => {
    if (s === 'gore' || !hit) hit = s;
  };
  for (const t of tags) {
    const [k, v = ''] = t;
    if (k === 'content-warning') {
      const reason = v.toLowerCase();
      mark(GORE_WORDS.some((g) => reason.includes(g)) ? 'gore' : 'nsfw');
    } else if (k === 't') {
      if (word(GORE_WORDS, v)) mark('gore');
      else if (word(NSFW_WORDS, v)) mark('nsfw');
    } else if (k === 'l') {
      const c = LABEL_TO[v.toLowerCase()];
      if (c === 'gore') mark('gore');
      else if (c === 'nudity') mark('nsfw');
    } else if (k === 'L' && v.toLowerCase() === 'content-warning') {
      mark('nsfw');
    }
  }
  for (const m of content.matchAll(/(?:^|\s)#([\p{L}\p{N}_+]{2,24})/gu)) {
    if (word(GORE_WORDS, m[1])) mark('gore');
    else if (word(NSFW_WORDS, m[1])) mark('nsfw');
  }
  return hit;
}

export interface Report {
  id: string;
  reporter: string;
  created_at: number;
  category: Category;
  pubkeys: string[];
  events: string[];
}

interface Signed {
  id: string;
  kind: number;
  pubkey: string;
  created_at: number;
  tags: string[][];
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Lit un signalement NIP-56 (1984) ou un label de modération NIP-32 (1985). */
export function parseReport(ev: Signed): Report | null {
  if (ev.kind !== 1984 && ev.kind !== 1985) return null;
  let category: Category | null = null;
  // Label précis d’abord (le nôtre ou celui d’un modérateur).
  for (const t of ev.tags) {
    if (t[0] !== 'l' || !t[1]) continue;
    const c = LABEL_TO[t[1].toLowerCase()];
    if (c && (!category || rank(c) < rank(category))) category = c;
  }
  if (!category && ev.kind === 1984) {
    for (const t of ev.tags) {
      if ((t[0] === 'p' || t[0] === 'e') && t[2]) {
        const c = NIP56_TO[t[2].toLowerCase()];
        if (c && (!category || rank(c) < rank(category))) category = c;
      }
    }
  }
  if (!category) return null;
  const pubkeys = [...new Set(ev.tags.filter((t) => t[0] === 'p' && HEX64.test(t[1] ?? '')).map((t) => t[1]))];
  const events = [...new Set(ev.tags.filter((t) => t[0] === 'e' && HEX64.test(t[1] ?? '')).map((t) => t[1]))];
  if (!pubkeys.length && !events.length) return null;
  return { id: ev.id, reporter: ev.pubkey, created_at: ev.created_at, category, pubkeys, events };
}

const ORDER: Category[] = ['csam', 'gore', 'illegal', 'spam', 'harass', 'nudity', 'other'];
function rank(c: Category): number {
  return ORDER.indexOf(c);
}

/**
 * Signalement NIP-56 à publier. Pour un message privé on ne met jamais l’id
 * du message (il n’est pas public) : seulement la personne.
 */
export function buildReport(opts: { pubkey: string; eventId?: string; category: Category; now?: number }): EventTemplate {
  const type = NIP56_OF[opts.category];
  const tags: string[][] = [['p', opts.pubkey, type]];
  if (opts.eventId) tags.push(['e', opts.eventId, type]);
  tags.push(['L', REPORT_NS], ['l', opts.category, REPORT_NS], ['client', 'glimium']);
  return { kind: 1984, created_at: opts.now ?? Math.floor(Date.now() / 1000), tags, content: '' };
}

export type Action = 'ban' | 'hide' | 'sensitive';

export interface Verdict {
  target: string;
  on: 'pubkey' | 'event';
  action: Action;
  category: Category;
  reporters: string[];
}

/**
 * Poids d’un signalement selon qui l’a fait :
 *  modérateur de confiance = 3 (moi : effet immédiat), quelqu’un que je suis = 2,
 *  ami d’ami = 1, inconnu = 0 (un inconnu ne peut faire bannir personne,
 *  sinon n’importe qui créerait 50 comptes pour faire taire quelqu’un).
 */
export function weightOf(trust: number, moderator: boolean): number {
  if (moderator || trust === 0) return 3;
  if (trust === 1) return 2;
  if (trust === 2) return 1;
  return 0;
}

/** Seuils : grave = 1 personne suivie ; spam/harcèlement = 2 ; nudité = flou. */
export function thresholdOf(c: Category, on: 'pubkey' | 'event'): { need: number; action: Action } | null {
  if (SEVERE.has(c)) return { need: 2, action: on === 'pubkey' ? 'ban' : 'hide' };
  if (c === 'spam' || c === 'harass') return { need: 4, action: on === 'pubkey' ? 'ban' : 'hide' };
  if (c === 'nudity') return { need: on === 'event' ? 1 : 3, action: 'sensitive' };
  if (c === 'other') return { need: 4, action: 'hide' };
  return null;
}

/** Compte les signalements de confiance et dit quand agir. Une voix par personne. */
export class ReportTally {
  private votes = new Map<string, Map<string, number>>(); // key → reporter → poids
  private fired = new Set<string>();
  private seen = new Set<string>();

  private self: string | null;

  constructor(self: string | null = null) {
    this.self = self;
  }

  add(r: Report, trust: (pk: string) => number, isModerator: (pk: string) => boolean): Verdict[] {
    if (this.seen.has(r.id)) return [];
    this.seen.add(r.id);
    const w = r.reporter === this.self ? 99 : weightOf(trust(r.reporter), isModerator(r.reporter));
    if (w <= 0) return [];
    const out: Verdict[] = [];
    const tally = (target: string, on: 'pubkey' | 'event') => {
      if (target === r.reporter || (on === 'pubkey' && target === this.self)) return;
      // On ne bannit pas quelqu’un que je suis sur la parole d’autrui (sauf si c’est moi qui signale).
      // Exception : un modérateur de confiance pour un contenu grave.
      const modSevere = isModerator(r.reporter) && SEVERE.has(r.category);
      if (on === 'pubkey' && r.reporter !== this.self && trust(target) <= 1 && !modSevere) return;
      const rule = thresholdOf(r.category, on);
      if (!rule) return;
      const key = `${on}:${target}:${r.category}`;
      let m = this.votes.get(key);
      if (!m) this.votes.set(key, (m = new Map()));
      m.set(r.reporter, Math.max(m.get(r.reporter) ?? 0, w));
      let sum = 0;
      for (const v of m.values()) sum += v;
      if (sum >= rule.need && !this.fired.has(key)) {
        this.fired.add(key);
        out.push({ target, on, action: rule.action, category: r.category, reporters: [...m.keys()] });
      }
    };
    for (const p of r.pubkeys) {
      // Un signalement visant une publication précise ne vise la personne que s’il est grave.
      if (r.events.length && !SEVERE.has(r.category) && r.category !== 'spam') continue;
      tally(p, 'pubkey');
    }
    for (const e of r.events) tally(e, 'event');
    return out;
  }
}
