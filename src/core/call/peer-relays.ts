/**
 * Relais d'appel prêtés par les contacts (GLIMIUM-PROTOCOLE.md §6 bis).
 *
 * Un contact dont l'appli bureau sert de relais nous envoie, chiffrés, des identifiants TURN
 * temporaires (kind 21430). On ne les accepte que de nos contacts (ou de nous-mêmes : notre
 * propre PC sert alors de relais à notre téléphone). Rien n'est jamais montré dans la discussion.
 */
import type { IceServer } from './ice';
import { isLocalHost } from '@/lib/local-net';

export interface PeerRelay {
  urls: string[];
  username: string;
  credential: string;
  until: number;
  /** Reçu le (secondes). */
  at: number;
}

const KEY = 'glimium.peerRelays';
const MAX = 40;

function read(): Record<string, PeerRelay> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function write(v: Record<string, PeerRelay>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* stockage plein : tant pis */
  }
}

/** Hôte public ? (on refuse qu'un contact nous fasse viser le réseau local.) */
export function publicHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!h || isLocalHost(h)) return false;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    return true;
  }
  if (h.includes(':')) return !(h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:'));
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h);
}

/** Valide le contenu d'une offre reçue. null = refusée. */
export function parseRelayOffer(content: string, now = Math.floor(Date.now() / 1000)): Omit<PeerRelay, 'at'> | null {
  let v: Partial<PeerRelay>;
  try {
    v = JSON.parse(content);
  } catch {
    return null;
  }
  if (!v || typeof v.username !== 'string' || typeof v.credential !== 'string' || typeof v.until !== 'number') return null;
  if (v.until <= now || v.until > now + 30 * 86400) return null;
  if (v.username.length > 128 || v.credential.length > 256) return null;
  const urls = (Array.isArray(v.urls) ? v.urls : [])
    .filter((u): u is string => typeof u === 'string' && u.length < 200)
    .filter((u) => {
      const m = u.match(/^turns?:(\[[^\]]+\]|[^:?]+)(:\d+)?(\?transport=(udp|tcp))?$/i);
      return !!m && publicHost(m[1]);
    })
    .slice(0, 4);
  if (!urls.length) return null;
  return { urls, username: v.username, credential: v.credential, until: v.until };
}

export function saveRelayOffer(from: string, content: string): boolean {
  const offer = parseRelayOffer(content);
  if (!offer) return false;
  const all = read();
  all[from] = { ...offer, at: Math.floor(Date.now() / 1000) };
  const keep = Object.entries(all)
    .filter(([, r]) => r.until > Date.now() / 1000)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX);
  write(Object.fromEntries(keep));
  return true;
}

export function forgetRelay(from: string): void {
  const all = read();
  delete all[from];
  write(all);
}

/**
 * Relais utilisables (audit M6) : uniquement mon propre relais ou celui du correspondant appelé,
 * jamais le relais d'un tiers (qui apprendrait sinon l'IP et l'horaire d'un appel avec quelqu'un d'autre).
 */
export function relaysFor(me: string | null, peer: string | null, now = Math.floor(Date.now() / 1000)): IceServer[] {
  const all = Object.entries(read()).filter(([, r]) => r.until > now + 60);
  const pick: [string, PeerRelay][] = [];
  for (const who of [me, peer]) {
    if (!who) continue;
    const hit = all.find(([k]) => k === who);
    if (hit && !pick.some(([k]) => k === hit[0])) pick.push(hit);
  }
  return pick.map(([, r]) => ({ urls: r.urls, username: r.username, credential: r.credential }));
}

export function relayCount(now = Math.floor(Date.now() / 1000)): number {
  return Object.values(read()).filter((r) => r.until > now).length;
}
