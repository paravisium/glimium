/**
 * Glimium · relais Nostr sur Cloudflare (Worker + Durable Object SQLite) — plan gratuit.
 *
 * Un relais Nostr complet pour toi, ta famille, ton asso ou ta communauté :
 *  - NIP-01 (EVENT / REQ / CLOSE / EOSE / OK / NOTICE / CLOSED), NIP-11 (fiche du relais),
 *    NIP-09 (suppression), NIP-40 (expiration), NIP-45 (COUNT), événements remplaçables.
 *  - Vérification de toutes les signatures.
 *  - Mode privé facultatif : seuls tes amis publient, et seuls les messages privés (kind 1059)
 *    qui leur sont adressés sont acceptés. Personne d'autre ne peut remplir ton relais.
 *  - Ménage automatique : rétention configurable, signaux expirés effacés (NIP-40).
 *  - API WebSocket « hibernation » : quasiment aucun coût quand personne ne parle.
 *
 * Configuration (wrangler.toml → [vars]) : RELAY_NAME, RELAY_DESCRIPTION, RELAY_CONTACT,
 * RELAY_PUBKEY, ALLOWED_PUBKEYS, RETENTION_DAYS, MAX_EVENT_BYTES, MAX_EVENTS_PER_MINUTE.
 * Mode d'emploi : docs/DEV-RELAIS.md
 */
import { DurableObject } from 'cloudflare:workers';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

const VERSION = '1.1.0';
const MAX_SUBS = 20;
const MAX_FILTERS = 10;
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 300;
const MAX_SQL_VARS = 80;
const MAX_SQL_PREFIXES = 20;
const HEX64 = /^[0-9a-f]{64}$/;

const now = () => Math.floor(Date.now() / 1000);
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

function config(env) {
  const allowed = String(env.ALLOWED_PUBKEYS || '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => HEX64.test(s));
  return {
    name: env.RELAY_NAME || 'Relais Glimium',
    description: env.RELAY_DESCRIPTION || 'Relais Nostr communautaire, compatible Glimium.',
    contact: env.RELAY_CONTACT || '',
    pubkey: HEX64.test(env.RELAY_PUBKEY || '') ? env.RELAY_PUBKEY : undefined,
    allowed,
    authRequired: allowed.length > 0 && String(env.AUTH_REQUIRED || '').trim() === '1',
    retentionDays: num(env.RETENTION_DAYS, 30),
    maxBytes: num(env.MAX_EVENT_BYTES, 128 * 1024),
    perMinute: num(env.MAX_EVENTS_PER_MINUTE, 120),
  };
}

function nip11(env) {
  const c = config(env);
  return {
    name: c.name,
    description: c.description,
    pubkey: c.pubkey,
    contact: c.contact || undefined,
    supported_nips: [1, 9, 11, 40, 42, 45],
    software: 'glimium-relay-worker',
    version: VERSION,
    limitation: {
      max_message_length: c.maxBytes + 1024,
      max_subscriptions: MAX_SUBS,
      max_filters: MAX_FILTERS,
      max_limit: MAX_LIMIT,
      max_event_tags: 2000,
      auth_required: c.authRequired,
      payment_required: false,
      restricted_writes: c.allowed.length > 0,
    },
    retention: [{ time: c.retentionDays * 86400 }, { kinds: [0, 3, [10000, 19999], [30000, 39999]], time: null }],
  };
}

/* ───────────── Vérification d'un événement ───────────── */

export function eventId(ev) {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
}

/** Renvoie null si l'événement est valide, sinon le motif de refus (préfixes NIP-01). */
export function validate(ev, c, t = now()) {
  if (!ev || typeof ev !== 'object') return 'invalid: pas un objet';
  if (!HEX64.test(ev.id || '') || !HEX64.test(ev.pubkey || '') || !/^[0-9a-f]{128}$/.test(ev.sig || '')) return 'invalid: champs mal formés';
  if (!Number.isInteger(ev.kind) || ev.kind < 0 || ev.kind > 65535) return 'invalid: kind';
  if (!Number.isInteger(ev.created_at)) return 'invalid: date';
  if (typeof ev.content !== 'string' || !Array.isArray(ev.tags) || ev.tags.some((x) => !Array.isArray(x) || x.some((y) => typeof y !== 'string'))) return 'invalid: contenu ou tags';
  if (ev.tags.length > 2000) return 'invalid: trop de tags';
  if (JSON.stringify(ev).length > c.maxBytes) return `invalid: événement trop gros (max ${c.maxBytes} octets)`;
  if (ev.created_at > t + 900) return 'invalid: date dans le futur';
  const exp = expirationOf(ev);
  if (exp !== null && exp <= t) return 'invalid: déjà expiré';
  if (eventId(ev) !== ev.id) return 'invalid: identifiant incorrect';
  try {
    if (!schnorr.verify(ev.sig, ev.id, ev.pubkey)) return 'invalid: signature fausse';
  } catch {
    return 'invalid: signature fausse';
  }
  if (c.allowed.length) {
    // Mode privé : auteur autorisé, ou message privé (1059, clé jetable) adressé à un ami.
    const toFriend = ev.kind === 1059 && ev.tags.some((x) => x[0] === 'p' && c.allowed.includes(x[1]));
    if (!c.allowed.includes(ev.pubkey) && !toFriend) return 'restricted: relais privé, réservé à ses membres';
  }
  return null;
}

export function expirationOf(ev) {
  const v = ev.tags.find((x) => x[0] === 'expiration')?.[1];
  const n = Number(v);
  return v !== undefined && Number.isInteger(n) ? n : null;
}

const isEphemeral = (k) => k >= 20000 && k < 30000;
const isReplaceable = (k) => k === 0 || k === 3 || (k >= 10000 && k < 20000);
const isAddressable = (k) => k >= 30000 && k < 40000;
const dTag = (ev) => ev.tags.find((x) => x[0] === 'd')?.[1] ?? '';

/* ───────────── Filtres (NIP-01) ───────────── */

export function cleanFilter(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const out = {};
  for (const k of ['ids', 'authors']) {
    if (f[k] !== undefined) {
      if (!Array.isArray(f[k])) return null;
      out[k] = f[k].filter((x) => typeof x === 'string' && /^[0-9a-f]{1,64}$/.test(x)).slice(0, 1000);
    }
  }
  if (f.kinds !== undefined) {
    if (!Array.isArray(f.kinds)) return null;
    out.kinds = f.kinds.filter((x) => Number.isInteger(x) && x >= 0 && x <= 65535).slice(0, 100);
  }
  for (const [k, v] of Object.entries(f)) {
    if (/^#[a-zA-Z]$/.test(k)) {
      if (!Array.isArray(v)) return null;
      out[k] = v.filter((x) => typeof x === 'string' && x.length <= 1024).slice(0, 1000);
    }
  }
  if (Number.isInteger(f.since)) out.since = f.since;
  if (Number.isInteger(f.until)) out.until = f.until;
  out.limit = Math.min(MAX_LIMIT, Number.isInteger(f.limit) && f.limit >= 0 ? f.limit : DEFAULT_LIMIT);
  return out;
}

export function matches(f, ev) {
  if (f.ids && !f.ids.some((p) => ev.id.startsWith(p))) return false;
  if (f.authors && !f.authors.some((p) => ev.pubkey.startsWith(p))) return false;
  if (f.kinds && !f.kinds.includes(ev.kind)) return false;
  if (f.since !== undefined && ev.created_at < f.since) return false;
  if (f.until !== undefined && ev.created_at > f.until) return false;
  for (const [k, vals] of Object.entries(f)) {
    if (k[0] !== '#') continue;
    const name = k.slice(1);
    if (!ev.tags.some((x) => x[0] === name && vals.includes(x[1]))) return false;
  }
  return true;
}

/** Traduit un filtre en SQL (paramètres liés, bornés contre SQLITE_MAX_VARIABLE_NUMBER / CPU DoS). */
function toSql(f, t, count = false) {
  const where = ['(e.expiration IS NULL OR e.expiration > ?)'];
  const args = [t];
  let prefixes = 0;
  const inList = (col, vals, prefix) => {
    if (!vals.length) return '0';
    const full = vals.filter((v) => v.length === 64).slice(0, MAX_SQL_VARS);
    const parts = [];
    if (full.length) {
      parts.push(`${col} IN (${full.map(() => '?').join(',')})`);
      args.push(...full);
    }
    if (prefix) {
      for (const p of vals.filter((v) => v.length < 64)) {
        if (prefixes >= MAX_SQL_PREFIXES) break;
        prefixes += 1;
        parts.push(`${col} LIKE ?`);
        args.push(`${p}%`);
      }
    }
    return parts.length ? `(${parts.join(' OR ')})` : '0';
  };
  if (f.ids) where.push(inList('e.id', f.ids, true));
  if (f.authors) where.push(inList('e.pubkey', f.authors, true));
  if (f.kinds) {
    if (!f.kinds.length) where.push('0');
    else {
      const kinds = f.kinds.slice(0, MAX_SQL_VARS);
      where.push(`e.kind IN (${kinds.map(() => '?').join(',')})`);
      args.push(...kinds);
    }
  }
  if (f.since !== undefined) {
    where.push('e.created_at >= ?');
    args.push(f.since);
  }
  if (f.until !== undefined) {
    where.push('e.created_at <= ?');
    args.push(f.until);
  }
  for (const [k, vals] of Object.entries(f)) {
    if (k[0] !== '#') continue;
    if (!vals.length) {
      where.push('0');
      continue;
    }
    const capped = vals.slice(0, MAX_SQL_VARS);
    where.push(`EXISTS (SELECT 1 FROM tags t WHERE t.event_id = e.id AND t.name = ? AND t.value IN (${capped.map(() => '?').join(',')}))`);
    args.push(k.slice(1), ...capped);
  }
  if (args.length > MAX_SQL_VARS) throw new Error('filtre trop large');
  if (count) return { sql: `SELECT COUNT(*) AS n FROM events e WHERE ${where.join(' AND ')}`, args };
  args.push(f.limit);
  return { sql: `SELECT e.raw FROM events e WHERE ${where.join(' AND ')} ORDER BY e.created_at DESC, e.id ASC LIMIT ?`, args };
}

/* ───────────── Worker : fiche NIP-11, page d'accueil, WebSocket ───────────── */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') === 'websocket') {
      return env.RELAY.get(env.RELAY.idFromName('relay')).fetch(request);
    }
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if ((request.headers.get('Accept') || '').includes('application/nostr+json')) {
      return new Response(JSON.stringify(nip11(env)), { headers: { ...cors, 'Content-Type': 'application/nostr+json' } });
    }
    if (url.pathname === '/') {
      const c = config(env);
      const ws = `wss://${url.host}`;
      const esc = (s) => String(s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[m]);
      return new Response(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(c.name)}</title>
<body style="font:16px system-ui;max-width:560px;margin:60px auto;padding:0 20px;background:#0b1016;color:#e6edf3">
<h1 style="color:#2dd4bf">${esc(c.name)}</h1><p>${esc(c.description)}</p>
<p>Adresse à coller dans Glimium (Réglages → Réseau) :</p>
<p><code style="background:#16202b;padding:8px 12px;border-radius:8px;display:inline-block">${esc(ws)}</code></p>
<p style="color:#8b98a5">${c.allowed.length ? `Relais privé : ${c.allowed.length} membre(s).` : 'Relais ouvert.'} Messages gardés ${c.retentionDays} jours.</p></body>`,
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }
    return new Response('Not found', { status: 404 });
  },
};

/* ───────────── Durable Object : stockage et abonnements ───────────── */

export class Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.cfg = config(env);
    /** Abonnements en mémoire, reconstruits depuis SQLite après une hibernation. */
    this.subs = null;
    /** Limite de débit par IP (survit aux reconnexions WebSocket). */
    this.ipHits = new Map();
    ctx.blockConcurrencyWhile(async () => {
      const hasTables = this.sql
        .exec("SELECT name FROM sqlite_master WHERE type='table' AND name='events'")
        .toArray().length > 0;
      if (!hasTables) {
        this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
          id TEXT PRIMARY KEY, pubkey TEXT NOT NULL, kind INTEGER NOT NULL, created_at INTEGER NOT NULL,
          expiration INTEGER, d TEXT, raw TEXT NOT NULL)`);
        this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kind_time ON events(kind, created_at)');
        this.sql.exec('CREATE INDEX IF NOT EXISTS ev_author_time ON events(pubkey, created_at)');
        this.sql.exec('CREATE INDEX IF NOT EXISTS ev_time ON events(created_at)');
        this.sql.exec('CREATE INDEX IF NOT EXISTS ev_exp ON events(expiration) WHERE expiration IS NOT NULL');
        this.sql.exec('CREATE TABLE IF NOT EXISTS tags (event_id TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL)');
        this.sql.exec('CREATE INDEX IF NOT EXISTS tag_lookup ON tags(name, value)');
        this.sql.exec('CREATE INDEX IF NOT EXISTS tag_event ON tags(event_id)');
      }
      try {
        if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + 3600_000);
      } catch {
        /* quota d'écriture atteint temporairement : on laisse les lectures/WebSockets fonctionner */
      }
    });
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const conn = crypto.randomUUID();
    const challenge = crypto.randomUUID();
    const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
    const host = new URL(request.url).host.toLowerCase();
    this.ctx.acceptWebSocket(server, [conn]);
    server.serializeAttachment({ conn, ip, host, challenge, authed: null, minute: 0, n: 0, subs: {} });
    if (this.cfg.authRequired) this.send(server, ['AUTH', challenge]);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Reconstruit les abonnements depuis les pièces jointes WebSocket (0 écriture SQLite). */
  loadSubs() {
    if (this.subs) return this.subs;
    this.subs = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      if (!att?.conn) continue;
      const mine = new Map();
      if (att.subs && typeof att.subs === 'object') {
        for (const [subId, filters] of Object.entries(att.subs)) {
          if (Array.isArray(filters)) mine.set(subId, filters);
        }
      }
      this.subs.set(att.conn, mine);
    }
    return this.subs;
  }

  persistSubsAttachment(ws, meta, mine) {
    // Priorise les abonnements DM (kind 1059) et les petits filtres pour qu'ils survivent toujours à l'hibernation CF (limite 2048 o).
    const entries = [...mine.entries()].sort(([, a], [, b]) => {
      const aDm = a.some((f) => f.kinds?.includes(1059)) ? 0 : 1;
      const bDm = b.some((f) => f.kinds?.includes(1059)) ? 0 : 1;
      if (aDm !== bDm) return aDm - bDm;
      return JSON.stringify(a).length - JSON.stringify(b).length;
    });
    const kept = {};
    for (const [subId, filters] of entries) {
      const next = { ...kept, [subId]: filters };
      if (JSON.stringify({ ...meta, subs: next }).length <= 1950) {
        kept[subId] = filters;
      }
    }
    try {
      ws.serializeAttachment({ ...meta, subs: kept });
    } catch {
      /* pièce jointe trop grande : gardé en mémoire */
    }
  }

  send(ws, msg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* connexion fermée */
    }
  }

  async webSocketMessage(ws, data) {
    const meta = ws.deserializeAttachment() || {};
    if (typeof data !== 'string' || data.length > this.cfg.maxBytes + 4096) return this.send(ws, ['NOTICE', 'message trop gros']);
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return this.send(ws, ['NOTICE', 'JSON invalide']);
    }
    if (!Array.isArray(msg)) return this.send(ws, ['NOTICE', 'format inconnu']);
    const [type] = msg;
    if (type === 'EVENT') return this.onEvent(ws, meta, msg[1]);
    if (type === 'REQ' || type === 'COUNT') return this.onReq(ws, meta, type, msg[1], msg.slice(2));
    if (type === 'CLOSE') {
      const mine = this.loadSubs().get(meta.conn);
      if (mine) {
        mine.delete(String(msg[1]));
        this.persistSubsAttachment(ws, meta, mine);
      }
      return;
    }
    if (type === 'AUTH') return this.onAuth(ws, meta, msg[1]);
    this.send(ws, ['NOTICE', `commande inconnue : ${String(type).slice(0, 20)}`]);
  }

  /** NIP-42 : authentifie la connexion WebSocket pour la lecture en mode privé (AUTH_REQUIRED=1). */
  onAuth(ws, meta, ev) {
    const id = typeof ev?.id === 'string' ? ev.id : '';
    if (!ev || typeof ev !== 'object' || ev.kind !== 22242) return this.send(ws, ['OK', id, false, 'invalid: kind 22242 attendu']);
    if (!HEX64.test(ev.id || '') || !HEX64.test(ev.pubkey || '') || !/^[0-9a-f]{128}$/.test(ev.sig || '')) {
      return this.send(ws, ['OK', id, false, 'invalid: champs mal formés']);
    }
    if (!Number.isInteger(ev.created_at) || Math.abs(now() - ev.created_at) > 600) {
      return this.send(ws, ['OK', id, false, 'invalid: horodatage AUTH périmé']);
    }
    if (!Array.isArray(ev.tags) || ev.tags.some((x) => !Array.isArray(x) || x.some((y) => typeof y !== 'string'))) {
      return this.send(ws, ['OK', id, false, 'invalid: tags']);
    }
    const ch = ev.tags.find((x) => x[0] === 'challenge')?.[1];
    const relayTag = ev.tags.find((x) => x[0] === 'relay')?.[1] || '';
    let relayHost = '';
    try {
      relayHost = new URL(relayTag).host.toLowerCase();
    } catch {
      /* */
    }
    if (!meta.challenge || ch !== meta.challenge) return this.send(ws, ['OK', id, false, 'invalid: challenge incorrect']);
    if (meta.host && relayHost !== meta.host) return this.send(ws, ['OK', id, false, 'invalid: adresse relais différente']);
    if (eventId(ev) !== ev.id) return this.send(ws, ['OK', id, false, 'invalid: identifiant incorrect']);
    try {
      if (!schnorr.verify(ev.sig, ev.id, ev.pubkey)) return this.send(ws, ['OK', id, false, 'invalid: signature fausse']);
    } catch {
      return this.send(ws, ['OK', id, false, 'invalid: signature fausse']);
    }
    if (this.cfg.allowed.length && !this.cfg.allowed.includes(ev.pubkey)) {
      return this.send(ws, ['OK', id, false, 'restricted: compte non autorisé']);
    }
    meta.authed = ev.pubkey;
    ws.serializeAttachment(meta);
    return this.send(ws, ['OK', ev.id, true, '']);
  }

  onEvent(ws, meta, ev) {
    const id = typeof ev?.id === 'string' ? ev.id : '';
    // Limite de débit par connexion ET par IP (évite le contournement par reconnexion).
    const minute = Math.floor(Date.now() / 60000);
    if (meta.minute !== minute) {
      meta.minute = minute;
      meta.n = 0;
    }
    meta.n += 1;
    ws.serializeAttachment(meta);
    const ipKey = `${meta.ip || 'unknown'}:${minute}`;
    const ipCount = (this.ipHits.get(ipKey) || 0) + 1;
    this.ipHits.set(ipKey, ipCount);
    if (this.ipHits.size > 2000) {
      for (const k of this.ipHits.keys()) if (!k.endsWith(`:${minute}`)) this.ipHits.delete(k);
    }
    if (meta.n > this.cfg.perMinute || ipCount > this.cfg.perMinute * 2) {
      return this.send(ws, ['OK', id, false, 'rate-limited: trop d’envois, attends une minute']);
    }

    const bad = validate(ev, this.cfg);
    if (bad) return this.send(ws, ['OK', id, false, bad]);
    if (this.sql.exec('SELECT 1 FROM events WHERE id = ?', ev.id).toArray().length) return this.send(ws, ['OK', ev.id, true, 'duplicate: déjà reçu']);

    if (!isEphemeral(ev.kind)) {
      try {
        if (ev.kind === 5) this.applyDeletion(ev);
        if (isReplaceable(ev.kind) || isAddressable(ev.kind)) {
          const d = isAddressable(ev.kind) ? dTag(ev) : null;
          const older = this.sql
            .exec(
              `SELECT id, created_at FROM events WHERE pubkey = ? AND kind = ? AND ${d === null ? 'd IS NULL' : 'd = ?'}`,
              ...(d === null ? [ev.pubkey, ev.kind] : [ev.pubkey, ev.kind, d]),
            )
            .toArray();
          if (older.some((o) => o.created_at > ev.created_at || (o.created_at === ev.created_at && o.id < ev.id))) {
            return this.send(ws, ['OK', ev.id, true, 'duplicate: une version plus récente existe']);
          }
          for (const o of older) this.remove(o.id);
        }
        this.store(ev, isAddressable(ev.kind) ? dTag(ev) : null);
      } catch (e) {
        // Si le quota quotidien d'écriture SQLite est temporairement atteint, on diffuse quand même en direct !
        this.broadcast(ev);
        return this.send(ws, ['OK', ev.id, false, `error: ${String(e?.message || 'stockage indisponible').slice(0, 120)}`]);
      }
    }
    this.send(ws, ['OK', ev.id, true, '']);
    this.broadcast(ev);
  }

  store(ev, d) {
    this.sql.exec('INSERT INTO events (id, pubkey, kind, created_at, expiration, d, raw) VALUES (?, ?, ?, ?, ?, ?, ?)', ev.id, ev.pubkey, ev.kind, ev.created_at, expirationOf(ev), d, JSON.stringify(ev));
    for (const x of ev.tags) {
      if (x[0] && x[0].length === 1 && x[1] !== undefined && x[1].length <= 1024) this.sql.exec('INSERT INTO tags (event_id, name, value) VALUES (?, ?, ?)', ev.id, x[0], x[1]);
    }
  }

  remove(id) {
    this.sql.exec('DELETE FROM tags WHERE event_id = ?', id);
    this.sql.exec('DELETE FROM events WHERE id = ?', id);
  }

  /** NIP-09 : l'auteur peut effacer ses propres événements. */
  applyDeletion(ev) {
    for (const x of ev.tags) {
      if (x[0] === 'e' && HEX64.test(x[1] || '')) {
        const row = this.sql.exec('SELECT pubkey FROM events WHERE id = ?', x[1]).toArray()[0];
        if (row && row.pubkey === ev.pubkey) this.remove(x[1]);
      }
      if (x[0] === 'a' && typeof x[1] === 'string') {
        const [kind, pubkey, ...rest] = x[1].split(':');
        if (pubkey !== ev.pubkey) continue;
        for (const r of this.sql.exec('SELECT id FROM events WHERE pubkey = ? AND kind = ? AND d = ? AND created_at <= ?', pubkey, Number(kind), rest.join(':'), ev.created_at).toArray()) this.remove(r.id);
      }
    }
  }

  /**
   * Audit L4 : les enveloppes NIP-59 (kind 1059) ne sont jamais énumérables en bloc.
   * - Client authentifié NIP-42 : lecture autorisée uniquement si `#p === meta.authed`.
   * - Relais privé (`authRequired`) : refus total sans authentification NIP-42.
   * - Relais ouvert (`!authRequired`) : exige un filtre explicite ciblant un seul `#p` 64-hex
   *   (bloque toute énumération globale `REQ { kinds: [1059] }` du graphe DM).
   */
  canRead(ev, meta, filter = null) {
    if (ev.kind !== 1059) return true;
    if (meta?.authed) {
      return Array.isArray(ev.tags) && ev.tags.some((x) => x[0] === 'p' && x[1] === meta.authed);
    }
    if (this.cfg.authRequired) return false;
    if (!filter || !Array.isArray(filter.kinds) || !filter.kinds.includes(1059)) return false;
    const pList = filter['#p'];
    if (!Array.isArray(pList) || pList.length !== 1 || !/^[0-9a-f]{64}$/.test(pList[0])) return false;
    return Array.isArray(ev.tags) && ev.tags.some((x) => x[0] === 'p' && x[1] === pList[0]);
  }

  onReq(ws, meta, type, subId, rawFilters) {
    if (typeof subId !== 'string' || !subId || subId.length > 64) return this.send(ws, ['NOTICE', 'identifiant d’abonnement invalide']);
    if (this.cfg.authRequired && !meta.authed) {
      if (meta.challenge) this.send(ws, ['AUTH', meta.challenge]);
      return this.send(ws, ['CLOSED', subId, 'auth-required: authentification NIP-42 requise']);
    }
    if (!rawFilters.length || rawFilters.length > MAX_FILTERS) return this.send(ws, ['CLOSED', subId, `invalid: 1 à ${MAX_FILTERS} filtres`]);
    const filters = rawFilters.map(cleanFilter);
    if (filters.some((f) => !f)) return this.send(ws, ['CLOSED', subId, 'invalid: filtre mal formé']);
    const t = now();
    if (type === 'COUNT') {
      let n = 0;
      try {
        for (const f of filters) {
          if (!f.kinds || f.kinds.includes(1059)) {
            const q = toSql(f, t, false);
            for (const row of this.sql.exec(q.sql, ...q.args)) {
              if (this.canRead(JSON.parse(row.raw), meta, f)) n++;
            }
          } else {
            const q = toSql(f, t, true);
            n += this.sql.exec(q.sql, ...q.args).one().n;
          }
        }
      } catch {
        return this.send(ws, ['CLOSED', subId, 'error: filtre trop large']);
      }
      return this.send(ws, ['COUNT', subId, { count: n }]);
    }
    const subs = this.loadSubs();
    const mine = subs.get(meta.conn) ?? new Map();
    if (!mine.has(subId) && mine.size >= MAX_SUBS) return this.send(ws, ['CLOSED', subId, `error: ${MAX_SUBS} abonnements au plus`]);
    const sent = new Set();
    try {
      for (const f of filters) {
        if (f.limit === 0) continue;
        const q = toSql(f, t);
        for (const row of this.sql.exec(q.sql, ...q.args)) {
          const ev = JSON.parse(row.raw);
          if (sent.has(ev.id) || !this.canRead(ev, meta, f)) continue;
          sent.add(ev.id);
          this.send(ws, ['EVENT', subId, ev]);
        }
      }
    } catch {
      return this.send(ws, ['CLOSED', subId, 'error: filtre trop large']);
    }
    this.send(ws, ['EOSE', subId]);
    mine.set(subId, filters);
    subs.set(meta.conn, mine);
    this.persistSubsAttachment(ws, meta, mine);
  }

  broadcast(ev) {
    const subs = this.loadSubs();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      const conn = att?.conn;
      const mine = subs.get(conn);
      if (!mine) continue;
      for (const [subId, filters] of mine) {
        if (filters.some((f) => matches(f, ev) && this.canRead(ev, att, f))) this.send(ws, ['EVENT', subId, ev]);
      }
    }
  }

  forget(ws) {
    const conn = ws.deserializeAttachment()?.conn;
    if (!conn) return;
    this.loadSubs().delete(conn);
  }

  async webSocketClose(ws, code) {
    this.forget(ws);
    try {
      ws.close(code === 1005 ? 1000 : code, 'au revoir');
    } catch {
      /* déjà fermée */
    }
  }

  async webSocketError(ws) {
    this.forget(ws);
  }

  /** Ménage horaire : expirés (NIP-40), vieux messages. */
  async alarm() {
    try {
      const t = now();
      const old = t - this.cfg.retentionDays * 86400;
      const doomed = this.sql
        .exec(
          `SELECT id FROM events WHERE (expiration IS NOT NULL AND expiration <= ?)
           OR (created_at < ? AND NOT (kind IN (0, 3) OR (kind >= 10000 AND kind < 20000) OR (kind >= 30000 AND kind < 40000))) LIMIT 500`,
          t,
          old,
        )
        .toArray();
      for (const r of doomed) this.remove(r.id);
      await this.ctx.storage.setAlarm(Date.now() + (doomed.length === 500 ? 300_000 : 3600_000));
    } catch {
      /* quota temporaire */
    }
  }
}
