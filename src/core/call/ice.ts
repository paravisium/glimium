/**
 * Serveurs ICE pour les appels.
 *  - STUN publics : suffisent quand au moins un des deux réseaux est « ouvert » (box classique).
 *  - TURN (relais) : indispensable en 4G / CGNAT / Wi-Fi d'entreprise. Le flux reste chiffré
 *    de bout en bout (DTLS-SRTP) : le relais transporte sans pouvoir écouter.
 *
 * Deux façons d'avoir un TURN :
 *  1. un « service d'identifiants » (ex. le Worker Cloudflare de tools/turn-worker) : on lui
 *     demande des identifiants temporaires avec une requête signée NIP-98 ;
 *  2. un serveur fixe (coturn sur un VPS) avec identifiant / mot de passe.
 */
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { relaysFor } from './peer-relays';

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface TurnPrefs {
  /** URL https du service d'identifiants TURN (NIP-98). */
  service?: string;
  /** Serveur TURN fixe. */
  servers?: IceServer[];
  /** Toujours passer par un relais : mon adresse IP reste cachée à mon correspondant. */
  forceRelay?: boolean;
}

export const DEFAULT_STUN: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
/** Service d'identifiants TURN par défaut (vide tant qu'aucun n'est déployé). */
export const DEFAULT_TURN_SERVICE = '';

const KEY = 'glimium.turn';

export function getTurnPrefs(): TurnPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function setTurnPrefs(p: TurnPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* session seulement */
  }
  cache = null;
}

/** Les navigateurs bloquent le port 53 : on retire ces adresses pour ne pas attendre pour rien. */
export function cleanIce(list: IceServer[]): IceServer[] {
  return list
    .map((s) => ({ ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => typeof u === 'string' && /^(stun|turns?):/.test(u) && !/:53(\?|$)/.test(u)) }))
    .filter((s) => (s.urls as string[]).length > 0);
}

/** En-tête NIP-98 (kind 27235) : prouve au service qui demande, sans mot de passe. */
export function nip98(url: string, method: string, sk: Uint8Array): string {
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: '', tags: [['u', url], ['method', method]] }, sk);
  const bytes = new TextEncoder().encode(JSON.stringify(ev));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return 'Nostr ' + btoa(bin);
}

let cache: { at: number; ttl: number; servers: IceServer[] } | null = null;

/** Liste complète à donner à RTCPeerConnection. Ne lève jamais : au pire, STUN seul. */
export async function getIceServers(sk: Uint8Array | null, peer: string | null = null): Promise<IceServer[]> {
  const prefs = getTurnPrefs();
  // Ordre d'essai réel décidé par ICE : direct (IPv6 puis IPv4) d'abord, relais en dernier recours.
  const me = sk ? getPublicKey(sk) : null;
  const out = [...DEFAULT_STUN, ...cleanIce(prefs.servers ?? []), ...cleanIce(relaysFor(me, peer))];
  const service = (prefs.service || DEFAULT_TURN_SERVICE).trim();
  if (service && sk && /^https:\/\//.test(service)) {
    if (cache && Date.now() - cache.at < (cache.ttl - 120) * 1000) return [...out, ...cache.servers];
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(service, { method: 'POST', headers: { Authorization: nip98(service, 'POST', sk) }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const j = (await res.json()) as { iceServers?: IceServer[] | IceServer; ttl?: number };
        const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
        const servers = cleanIce(list).filter((s) => (s.urls as string[]).some((u) => u.startsWith('turn')));
        cache = { at: Date.now(), ttl: Math.max(300, Number(j.ttl) || 3600), servers };
        return [...out, ...servers];
      }
    } catch {
      /* service injoignable : on tente quand même en direct */
    }
  }
  return out;
}

/** Vrai si au moins un serveur TURN de la liste fournit un candidat « relay » (5 s max). */
export async function probeTurn(servers: IceServer[], ms = 5000): Promise<boolean> {
  if (typeof RTCPeerConnection === 'undefined' || !servers.length) return false;
  const pc = new RTCPeerConnection({ iceServers: servers, iceTransportPolicy: 'relay' });
  try {
    pc.createDataChannel('probe');
    const found = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      pc.onicecandidate = (e) => {
        if (e.candidate && / typ relay /.test(e.candidate.candidate)) {
          clearTimeout(timer);
          resolve(true);
        } else if (!e.candidate) {
          clearTimeout(timer);
          resolve(false);
        }
      };
    });
    await pc.setLocalDescription(await pc.createOffer());
    return await found;
  } finally {
    pc.close();
  }
}

/** Teste une configuration (service et/ou serveur fixe) sans l'enregistrer. */
export async function testTurn(p: TurnPrefs, sk: Uint8Array | null): Promise<{ ok: boolean; error?: string }> {
  const list = cleanIce(p.servers ?? []);
  const service = (p.service || '').trim();
  if (service) {
    if (!sk) return { ok: false, error: 'locked' };
    try {
      const res = await fetch(service, { method: 'POST', headers: { Authorization: nip98(service, 'POST', sk) } });
      const j = (await res.json().catch(() => ({}))) as { iceServers?: IceServer[] | IceServer; error?: string };
      if (!res.ok) return { ok: false, error: j.error || `HTTP ${res.status}` };
      const got = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
      list.push(...cleanIce(got).filter((s) => (s.urls as string[]).some((u) => u.startsWith('turn'))));
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  if (!list.length) return { ok: false };
  return { ok: await probeTurn(list) };
}
