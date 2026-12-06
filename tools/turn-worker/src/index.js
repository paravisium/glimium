/**
 * Glimium · relais d'appel (TURN) sur Cloudflare — Worker gratuit.
 *
 * Rôle : quand deux téléphones ne peuvent pas se joindre en direct (4G, box d'opérateur,
 * Wi-Fi d'entreprise), l'appel passe par le TURN de Cloudflare. Ce Worker distribue des
 * identifiants TURN temporaires, et seulement aux comptes Nostr qui signent leur demande
 * (NIP-98) : personne ne peut vider ton quota anonymement.
 *
 * Le son et l'image restent chiffrés de bout en bout (DTLS-SRTP) : ni Cloudflare ni toi ne
 * pouvez les écouter. Le relais voit seulement les adresses IP et le volume échangé.
 *
 * Secrets à définir (wrangler secret put …, ou tableau de bord → Settings → Variables) :
 *   TURN_KEY_ID          identifiant de la clé TURN (Realtime → TURN Server)
 *   TURN_KEY_API_TOKEN   jeton API de cette clé
 * Variables facultatives :
 *   ALLOWED_PUBKEYS      clés publiques hex autorisées, séparées par des virgules
 *                        (vide = refus : aucune clé n’obtient d’identifiants)
 *   TTL                  durée de validité des identifiants en secondes (défaut 7200 = 2 h)
 *   MAX_PER_HOUR         demandes par compte et par heure (défaut 30)
 *   TURN_DAILY_CAP       plafond global d’identifiants délivrés par jour UTC (défaut 500)
 */
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Compteurs en mémoire d’instance : garde-fou, pas une comptabilité globale stricte. */
const hits = new Map();
/** @internal tests */
export function _resetRateLimitsForTests() {
  hits.clear();
}
function limited(pubkey, max) {
  const hour = Math.floor(Date.now() / 3_600_000);
  const k = `${pubkey}:${hour}`;
  const n = (hits.get(k) || 0) + 1;
  hits.set(k, n);
  if (hits.size > 5000) for (const key of hits.keys()) if (!key.endsWith(`:${hour}`)) hits.delete(key);
  return n > max;
}

/** Plafond global quotidien (UTC) : toutes clés confondues. */
function dailyExhausted(cap) {
  const day = new Date().toISOString().slice(0, 10);
  const k = `day:${day}`;
  const n = (hits.get(k) || 0) + 1;
  hits.set(k, n);
  return n > cap;
}

const norm = (u) => u.replace(/\/+$/, '');

/** Vérifie l'en-tête « Authorization: Nostr <base64(event kind 27235)> ». Renvoie la clé publique ou une erreur. */
export function verifyNip98(header, url, method, now = Math.floor(Date.now() / 1000)) {
  if (!header || !header.startsWith('Nostr ')) return { error: 'signature Nostr manquante' };
  let ev;
  try {
    const bin = atob(header.slice(6).trim());
    ev = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return { error: 'en-tête illisible' };
  }
  if (!ev || ev.kind !== 27235 || typeof ev.pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(ev.pubkey)) return { error: 'événement invalide' };
  if (typeof ev.created_at !== 'number' || Math.abs(now - ev.created_at) > 60) return { error: 'demande périmée (horloge ?)' };
  const tag = (k) => (Array.isArray(ev.tags) ? ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1] : undefined);
  if (!tag('u') || norm(tag('u')) !== norm(url)) return { error: 'adresse signée différente' };
  if ((tag('method') || '').toUpperCase() !== method) return { error: 'méthode signée différente' };
  const id = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
  if (id !== ev.id) return { error: 'identifiant incorrect' };
  try {
    if (!schnorr.verify(ev.sig, id, ev.pubkey)) return { error: 'signature fausse' };
  } catch {
    return { error: 'signature fausse' };
  }
  return { pubkey: ev.pubkey };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    if (request.method === 'GET') {
      const ready = !!(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN);
      return json({ service: 'glimium-turn', ready, hint: ready ? 'POST signé NIP-98 pour obtenir des identifiants' : 'secrets TURN_KEY_ID / TURN_KEY_API_TOKEN manquants' });
    }
    if (request.method !== 'POST') return json({ error: 'méthode non prise en charge' }, 405);
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return json({ error: 'relais pas encore configuré' }, 503);

    const auth = verifyNip98(request.headers.get('Authorization'), url.origin + url.pathname, 'POST');
    if (auth.error) return json({ error: auth.error }, 401);

    const allowed = String(env.ALLOWED_PUBKEYS || '')
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    // Vide = refus par défaut (évite qu’une clé jetable vide le quota Cloudflare).
    if (!allowed.length) return json({ error: 'relais fermé : ALLOWED_PUBKEYS non configuré' }, 403);
    if (!allowed.includes(auth.pubkey)) return json({ error: 'compte non autorisé sur ce relais' }, 403);
    if (limited(auth.pubkey, Number(env.MAX_PER_HOUR) || 30)) return json({ error: 'trop de demandes, réessaie plus tard' }, 429);
    const dailyCap = Math.max(1, Number(env.TURN_DAILY_CAP) || 500);
    if (dailyExhausted(dailyCap)) return json({ error: 'plafond quotidien du relais atteint, réessaie demain' }, 429);

    const ttl = Math.min(172800, Math.max(600, Number(env.TTL) || 7200));
    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl }),
    });
    if (!res.ok) return json({ error: `Cloudflare a refusé (${res.status}) : vérifie TURN_KEY_ID et TURN_KEY_API_TOKEN` }, 502);
    const data = await res.json();
    const list = Array.isArray(data.iceServers) ? data.iceServers : data.iceServers ? [data.iceServers] : [];
    // Les navigateurs bloquent le port 53 : inutile de l'annoncer.
    const iceServers = list
      .map((s) => ({ ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)) }))
      .filter((s) => s.urls.length);
    return json({ iceServers, ttl });
  },
};
