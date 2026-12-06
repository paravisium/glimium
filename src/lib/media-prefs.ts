/**
 * Choix d’envoi des photos / fichiers en message privé :
 *  - « rapide » : chiffré sur l’appareil puis déposé d’un coup sur un serveur média (comme WhatsApp) ;
 *  - « confidentiel » : tout passe par les relais Nostr, morceau par morceau (aucun serveur média).
 */
import { DEFAULT_BLOSSOM, hostOf, validServer } from '@/core/chat/blossom';

export type MediaMode = 'fast' | 'private';
const KEY = 'glimium.mediaMode';
const KEY_SERVERS = 'glimium.mediaServers';

export function getMediaMode(): MediaMode {
  try {
    return localStorage.getItem(KEY) === 'private' ? 'private' : 'fast';
  } catch {
    return 'fast';
  }
}

export function setMediaMode(m: MediaMode): void {
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* session seulement */
  }
}

/** Serveurs personnels (développeurs, auto-hébergement), essayés avant ceux par défaut. */
export function getCustomServers(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY_SERVERS) || '[]');
    return Array.isArray(v) ? v.filter((s) => typeof s === 'string' && validServer(s)) : [];
  } catch {
    return [];
  }
}

export function setCustomServers(list: string[]): void {
  try {
    localStorage.setItem(KEY_SERVERS, JSON.stringify([...new Set(list.map((s) => s.trim().replace(/\/+$/, '')))].filter(validServer).slice(0, 5)));
  } catch {
    /* session seulement */
  }
}

export function mediaServers(): string[] {
  return [...new Set([...getCustomServers(), ...DEFAULT_BLOSSOM])];
}

/** Hébergeurs connus : on peut télécharger sans révéler son adresse IP à un serveur choisi par l’expéditeur. */
export function trustedMediaHost(url: string): boolean {
  const h = hostOf(url);
  return Boolean(h) && mediaServers().some((s) => hostOf(s) === h);
}
