/**
 * Mode discret : cacher un court message secret dans une conversation banale (stéganographie).
 *
 * Principe (voir docs/GLIMIUM-PROTOCOLE.md § Mode discret) :
 *  1. Le secret est d'abord CHIFFRÉ avec une clé tirée d'une phrase secrète partagée
 *     (scrypt → flux HMAC-SHA256 + étiquette HMAC tronquée). Le résultat ressemble à du hasard.
 *  2. Ces octets sont vus comme un grand nombre, écrit en « base mixte » dans les choix
 *     d'une grammaire de phrases ordinaires (quel modèle de phrase, quel plat, quel lieu…).
 *  3. Le destinataire relit les choix, reconstruit le nombre, vérifie l'étiquette et déchiffre.
 *
 * L'algorithme est public, et c'est voulu : la sécurité vient de la phrase secrète.
 * Sans elle, relire les choix d'une conversation donne des octets aléatoires — exactement
 * ce qu'on obtient aussi sur une conversation qui ne cache rien.
 */
import { scryptAsync } from '@noble/hashes/scrypt';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha2';
import { hkdf } from '@noble/hashes/hkdf';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { nip44 } from 'nostr-tools';

export type CoverLang = 'fr' | 'en';
/** « discussion » : petites phrases de chat ; « roman » : un récit suivi, avec personnage et dialogues. */
export type CoverStyle = 'chat' | 'roman';

import { FR, EN, ROMAN_FR, ROMAN_EN, type Grammar, type Part, type Story } from './discret-grammar';
import { DICT } from './discret-dict';

export const GRAMMARS: Record<CoverLang, Grammar> = { fr: FR, en: EN };

/** Toute grammaire vue comme un récit : un choix de variante, une ouverture éventuelle, puis le corps. */
const SHAPES: Record<CoverStyle, Record<CoverLang, Story>> = {
  chat: { fr: [{ intro: [], body: FR }], en: [{ intro: [], body: EN }] },
  roman: { fr: ROMAN_FR, en: ROMAN_EN },
};
const ALL_SHAPES: Story[] = [SHAPES.chat.fr, SHAPES.chat.en, SHAPES.roman.fr, SHAPES.roman.en];

/* ───────────────────────── Compactage du secret ─────────────────────────
 * Le secret est découpé en mots et en caractères, puis écrit avec un code préfixe :
 *   0  + 8 bits   un des 256 mots les plus courants du dictionnaire
 *   10 + 12 bits  un des 4 096 mots suivants
 *   110 + n×6 bits  une suite de caractères (62 symboles, 62 = majuscule suivante, 63 = fin de suite)
 *   1110          fin du secret
 *   1111          le mot suivant prend une majuscule initiale
 * Une espace unique entre deux mots du dictionnaire est implicite.
 * Si un caractère n'a pas de code (émoji, alphabet non latin…), on garde l'UTF-8 brut.
 */

const CHARSET = " abcdefghijklmnopqrstuvwxyz0123456789.,'?!-:éèêàâçùûôîïëœ()@/\n";
const C_SHIFT = 62;
const C_END = 63;
const WORD_ID = new Map(DICT.map((w, i) => [w, i] as const));
export const MAX_SECRET = 127; // octets compressés (≈ 120 caractères de texte courant)

class Bits {
  bits: number[] = [];
  put(v: number, n: number) {
    for (let i = n - 1; i >= 0; i--) this.bits.push((v >> i) & 1);
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    this.bits.forEach((b, i) => (out[i >> 3]! |= b << (7 - (i & 7))));
    return out;
  }
}

class Reader {
  i = 0;
  private b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }
  get(n: number): number | null {
    let v = 0;
    for (let k = 0; k < n; k++) {
      const byte = this.b[this.i >> 3];
      if (byte === undefined) return null;
      v = (v << 1) | ((byte >> (7 - (this.i & 7))) & 1);
      this.i++;
    }
    return v;
  }
}

function dictWord(tok: string): { id: number; cap: boolean } | null {
  if (!/^\p{L}+$/u.test(tok)) return null;
  const low = tok.toLowerCase();
  const id = WORD_ID.get(low);
  if (id === undefined) return null;
  if (tok === low) return { id, cap: false };
  if (tok === low.charAt(0).toUpperCase() + low.slice(1)) return { id, cap: true };
  return null;
}

function charCodes(ch: string): number[] | null {
  const i = CHARSET.indexOf(ch);
  if (i >= 0) return [i];
  const low = ch.toLowerCase();
  const j = CHARSET.indexOf(low);
  if (j >= 0 && low !== ch && low.toUpperCase() === ch) return [C_SHIFT, j];
  return null;
}

function packDict(s: string): Uint8Array | null {
  const toks = s.match(/\p{L}+|[^\p{L}]/gu) ?? [];
  const w = new Bits();
  let inRun = false;
  let lastWord = false;
  const closeRun = () => {
    if (inRun) w.put(C_END, 6);
    inRun = false;
  };
  const putChars = (str: string): boolean => {
    for (const ch of str) {
      const codes = charCodes(ch);
      if (!codes) return false;
      if (!inRun) w.put(0b110, 3);
      inRun = true;
      for (const c of codes) w.put(c, 6);
    }
    lastWord = false;
    return true;
  };
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k]!;
    const dw = dictWord(tok);
    if (dw) {
      closeRun();
      if (dw.cap) w.put(0b1111, 4);
      if (dw.id < 256) w.put(dw.id, 9);
      else w.put((0b10 << 12) | (dw.id - 256), 14);
      lastWord = true;
      continue;
    }
    // Espace entre deux mots du dictionnaire : implicite.
    if (tok === ' ' && lastWord && k + 1 < toks.length && dictWord(toks[k + 1]!)) continue;
    if (!putChars(tok)) return null;
  }
  closeRun();
  w.put(0b1110, 4);
  return w.bytes();
}

function unpackDict(b: Uint8Array): string | null {
  const r = new Reader(b);
  let out = '';
  let lastWord = false;
  let cap = false;
  for (;;) {
    const b0 = r.get(1);
    if (b0 === null) return null;
    let id: number | null = null;
    if (b0 === 0) id = r.get(8);
    else {
      const b1 = r.get(1);
      if (b1 === 0) {
        const v = r.get(12);
        id = v === null ? null : v + 256;
      } else {
        const b2 = r.get(1);
        if (b2 === 0) {
          // suite de caractères
          let shift = false;
          for (;;) {
            const c = r.get(6);
            if (c === null) return null;
            if (c === C_END) break;
            if (c === C_SHIFT) {
              shift = true;
              continue;
            }
            const ch = CHARSET[c];
            if (ch === undefined) return null;
            out += shift ? ch.toUpperCase() : ch;
            shift = false;
          }
          lastWord = false;
          continue;
        }
        const b3 = r.get(1);
        if (b3 === null) return null;
        if (b3 === 0) return cap ? null : out; // fin
        cap = true;
        continue;
      }
    }
    if (id === null || id >= DICT.length) return null;
    const word = DICT[id]!;
    out += (lastWord ? ' ' : '') + (cap ? word.charAt(0).toUpperCase() + word.slice(1) : word);
    cap = false;
    lastWord = true;
  }
}

/** En-tête (1 octet) : bit 7 = 1 → corps compressé, 0 → UTF-8 brut ; bits 0–6 = nombre d'octets du corps. */
function encodeBody(secret: string): Uint8Array {
  const s = secret.replace(/[’‘]/g, "'").normalize('NFC');
  const packed = packDict(s);
  if (packed && packed.length <= MAX_SECRET) return concat(Uint8Array.of(0x80 | packed.length), packed);
  const raw = utf8ToBytes(s);
  if (raw.length > MAX_SECRET) throw new Error('discret:too-long');
  return concat(Uint8Array.of(raw.length), raw);
}

function bodyLen(header: number): number {
  return header & 0x7f;
}

function decodeBody(header: number, body: Uint8Array): string | null {
  if (header & 0x80) return unpackDict(body);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return null;
  }
}

/* ───────────────────────── Chiffrement ───────────────────────── */

const SALT = utf8ToBytes('glimium-discret-v1');
const keyCache = new Map<string, Promise<{ enc: Uint8Array; mac: Uint8Array }>>();

/**
 * Une clé discrète : soit une phrase secrète convenue de vive voix (texte),
 * soit des octets secrets partagés (par défaut : la clé de conversation NIP-44 des deux comptes).
 */
export type DiscretKey = string | Uint8Array;

/** Clés tirées de la clé discrète (mises en cache le temps de la session). */
export function deriveKeys(key: DiscretKey) {
  const id = typeof key === 'string' ? `p:${key.normalize('NFC').trim()}` : `c:${bytesToHex(key)}`;
  let p = keyCache.get(id);
  if (!p) {
    p =
      typeof key === 'string'
        ? scryptAsync(utf8ToBytes(key.normalize('NFC').trim()), SALT, { N: 1 << 14, r: 8, p: 1, dkLen: 64 }).then((k) => ({ enc: k.slice(0, 32), mac: k.slice(32) }))
        : Promise.resolve(hkdf(sha256, key, SALT, utf8ToBytes('conversation'), 64)).then((k) => ({ enc: k.slice(0, 32), mac: k.slice(32) }));
    keyCache.set(id, p);
  }
  return p;
}

/** Clé discrète par défaut d'une conversation : la même des deux côtés (ECDH NIP-44). */
export function conversationKey(sk: Uint8Array, peer: string): Uint8Array {
  return nip44.getConversationKey(sk, peer);
}

const hasKey = (k: DiscretKey) => (typeof k === 'string' ? !!k.trim() : k.length >= 16);

function keystream(key: Uint8Array, nonce: Uint8Array, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let block = 0, off = 0; off < len; block++) {
    const ctr = new Uint8Array(8);
    new DataView(ctr.buffer).setUint32(4, block);
    const ks = hmac(sha256, key, concat(nonce, ctr));
    out.set(ks.subarray(0, Math.min(32, len - off)), off);
    off += 32;
  }
  return out;
}

/** Vecteur synthétique (SIV) : sert à la fois de nonce et d'étiquette d'intégrité. */
function sivOf(mac: Uint8Array, plain: Uint8Array): Uint8Array {
  return hmac(sha256, mac, concat(utf8ToBytes('gd2'), plain)).subarray(0, 4);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const SIV = 4;
const HEAD = SIV + 2; // vecteur synthétique · sel aléatoire chiffré · en-tête chiffré

/* ───────────────────────── Base mixte ───────────────────────── */

function toBig(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]!);
  return n; // petit-boutiste : les premiers octets sont dans les chiffres de poids faible
}

function fromBig(n: bigint, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = Number((n >> BigInt(8 * i)) & 0xffn);
  return out;
}

function randInt(r: number): number {
  const lim = Math.floor(0x100000000 / r) * r;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < lim) return buf[0]! % r;
  }
}

export function render(shape: Story | Grammar, N: bigint, limit: bigint): string[] {
  const story: Story = isStory(shape) ? shape : [{ intro: [], body: shape }];
  let P = 1n;
  const pick = (r: number) => {
    const R = BigInt(r);
    const d = P < limit ? Number((N / P) % R) : randInt(r);
    P *= R;
    return d;
  };
  const say = (tpl: readonly Part[]) => {
    let s = '';
    for (const part of tpl) s += typeof part === 'string' ? part : part[pick(part.length)];
    return s;
  };
  const out: string[] = [];
  const v = story[pick(story.length)]!;
  if (v.intro.length) out.push(say(v.intro[pick(v.intro.length)]!));
  while (P < limit) out.push(say(v.body[pick(v.body.length)]!));
  return out;
}

function isStory(x: Story | Grammar): x is Story {
  return x.length > 0 && !Array.isArray(x[0]) && typeof x[0] === 'object' && 'body' in (x[0] as object);
}

/** Met un récit en paragraphes de 2 à 5 phrases (la mise en page ne porte aucune information). */
export function formatStory(sentences: string[]): string {
  const paras: string[] = [];
  let cur: string[] = [];
  let room = 2 + randInt(4);
  const flush = () => {
    if (cur.length) paras.push(cur.join(' '));
    cur = [];
    room = 2 + randInt(4);
  };
  for (const s of sentences) {
    // Une réplique de dialogue forme son propre paragraphe, comme dans un livre.
    if (s.startsWith('— ') || s.startsWith('"')) {
      flush();
      paras.push(s);
      continue;
    }
    cur.push(s);
    if (cur.length >= room) flush();
  }
  flush();
  return paras.join('\n\n');
}

/* ───────────────────────── Relecture ───────────────────────── */

export function normalizeCover(text: string): string {
  return text
    .replace(/[’‘]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/\.\.\./g, '…')
    .replace(/[\s  ]+/gu, ' ')
    .trim();
}

/** Toutes les lectures possibles d'un texte en (chiffre, base), dans l'ordre d'écriture. */
export function* parses(g: Grammar, text: string, start = 0): Generator<[number, number][]> {
  const dead = new Set<number>();
  function* sentence(tpl: readonly Part[], i: number, pos: number, acc: [number, number][]): Generator<[[number, number][], number]> {
    if (i === tpl.length) {
      yield [acc, pos];
      return;
    }
    const part = tpl[i]!;
    if (typeof part === 'string') {
      if (text.startsWith(part, pos)) yield* sentence(tpl, i + 1, pos + part.length, acc);
      return;
    }
    for (let k = 0; k < part.length; k++) {
      const opt = part[k]!;
      if (text.startsWith(opt, pos)) yield* sentence(tpl, i + 1, pos + opt.length, [...acc, [k, part.length]]);
    }
  }
  function* from(pos: number): Generator<[number, number][]> {
    if (pos >= text.length) {
      yield [];
      return;
    }
    if (dead.has(pos)) return;
    let any = false;
    for (let t = 0; t < g.length; t++) {
      for (const [digits, end] of sentence(g[t]!, 0, pos, [])) {
        const next = text[end] === ' ' ? end + 1 : end;
        if (next !== text.length && next === end) continue; // une phrase doit être suivie d'un espace
        for (const rest of from(next)) {
          any = true;
          yield [[t, g.length], ...digits, ...rest];
        }
      }
    }
    if (!any) dead.add(pos);
  }
  yield* from(start);
}

/** Lectures d'un texte selon un récit (variante, ouverture, corps). */
function* storyParses(story: Story, text: string): Generator<[number, number][]> {
  for (let v = 0; v < story.length; v++) {
    const { intro, body } = story[v]!;
    const head: [number, number] = [v, story.length];
    if (!intro.length) {
      for (const rest of parses(body, text, 0)) yield [head, ...rest];
      continue;
    }
    for (let t = 0; t < intro.length; t++) {
      for (const [digits, end] of sentenceAt(intro[t]!, text, 0)) {
        const next = text[end] === ' ' ? end + 1 : end;
        if (next !== text.length && next === end) continue;
        for (const rest of parses(body, text, next)) yield [head, [t, intro.length], ...digits, ...rest];
      }
    }
  }
}

/** Correspondances d'un modèle de phrase à la position donnée. */
function* sentenceAt(tpl: readonly Part[], text: string, pos: number, i = 0, acc: [number, number][] = []): Generator<[[number, number][], number]> {
  if (i === tpl.length) {
    yield [acc, pos];
    return;
  }
  const part = tpl[i]!;
  if (typeof part === 'string') {
    if (text.startsWith(part, pos)) yield* sentenceAt(tpl, text, pos + part.length, i + 1, acc);
    return;
  }
  for (let k = 0; k < part.length; k++) {
    const opt = part[k]!;
    if (text.startsWith(opt, pos)) yield* sentenceAt(tpl, text, pos + opt.length, i + 1, [...acc, [k, part.length]]);
  }
}

/* ───────────────────────── API ───────────────────────── */

/** Cache `secret` dans une suite de phrases banales. Lève `discret:too-long` au-delà de MAX_SECRET. */
export async function hideMessage(secret: string, passphrase: DiscretKey, lang: CoverLang = 'fr', style: CoverStyle = 'chat'): Promise<string> {
  const parts = await hideMessageParts(secret, passphrase, lang, style);
  return style === 'roman' ? formatStory(parts) : parts.join(' ');
}

/** Comme `hideMessage`, mais phrase par phrase : on peut les envoyer en plusieurs messages. */
export async function hideMessageParts(secret: string, passphrase: DiscretKey, lang: CoverLang = 'fr', style: CoverStyle = 'chat'): Promise<string[]> {
  if (!hasKey(passphrase)) throw new Error('discret:no-key');
  const { enc, mac } = await deriveKeys(passphrase);
  // Un octet de sel aléatoire : deux envois du même secret donnent deux textes différents.
  const salt = new Uint8Array(1);
  crypto.getRandomValues(salt);
  const plain = concat(salt, encodeBody(secret));
  const siv = sivOf(mac, plain);
  const ks = keystream(enc, siv, plain.length);
  const payload = concat(siv, plain.map((b, i) => b ^ ks[i]!));
  return render(SHAPES[style][lang], toBig(payload), 1n << BigInt(8 * payload.length));
}

/**
 * Retrouve le secret caché dans `text`, ou `null` (pas de message caché, mauvaise phrase
 * secrète, ou texte modifié). Ne lève jamais d'erreur sur un texte quelconque.
 */
export async function revealMessage(text: string, passphrase: DiscretKey): Promise<string | null> {
  if (!hasKey(passphrase)) return null;
  const norm = normalizeCover(text);
  if (norm.length < 20 || norm.length > 40000) return null;
  const { enc, mac } = await deriveKeys(passphrase);
  for (const shape of ALL_SHAPES) {
    let tries = 0;
    for (const digits of storyParses(shape, norm)) {
      if (++tries > 64) break;
      // L'encodeur écrit les chiffres de N tant que le produit des bases P reste < 2^bits(charge utile),
      // puis tire les suivants au hasard. N vaut donc la somme des chiffres lus jusqu'à ce point de
      // bascule, qu'on retrouve en essayant chaque coupure compatible avec la longueur annoncée.
      let N = 0n;
      let P = 1n;
      for (const [d, r] of digits) {
        const prevP = P;
        N += BigInt(d) * P;
        P *= BigInt(r);
        if (P < 1n << BigInt(8 * HEAD)) continue;
        const head = fromBig(N, HEAD);
        const siv = head.subarray(0, SIV);
        const header = head[SIV + 1]! ^ keystream(enc, siv, 2)[1]!;
        const total = HEAD + bodyLen(header);
        const lim = 1n << BigInt(8 * total);
        if (!(prevP < lim && lim <= P) || N >= lim) continue;
        const all = fromBig(N, total);
        const ct = all.subarray(SIV);
        const ks = keystream(enc, siv, ct.length);
        const plain = ct.map((b, i) => b ^ ks[i]!);
        if (!sivOf(mac, plain).every((b, i) => b === siv[i])) continue;
        const out = decodeBody(plain[1]!, plain.subarray(2));
        if (out !== null) return out;
      }
    }
  }
  return null;
}

/** Nombre de phrases de couverture qu'il faudra environ pour ce secret (affichage). */
export function estimateSentences(secret: string, lang: CoverLang = 'fr', style: CoverStyle = 'chat'): number {
  let bytes: number;
  try {
    bytes = SIV + 1 + encodeBody(secret).length; // vecteur + sel + (en-tête et corps)
  } catch {
    return Infinity;
  }
  const v = SHAPES[style][lang][0]!;
  const avg = (g: Grammar) => {
    let bits = 0;
    for (const tpl of g) {
      let b = Math.log2(g.length);
      for (const p of tpl) if (typeof p !== 'string') b += Math.log2(p.length);
      bits += b;
    }
    return bits / g.length;
  };
  const introBits = v.intro.length ? avg(v.intro) : 0;
  return (v.intro.length ? 1 : 0) + Math.max(0, Math.ceil((bytes * 8 - introBits) / avg(v.body)));
}

/** Le texte se lit-il entièrement comme des phrases de couverture ? (test rapide, sans clé) */
export function looksLikeCover(text: string): boolean {
  const norm = normalizeCover(text);
  if (!norm) return false;
  for (const shape of ALL_SHAPES) for (const _ of storyParses(shape, norm)) return true;
  return false;
}

/** Répartit les phrases en petits messages de 1 à 3 phrases, au hasard. */
export function chunkCover(sentences: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < sentences.length; ) {
    const n = 1 + randInt(3);
    out.push(sentences.slice(i, i + n).join(' '));
    i += n;
  }
  return out;
}

export type HiddenFound = { ids: string[]; secret: string };

/**
 * Cherche les secrets cachés dans une conversation (messages dans l'ordre chronologique).
 * Les morceaux d'un même auteur sont réassemblés même si l'autre personne a répondu entre-temps,
 * ou si l'auteur a glissé un message ordinaire au milieu : seuls ses messages « de couverture »,
 * dans l'ordre, sont essayés ensemble.
 */
export async function findHidden(msgs: { id: string; from: string; text: string }[], passphrase: DiscretKey, maxSpan = 24): Promise<HiddenFound[]> {
  const found: HiddenFound[] = [];
  const byAuthor = new Map<string, { id: string; text: string }[]>();
  for (const m of msgs) {
    if (!looksLikeCover(m.text)) continue;
    const list = byAuthor.get(m.from) ?? [];
    list.push(m);
    byAuthor.set(m.from, list);
  }
  // Budget d'essais « en sautant un message » : borne le coût sur une longue conversation.
  let skipBudget = 400;
  for (const list of byAuthor.values()) {
    let i = 0;
    while (i < list.length) {
      let hit: HiddenFound | null = null;
      let text = '';
      for (let e = i; e < list.length && e < i + maxSpan; e++) {
        text = text ? `${text} ${list[e]!.text}` : list[e]!.text;
        const secret = await revealMessage(text, passphrase);
        if (secret !== null) {
          hit = { ids: list.slice(i, e + 1).map((m) => m.id), secret };
          break;
        }
      }
      // Rien trouvé : peut-être un message ordinaire de l'auteur qui ressemble par hasard à une phrase
      // de couverture, glissé au milieu des morceaux. On réessaie en sautant un message.
      for (let skip = i + 1; !hit && skip < list.length && skip < i + 12 && skipBudget > 0; skip++) {
        let joined = '';
        const ids: string[] = [];
        for (let e = i; e < list.length && e < i + 13 && skipBudget > 0; e++) {
          if (e === skip) continue;
          joined = joined ? `${joined} ${list[e]!.text}` : list[e]!.text;
          ids.push(list[e]!.id);
          if (e < skip) continue;
          skipBudget--;
          const secret = await revealMessage(joined, passphrase);
          if (secret !== null) {
            hit = { ids, secret };
            break;
          }
        }
      }
      if (hit) {
        found.push(hit);
        const used = new Set(hit.ids);
        // On retire les morceaux utilisés ; le message sauté reste candidat pour la suite.
        for (let k = list.length - 1; k >= i; k--) if (used.has(list[k]!.id)) list.splice(k, 1);
      } else i++;
    }
  }
  // Dans l'ordre de la conversation (dernier morceau de chaque secret).
  const pos = new Map(msgs.map((m, k) => [m.id, k] as const));
  return found.sort((x, y) => pos.get(x.ids[x.ids.length - 1]!)! - pos.get(y.ids[y.ids.length - 1]!)!);
}
