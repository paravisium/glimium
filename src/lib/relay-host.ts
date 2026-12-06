/**
 * Appli bureau : servir de relais d'appel pour ses contacts (src-tauri/src/relay.rs).
 * Quand le relais est prêt, on envoie à chaque contact (et à soi-même) des identifiants
 * temporaires, chiffrés comme un message privé (kind 21430, §6 bis).
 */
import { useApp } from '@/store/app';
import { sendCallSignal, useChat } from '@/store/chat';
import { saveRelayOffer } from '@/core/call/peer-relays';
import { isGroupKey } from '@/store/groups';

export interface RelayHostStatus {
  enabled: boolean;
  state: 'off' | 'starting' | 'ready' | 'unreachable' | 'error';
  port: number;
  publicIp?: string | null;
  upnp: boolean;
  error?: string | null;
  active: number;
  urls: string[];
  username?: string | null;
  credential?: string | null;
  until?: number | null;
}

const SHARED_KEY = 'glimium.relayShared';
const MAX_CONTACTS = 40;
const RESHARE_S = 2 * 86400;

export const relayHostAvailable = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: inv } = await import('@tauri-apps/api/core');
  return inv<T>(cmd, args);
}

export const relayHostStatus = () => invoke<RelayHostStatus>('relay_status');
export const setRelayHost = (enabled: boolean) => invoke<RelayHostStatus>('set_relay', { enabled });
export async function revokeRelayHost(): Promise<void> {
  await invoke('relay_revoke');
  try {
    localStorage.removeItem(SHARED_KEY);
  } catch {
    /* rien */
  }
}

export function sharedCount(): number {
  try {
    return Number(JSON.parse(localStorage.getItem(SHARED_KEY) || '{}').n) || 0;
  } catch {
    return 0;
  }
}

let sharing = false;

/**
 * Envoie des identifiants par contact (audit M5) uniquement aux contacts réciproques /
 * conversations DM réelles (jamais aux simples suivis de packs de démarrage).
 */
export async function shareRelayIfNeeded(force = false): Promise<number> {
  if (!relayHostAvailable() || sharing) return 0;
  const st = await relayHostStatus().catch(() => null);
  if (!st || st.state !== 'ready' || !st.username || !st.credential || !st.until || !st.urls.length) return 0;
  const { pubkey, follows } = useApp.getState();
  if (!pubkey) return 0;
  const { threads, blocked } = useChat.getState();
  const followSet = new Set(follows);
  // Uniquement les contacts suivis avec lesquels une vraie conversation DM a déjà eu lieu.
  const trustedPeers = Object.entries(threads)
    .filter(([peer, msgs]) => peer !== pubkey && !isGroupKey(peer) && !blocked[peer] && followSet.has(peer) && msgs.some((m) => m.mine) && msgs.some((m) => !m.mine))
    .map(([peer]) => peer)
    .slice(0, MAX_CONTACTS);
  let last: { username?: string; at?: number; n?: number } = {};
  try {
    last = JSON.parse(localStorage.getItem(SHARED_KEY) || '{}');
  } catch {
    /* premier partage */
  }
  const now = Math.floor(Date.now() / 1000);
  if (!force && last.username === st.username && now - (last.at || 0) < RESHARE_S && (last.n || 0) >= trustedPeers.length) return 0;
  sharing = true;
  try {
    const makePayload = async (peer: string) => {
      const perPeer = await invoke<{ username: string; credential: string; until: number }>('relay_credentials_for', { peer }).catch(() => null);
      return {
        type: 'relay-offer' as const,
        urls: st.urls,
        username: perPeer?.username ?? st.username!,
        credential: perPeer?.credential ?? st.credential!,
        until: perPeer?.until ?? st.until!,
      };
    };
    const selfPayload = await makePayload(pubkey);
    // Ce PC lui-même : utilisable tout de suite, sans attendre l'aller-retour par les relais.
    saveRelayOffer(pubkey, JSON.stringify(selfPayload));
    const targets = [pubkey, ...trustedPeers];
    let n = 0;
    for (let i = 0; i < targets.length; i += 4) {
      const res = await Promise.all(
        targets.slice(i, i + 4).map(async (p) => {
          const pl = p === pubkey ? selfPayload : await makePayload(p);
          return sendCallSignal(p, pl).catch(() => 0);
        }),
      );
      n += res.filter((r) => r > 0).length;
    }
    localStorage.setItem(SHARED_KEY, JSON.stringify({ username: st.username, at: now, n: Math.max(0, n - 1) }));
    return n;
  } finally {
    sharing = false;
  }
}

let timer = 0;
/** À l'ouverture de l'appli : vérifie toutes les 15 min s'il faut (re)partager. */
export function startRelaySharing(): void {
  if (!relayHostAvailable() || timer) return;
  const tick = () => void shareRelayIfNeeded().catch(() => 0);
  window.setTimeout(tick, 8000);
  timer = window.setInterval(tick, 15 * 60_000);
}
