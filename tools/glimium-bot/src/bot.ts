/**
 * glimium-bot — créer un bot Glimium en quelques lignes (Node ≥ 22, aucune dépendance).
 *
 * Un bot est un compte Nostr ordinaire, avec sa propre clé et `"bot": true` dans son profil
 * (GLIMIUM-PROTOCOLE.md §7). Il reçoit et envoie des messages privés chiffrés (NIP-17/44/59)
 * exactement comme l'appli : ce kit réutilise le moteur de messagerie de Glimium lui-même.
 *
 *   import { Bot } from './glimium-bot.mjs';
 *   const bot = new Bot({ name: 'Echo', about: 'Je répète tout.' });
 *   bot.on('text', (m) => m.reply(`Tu as dit : ${m.text}`));
 *   bot.command('wizz', (m) => m.wizz());
 *   await bot.start();
 *
 * Mode d'emploi complet : docs/DEV-BOTS.md
 */
import { lookup } from 'node:dns/promises';
import { finalizeEvent, getEventHash, getPublicKey, verifyEvent, type Event as NostrEvent } from 'nostr-tools/pure';
import { decode, npubEncode } from 'nostr-tools/nip19';
import { buildRumor, openChat, wrapForPeerAndSelf, type ChatEvent, type ChatPayload } from '../../../src/core/chat/engine';
import { FX, type Fx, type Ttl } from '../../../src/core/chat/protocol';
import { DEFAULT_BLOSSOM, fetchRemoteFile, parseFileRumor, sealMedia, uploadAnywhere, type RemoteFile } from '../../../src/core/chat/blossom';
import { swarmNoteTags } from '../../../src/core/swarm';

export { FX };
export type { Fx };

import { isRetiredEndpoint } from '@/lib/local-net';

export const DEFAULT_RELAYS = ['wss://relay.paravisium.com', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.damus.io'];

const MAX_DYNAMIC_CONNS = 12;
const DYNAMIC_CONN_IDLE_MS = 5 * 60_000;

/** Vérification Schnorr stricte (purge le cache interne `[verifiedSymbol]` de nostr-tools). */
function strictVerifyEvent(ev: NostrEvent): boolean {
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

/** Vérifie si une adresse IPv4 ou IPv6 appartient à un espace privé, loopback, link-local, CGNAT ou réservé. */
export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (ip.includes(':')) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      const tail = ip.slice(7);
      if (/^\d+\.\d+\.\d+\.\d+$/.test(tail)) return isPrivateIp(tail);
      const hex = tail.split(':');
      if (hex.length === 2) {
        const hi = parseInt(hex[0], 16);
        const lo = parseInt(hex[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          return isPrivateIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
        }
      }
      return true;
    }
    const first = parseInt(ip.split(':')[0] || '0', 16);
    if (!Number.isNaN(first)) {
      if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
      if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
      if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
    }
    return false;
  }
  return true;
}

/**
 * Filtre lexical anti-SSRF pour les relais annoncés par des pairs (kind 10050) :
 * wss:// uniquement, normalisation des points finaux, blocage des domaines internes et IP privées.
 */
export function isSafeRemoteRelayUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string' || raw.length > 256) return false;
  if (isRetiredEndpoint(raw)) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'wss:') return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan') || host.endsWith('.home')) {
    return false;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return !isPrivateIp(host);
  }
  return true;
}

/**
 * Résolution DNS réelle anti-SSRF (bloque nip.io, localtest.me, DNS rebinding vers LAN/loopback).
 * Exige que TOUTES les adresses A/AAAA résolues soient strictement publiques.
 */
export async function resolveAndVerifyRemoteRelayUrl(raw: string): Promise<boolean> {
  if (!isSafeRemoteRelayUrl(raw)) return false;
  let host: string;
  try {
    host = new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  } catch {
    return false;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return !isPrivateIp(host);
  }
  try {
    const addrs = await lookup(host, { all: true, verbatim: true });
    if (!addrs.length) return false;
    return addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}

export interface BotOptions {
  /** Clé secrète du bot (nsec… ou hex). Par défaut : variable d'environnement GLIMIUM_BOT_KEY. */
  key?: string;
  /** Relais où le bot écoute et publie. */
  relays?: string[];
  name?: string;
  about?: string;
  picture?: string;
  /** Marque le profil `"bot": true` (par défaut true). */
  bot?: boolean;
  /**
   * Mode multi-instances (même clé `nsec` utilisée depuis plusieurs machines/scripts à la fois) :
   *  - `'full'` (défaut) : profil + écoute DM + `/aide` automatique.
   *  - `'worker'` : écoute partagée (ne touche pas au profil, pas de `/aide` auto, n'envoie « vu » que si cette instance traite le message/la commande).
   *  - `'send'` : envoi seul (ne touche pas au profil, n'écoute pas les DM — idéal pour cron, alertes météo/BTC, scripts).
   */
  mode?: 'full' | 'worker' | 'send';
  /** Publie le profil `kind: 0` au démarrage. Par défaut : true seulement en mode `'full'` si `name`, `about` ou `picture` est fourni. */
  publishProfile?: boolean;
  /** Fichier où le bot retient ce qu'il a déjà traité (évite de répondre deux fois après un redémarrage). */
  statePath?: string;
  /** Affiche « écrit… » avant chaque réponse (ms). 0 = jamais. */
  typingMs?: number;
  /** Envoie l'accusé « vu » des messages reçus. */
  seen?: boolean;
  /** Messages acceptés par personne et par minute (anti-spam). */
  perMinute?: number;
  /** Ne répondre qu'à ces clés publiques (hex ou npub). Vide = tout le monde. */
  allow?: string[];
  /** Serveurs Blossom pour envoyer des images (chiffrées). */
  mediaServers?: string[];
  /** Journal (par défaut console). Jamais de clé secrète dedans. */
  log?: (...a: unknown[]) => void;
}

export interface IncomingFile {
  url: string;
  mime: string;
  name?: string;
  size?: number;
  /** Télécharge et déchiffre le fichier. */
  download: () => Promise<Uint8Array>;
}

export interface Message {
  /** Clé publique hex de l'expéditeur. */
  from: string;
  /** Même chose, format npub. */
  npub: string;
  type: 'text' | 'effect' | 'file';
  text: string;
  /** Effet reçu (wizz, confettis…). */
  fx?: Fx;
  file?: IncomingFile;
  /** Pour une commande « /meteo Paris » : command = 'meteo', args = ['Paris'], rest = 'Paris'. */
  command?: string;
  args: string[];
  rest: string;
  id: string;
  at: number;
  /** L'expéditeur utilise Glimium (sinon : autre client NIP-17, ou undr). */
  glimium: boolean;
  reply: (text: string, opts?: { ttl?: Ttl }) => Promise<void>;
  wizz: (fx?: Fx) => Promise<void>;
  react: (emoji: string) => Promise<void>;
  image: (bytes: Uint8Array, mime?: string, name?: string) => Promise<void>;
}

type Handler = (m: Message) => unknown;
type EventName = 'text' | 'effect' | 'file' | 'message' | 'ready' | 'error';

/* ───────────── Petite connexion aux relais (reconnexion automatique) ───────────── */

class RelayConn {
  ws: WebSocket | null = null;
  private subs = new Map<string, object[]>();
  private pending = new Map<string, (ok: boolean, why: string) => void>();
  private backoff = 2000;
  private closed = false;
  readonly url: string;
  lastUsed = Date.now();
  private checkDns: boolean;
  private onEvent: (ev: NostrEvent, url: string) => void;
  private log: (...a: unknown[]) => void;
  constructor(url: string, onEvent: (ev: NostrEvent, url: string) => void, log: (...a: unknown[]) => void, checkDns = false) {
    this.url = url;
    this.onEvent = onEvent;
    this.log = log;
    this.checkDns = checkDns;
    void this.connect();
  }
  private async connect(): Promise<void> {
    if (this.closed) return;
    if (this.checkDns && !(await resolveAndVerifyRemoteRelayUrl(this.url))) {
      this.log(`relais bloqué (SSRF/DNS) : ${this.url}`);
      this.close();
      return;
    }
    if (this.closed) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch (e) {
      this.log(`relais ${this.url} : ${String(e)}`);
      return this.retry();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 2000;
      for (const [id, filters] of this.subs) ws.send(JSON.stringify(['REQ', id, ...filters]));
    };
    ws.onmessage = (m) => {
      let msg: unknown[];
      try {
        msg = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (msg[0] === 'EVENT' && msg[2] && typeof msg[2] === 'object') {
        const sid = String(msg[1] ?? '');
        if (!this.subs.has(sid)) return; // rejette les EVENT non sollicités
        const ev = msg[2] as NostrEvent;
        if (!strictVerifyEvent(ev)) return; // rejette toute signature Schnorr invalide
        this.onEvent(ev, this.url);
      } else if (msg[0] === 'OK') {
        const cb = this.pending.get(String(msg[1]));
        if (cb) {
          this.pending.delete(String(msg[1]));
          cb(msg[2] === true, String(msg[3] ?? ''));
        }
      } else if (msg[0] === 'NOTICE' || msg[0] === 'CLOSED') this.log(`relais ${this.url} : ${String(msg[msg.length - 1])}`);
    };
    ws.onclose = () => this.retry();
    ws.onerror = () => {
      /* onclose suit */
    };
  }
  private retry(): void {
    this.ws = null;
    for (const cb of this.pending.values()) cb(false, 'déconnecté');
    this.pending.clear();
    if (this.closed) return;
    setTimeout(() => this.connect(), this.backoff).unref?.();
    this.backoff = Math.min(this.backoff * 2, 120_000);
  }
  sub(id: string, filters: object[]): void {
    this.subs.set(id, filters);
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(['REQ', id, ...filters]));
  }
  unsub(id: string): void {
    this.subs.delete(id);
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(['CLOSE', id]));
  }
  async publish(ev: NostrEvent, ms = 8000): Promise<boolean> {
    for (let i = 0; i < 20 && this.ws?.readyState !== 1 && !this.closed; i++) await new Promise((r) => setTimeout(r, 250));
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return false;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(ev.id);
        resolve(false);
      }, ms);
      this.pending.set(ev.id, (ok, why) => {
        clearTimeout(timer);
        if (!ok && !why.startsWith('duplicate')) this.log(`relais ${this.url} refuse : ${why}`);
        resolve(ok || why.startsWith('duplicate'));
      });
      ws.send(JSON.stringify(['EVENT', ev]));
    });
  }
  close(): void {
    this.closed = true;
    this.ws?.close();
  }
}

/* ───────────── Le bot ───────────── */

function parseKey(raw: string | undefined): Uint8Array {
  const v = (raw ?? '').trim();
  if (!v) throw new Error('Clé du bot absente : lance « node glimium-bot.mjs init » ou définis GLIMIUM_BOT_KEY.');
  if (v.startsWith('nsec')) {
    const d = decode(v);
    if (d.type !== 'nsec') throw new Error('Clé du bot invalide.');
    return d.data;
  }
  if (/^[0-9a-f]{64}$/i.test(v)) return Uint8Array.from(v.match(/../g)!.map((h) => parseInt(h, 16)));
  throw new Error('Clé du bot invalide (attendu : nsec… ou 64 caractères hex).');
}

function toHexKey(k: string): string | null {
  if (/^[0-9a-f]{64}$/i.test(k)) return k.toLowerCase();
  try {
    const d = decode(k);
    return d.type === 'npub' ? d.data : null;
  } catch {
    return null;
  }
}

export class Bot {
  readonly pubkey: string;
  readonly npub: string;
  private sk: Uint8Array;
  private opts: Required<Omit<BotOptions, 'key' | 'picture'>> & { picture?: string };
  private conns: RelayConn[] = [];
  private handlers = new Map<EventName, Handler[]>();
  private commands = new Map<string, { fn: Handler; help?: string }>();
  private seenWraps = new Set<string>();
  private done = new Set<string>();
  private glimium = new Map<string, boolean>();
  private dmRelays = new Map<string, { at: number; urls: string[] }>();
  private hits = new Map<string, { minute: number; n: number }>();
  private allow: Set<string> | null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private startedAt = 0;

  constructor(options: BotOptions = {}) {
    this.sk = parseKey(options.key ?? process.env.GLIMIUM_BOT_KEY);
    this.pubkey = getPublicKey(this.sk);
    this.npub = npubEncode(this.pubkey);
    const mode = options.mode ?? 'full';
    const hasProfileFields = Boolean(options.name || options.about || options.picture);
    this.opts = {
      relays: options.relays?.length ? options.relays : (process.env.GLIMIUM_BOT_RELAYS?.split(',').map((s) => s.trim()).filter(Boolean) ?? DEFAULT_RELAYS),
      name: options.name ?? 'Bot Glimium',
      about: options.about ?? '',
      picture: options.picture,
      bot: options.bot ?? true,
      mode,
      publishProfile: options.publishProfile ?? (mode === 'full' && hasProfileFields),
      statePath: options.statePath ?? '.glimium-bot-state.json',
      typingMs: options.typingMs ?? 600,
      seen: options.seen ?? true,
      perMinute: options.perMinute ?? 20,
      allow: options.allow ?? [],
      mediaServers: options.mediaServers ?? DEFAULT_BLOSSOM,
      log: options.log ?? ((...a) => console.log('[bot]', ...a)),
    };
    this.opts.relays = this.opts.relays.filter((url) => !isRetiredEndpoint(url));
    if (!this.opts.relays.length) this.opts.relays = DEFAULT_RELAYS;
    const allowed = this.opts.allow.map(toHexKey).filter((x): x is string => !!x);
    this.allow = allowed.length ? new Set(allowed) : null;
  }

  /** Réagit à un type de message : 'text', 'effect' (wizz…), 'file', ou 'message' (tous). */
  on(event: EventName, fn: Handler): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }

  /** Commande « /nom args… ». `/aide` est générée automatiquement. */
  command(name: string, fn: Handler, help?: string): this {
    this.commands.set(name.replace(/^\//, '').toLowerCase(), { fn, help });
    return this;
  }

  /** Démarre le bot : connexions relais, profil (si activé) et écoute DM (sauf mode `'send'`). */
  async start(): Promise<void> {
    this.startedAt = Math.floor(Date.now() / 1000);
    this.conns = this.opts.relays.map((url) => new RelayConn(url, (ev, u) => this.onWrap(ev, u), this.opts.log));

    if (this.opts.mode !== 'send') {
      await this.loadState();
      if (this.opts.mode === 'full' && !this.commands.has('aide')) {
        this.command('aide', (m) => {
          const lines = [...this.commands].filter(([n]) => n !== 'aide').map(([n, c]) => `/${n}${c.help ? ` — ${c.help}` : ''}`);
          return m.reply(lines.length ? `Commandes :\n${lines.join('\n')}` : 'Écris-moi simplement un message.');
        }, 'la liste des commandes');
      }
      // Les enveloppes NIP-17 peuvent être antidatées jusqu'à 2 jours : on regarde un peu en arrière,
      // le fichier d'état évite de traiter deux fois le même message.
      const since = this.startedAt - 2 * 86400;
      for (const c of this.conns) {
        c.sub('glimium-bot-dm', [{ kinds: [1059], '#p': [this.pubkey], since }]);
      }
    }

    if (this.opts.publishProfile) {
      const profile: Record<string, unknown> = { name: this.opts.name, display_name: this.opts.name, about: this.opts.about };
      if (this.opts.picture) profile.picture = this.opts.picture;
      if (this.opts.bot) profile.bot = true;
      await this.publishAll(finalizeEvent({ kind: 0, created_at: this.startedAt, tags: [], content: JSON.stringify(profile) }, this.sk));
      await this.publishAll(finalizeEvent({ kind: 10050, created_at: this.startedAt, tags: this.opts.relays.map((r) => ['relay', r]), content: '' }, this.sk));
    }

    this.opts.log(`${this.opts.name} en ligne (${this.opts.mode}) · ${this.npub}`);
    for (const fn of this.handlers.get('ready') ?? []) await fn({} as Message);
  }

  stop(): void {
    for (const c of this.conns) c.close();
    this.conns = [];
    if (this.opts.mode !== 'send') void this.saveState();
  }

  /** Envoie un texte à quelqu'un (hex ou npub). */
  async send(to: string, text: string, opts: { ttl?: Ttl } = {}): Promise<void> {
    const peer = toHexKey(to);
    if (!peer) throw new Error(`Destinataire invalide : ${to}`);
    await this.ship(peer, { type: 'text', text: text.slice(0, 20000), ttl: opts.ttl });
  }

  /** Envoie un effet (wizz par défaut). */
  async effect(to: string, fx: Fx = 'wizz'): Promise<void> {
    const peer = toHexKey(to);
    if (!peer || !FX.includes(fx)) throw new Error('Destinataire ou effet invalide');
    await this.ship(peer, { type: 'effect', fx });
  }

  /** Publie une note sur le fil social Glimium (kind 1, signature glimium-v2 + PoW NIP-13 16 bits). */
  async publishNote(text: string, extraTags: string[][] = [], powBits = 16): Promise<NostrEvent> {
    // Borne stricte anti-injection / stress relais (caractères de contrôle retirés, 1800 car. max, 16 tags max)
    const content = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 1800);
    if (!content) throw new Error('Contenu vide');
    const ALLOWED_TAG_KEYS = new Set(['t', 'e', 'p', 'r', 'q', 'imeta', 'client']);
    const cleanExtra = (Array.isArray(extraTags) ? extraTags : [])
      .filter((t) => Array.isArray(t) && typeof t[0] === 'string' && ALLOWED_TAG_KEYS.has(t[0]) && t.length <= 6)
      .map((t) => t.map((v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 256)))
      .slice(0, 12);
    const created_at = Math.floor(Date.now() / 1000);
    const baseTags = swarmNoteTags(cleanExtra).filter((t) => t[0] !== 'nonce').slice(0, 16);
    let tags = baseTags;
    if (powBits > 0) {
      const zeroBits = (hex: string) => {
        let bits = 0;
        for (let i = 0; i < hex.length; i++) {
          const n = parseInt(hex[i], 16);
          if (n === 0) bits += 4;
          else {
            bits += Math.clz32(n) - 28;
            break;
          }
        }
        return bits;
      };
      for (let nonce = 0; ; nonce++) {
        const candidateTags = [...baseTags, ['nonce', String(nonce), String(powBits)]];
        const id = getEventHash({ kind: 1, pubkey: this.pubkey, created_at, tags: candidateTags, content });
        if (zeroBits(id) >= powBits) {
          tags = candidateTags;
          break;
        }
      }
    }
    const ev = finalizeEvent({ kind: 1, created_at, tags, content }, this.sk);
    await this.publishAll(ev);
    return ev;
  }

  /** Réponse sous une note du fil (kind 1 + tags NIP-10 / Glimium). */
  async publishReply(parentNoteId: string, text: string, extraTags: string[][] = [], powBits = 16): Promise<NostrEvent> {
    return this.publishNote(
      text,
      [
        ['e', parentNoteId, '', 'root'],
        ['e', parentNoteId, '', 'reply'],
        ['p', this.pubkey],
        ...extraTags,
      ],
      powBits,
    );
  }

  /** Supprime une note publiée sur le fil social Glimium (NIP-09 kind 5 avec signature glimium-v2). */
  async deleteNote(eventId: string, reason = ''): Promise<NostrEvent> {
    const ev = finalizeEvent(
      {
        kind: 5,
        created_at: Math.floor(Date.now() / 1000),
        tags: swarmNoteTags([['e', eventId]]),
        content: reason,
      },
      this.sk,
    );
    await this.publishAll(ev);
    return ev;
  }

  /** Met à jour le statut façon MSN (NIP-38, kind 30315 : humeur + morceau en écoute). */
  async setStatus(mood = '', music = ''): Promise<void> {
    const at = Math.floor(Date.now() / 1000);
    const clean = (s: string) => s.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (mood !== undefined) {
      await this.publishAll(finalizeEvent({ kind: 30315, created_at: at, tags: [['d', 'general']], content: clean(mood) }, this.sk));
    }
    if (music !== undefined) {
      const m = clean(music);
      const tags = [['d', 'music'], ...(m ? [['expiration', String(at + 4 * 3600)]] : [])];
      await this.publishAll(finalizeEvent({ kind: 30315, created_at: at, tags, content: m }, this.sk));
    }
  }

  /** Envoie une image (ou tout fichier) chiffrée, déposée sur un serveur Blossom. */
  async sendFile(
    to: string,
    bytes: Uint8Array,
    mime = 'image/png',
    name = 'image.png',
    opts: { ttl?: Ttl } = {},
  ): Promise<void> {
    const peer = toHexKey(to);
    if (!peer) throw new Error(`Destinataire invalide : ${to}`);
    const sealed = await sealMedia(bytes);
    const url = await uploadAnywhere(this.opts.mediaServers, sealed);
    const file: RemoteFile = { url, mime, algo: 'aes-gcm', key: sealed.key, nonce: sealed.nonce, x: sealed.x, ox: sealed.ox, size: bytes.length, name };
    await this.ship(peer, { type: 'file', file, ttl: opts.ttl });
  }

  /* ───── interne ───── */

  private async ship(peer: string, payload: ChatPayload): Promise<number> {
    const rumor = buildRumor(this.sk, peer, payload, this.glimium.get(peer) ?? true);
    const wraps = wrapForPeerAndSelf(rumor, this.sk, peer);
    const targets = await this.relaysOf(peer);
    let ok = 0;
    await Promise.all(
      wraps.map(async (w, i) => {
        const dest = i === 0 ? targets : this.opts.relays;
        const res = await Promise.all(dest.map((u) => this.connFor(u).publish(w)));
        if (i === 0) ok = res.filter(Boolean).length;
      }),
    );
    if (!ok && payload.type !== 'typing' && payload.type !== 'seen') this.opts.log(`message non délivré à ${npubEncode(peer).slice(0, 16)}…`);
    return ok;
  }

  private connFor(url: string): RelayConn {
    let c = this.conns.find((x) => x.url === url);
    if (c) {
      c.lastUsed = Date.now();
      return c;
    }
    // Éviction bornée des connexions dynamiques (non-défaut) pour éviter toute croissance illimitée
    const defaultSet = new Set(this.opts.relays);
    const now = Date.now();
    const dynamic = this.conns.filter((x) => !defaultSet.has(x.url));
    for (const d of dynamic) {
      if (now - d.lastUsed > DYNAMIC_CONN_IDLE_MS) {
        d.close();
        this.conns = this.conns.filter((x) => x !== d);
      }
    }
    const stillDynamic = this.conns.filter((x) => !defaultSet.has(x.url));
    if (!defaultSet.has(url) && stillDynamic.length >= MAX_DYNAMIC_CONNS) {
      stillDynamic.sort((a, b) => a.lastUsed - b.lastUsed);
      const victim = stillDynamic[0];
      if (victim) {
        victim.close();
        this.conns = this.conns.filter((x) => x !== victim);
      }
    }
    c = new RelayConn(url, (ev, u) => this.onWrap(ev, u), this.opts.log, !defaultSet.has(url));
    this.conns.push(c);
    return c;
  }

  /** Relais de messagerie du destinataire (kind 10050), sinon ceux du bot. */
  private async relaysOf(peer: string): Promise<string[]> {
    const hit = this.dmRelays.get(peer);
    if (hit && Date.now() - hit.at < 3600_000) return hit.urls;
    const nowSec = Math.floor(Date.now() / 1000);
    const found = await new Promise<string[]>((resolve) => {
      let best: NostrEvent | null = null;
      const id = `rl-${peer.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`;
      const timer = setTimeout(() => {
        for (const c of this.conns) c.unsub(id);
        this.relayWaiters.delete(id);
        resolve(
          best
            ? best.tags
                .filter((t) => t[0] === 'relay' && isSafeRemoteRelayUrl(t[1] ?? ''))
                .map((t) => t[1])
                .slice(0, 4)
            : [],
        );
      }, 1500);
      timer.unref?.();
      this.relayWaiters.set(id, (ev) => {
        if (ev.pubkey === peer && ev.created_at <= nowSec + 300 && (!best || ev.created_at > best.created_at)) best = ev;
      });
      for (const c of this.conns.slice(0, this.opts.relays.length)) c.sub(id, [{ kinds: [10050], authors: [peer], limit: 1 }]);
    });
    const verifiedFound: string[] = [];
    for (const u of found) {
      if (this.opts.relays.includes(u) || (await resolveAndVerifyRemoteRelayUrl(u))) verifiedFound.push(u);
    }
    const urls = [...new Set([...verifiedFound, ...this.opts.relays])].slice(0, 8);
    if (this.dmRelays.size > 2000) this.dmRelays.clear();
    this.dmRelays.set(peer, { at: Date.now(), urls });
    return urls;
  }
  private relayWaiters = new Map<string, (ev: NostrEvent) => void>();

  private onWrap(ev: NostrEvent, url: string): void {
    if (ev.kind === 10050) {
      // N'accepter les listes de relais kind 10050 QUE depuis nos relais de confiance configurés
      if (!this.opts.relays.includes(url)) return;
      for (const fn of this.relayWaiters.values()) fn(ev);
      return;
    }
    if (ev.kind !== 1059 || this.seenWraps.has(ev.id)) return;
    this.seenWraps.add(ev.id);
    if (this.seenWraps.size > 20000) this.seenWraps = new Set([...this.seenWraps].slice(-10000));
    const chat = openChat(ev, this.sk);
    if (!chat || chat.mine) return;
    void this.handle(chat).catch((e) => {
      this.opts.log('erreur de traitement :', e instanceof Error ? e.message : e);
      for (const fn of this.handlers.get('error') ?? []) void fn({ text: String(e) } as Message);
    });
  }

  private limited(peer: string): boolean {
    const minute = Math.floor(Date.now() / 60000);
    const h = this.hits.get(peer);
    if (!h || h.minute !== minute) {
      this.hits.set(peer, { minute, n: 1 });
      if (this.hits.size > 5000) this.hits.clear();
      return false;
    }
    h.n += 1;
    return h.n > this.opts.perMinute;
  }

  private async handle(ev: ChatEvent): Promise<void> {
    const r = ev.rumor;
    const t = ev.cls.type;
    if (t !== 'text' && t !== 'effect' && t !== 'file' && t !== 'inline-file') return;
    if (this.done.has(r.id)) return;
    // Pas de réponse aux vieux messages arrivés avant la toute première mise en route.
    if (r.created_at < this.startedAt - 2 * 86400) return;
    this.done.add(r.id);
    this.scheduleSave();
    if (this.allow && !this.allow.has(ev.peer)) return;
    if (this.limited(ev.peer)) return;
    this.glimium.set(ev.peer, ev.glimium);

    const peer = ev.peer;
    let file: IncomingFile | undefined;
    if (t === 'file') {
      const f = parseFileRumor(r);
      if (f) file = { url: f.url, mime: f.mime, name: f.name, size: f.size, download: () => fetchRemoteFile(f) };
    }
    const text = t === 'text' ? r.content : '';
    const cmd = text.match(/^\/([\p{L}\p{N}_-]{1,32})(?:@\S+)?\s*([\s\S]*)$/u);
    const rest = cmd ? cmd[2].trim() : text.trim();
    const msgType: Message['type'] = t === 'effect' ? 'effect' : t === 'text' ? 'text' : 'file';
    const cmdName = cmd ? cmd[1].toLowerCase() : undefined;
    const handlesCommand = Boolean(cmdName && this.commands.has(cmdName));
    const hasGenericHandler = (this.handlers.get(msgType)?.length ?? 0) > 0 || (this.handlers.get('message')?.length ?? 0) > 0;
    // En mode 'worker', si une commande ne nous appartient pas, on la laisse aux autres instances sans envoyer « vu ».
    if (this.opts.mode === 'worker' && !handlesCommand && (cmdName || !hasGenericHandler)) return;
    if (this.opts.seen) void this.ship(ev.peer, { type: 'seen', ids: [r.id] });
    const typingThen = async (fn: () => Promise<unknown>) => {
      if (this.opts.typingMs > 0) {
        void this.ship(peer, { type: 'typing' });
        await new Promise((res) => setTimeout(res, this.opts.typingMs));
      }
      await fn();
    };
    const msg: Message = {
      from: peer,
      npub: npubEncode(peer),
      type: t === 'effect' ? 'effect' : t === 'text' ? 'text' : 'file',
      text,
      fx: ev.cls.fx,
      file,
      command: cmd ? cmd[1].toLowerCase() : undefined,
      args: rest ? rest.split(/\s+/) : [],
      rest,
      id: r.id,
      at: r.created_at,
      glimium: ev.glimium,
      reply: (s, o) => typingThen(() => this.ship(peer, { type: 'text', text: s.slice(0, 20000), ttl: o?.ttl, replyTo: r.id })),
      wizz: (fx = 'wizz') => this.ship(peer, { type: 'effect', fx }).then(() => undefined),
      react: (emoji) => this.ship(peer, { type: 'react', id: r.id, emoji }).then(() => undefined),
      image: (bytes, mime, name) => typingThen(() => this.sendFile(peer, bytes, mime, name)),
    };
    if (msg.command && this.commands.has(msg.command)) {
      await this.commands.get(msg.command)!.fn(msg);
      return;
    }
    for (const fn of this.handlers.get(msg.type) ?? []) await fn(msg);
    for (const fn of this.handlers.get('message') ?? []) await fn(msg);
  }

  private async publishAll(ev: NostrEvent): Promise<void> {
    const res = await Promise.all(this.conns.map((c) => c.publish(ev)));
    if (!res.some(Boolean)) this.opts.log('aucun relais joignable pour le moment (le bot réessaie tout seul)');
  }

  private async loadState(): Promise<void> {
    try {
      const fs = await import('node:fs/promises');
      const j = JSON.parse(await fs.readFile(this.opts.statePath, 'utf8')) as { done?: string[]; glimium?: [string, boolean][] };
      for (const id of j.done ?? []) this.done.add(id);
      for (const [k, v] of j.glimium ?? []) this.glimium.set(k, v);
    } catch {
      /* premier démarrage */
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.saveState();
    }, 2000);
    this.saveTimer.unref?.();
  }

  private async saveState(): Promise<void> {
    try {
      const fs = await import('node:fs/promises');
      const done = [...this.done].slice(-5000);
      await fs.writeFile(this.opts.statePath, JSON.stringify({ done, glimium: [...this.glimium].slice(-2000) }));
    } catch (e) {
      this.opts.log('état non enregistré :', e instanceof Error ? e.message : e);
    }
  }
}
