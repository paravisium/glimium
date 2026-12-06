/**
 * Glimium — signature réseau (v2, fil neuf).
 * Chaque note publiée porte le hashtag `#glimium-v2`, la signature de transport
 * `["net", "glimium-v2"]` et l’identifiant client. Un hashtag seul ne suffit pas :
 * on ignore le bruit du reste du réseau ouvert et les anciens fils (#glimium, #catacombium, #agarta).
 */
export const SWARM_TAG = 'glimium-v2';
export const SWARM_NET = 'glimium-v2';
export const SWARM_CLIENT = 'GLIMIUM';

/** Anciens réseaux coupés (fil v2 totalement neuf). */
export const PREVIOUS_NETWORKS: readonly { client: string; tag: string; net: string }[] = [];

/** Anciennes signatures AGARTA coupées. */
export const LEGACY_TAGS: readonly string[] = [];
export const LEGACY_CLIENTS: readonly string[] = [];

/** Tous les hashtags à écouter sur les relais. */
export const LISTEN_TAGS = [SWARM_TAG];

/** Salons thématiques natifs. */
export const ROOM_LIVE = 'catacomb-direct';
export const ROOMS = [
  { id: 'catacomb-actu', title: 'Actu', about: 'Ce qui se passe, vérifié ensemble.' },
  { id: 'catacomb-tech', title: 'Tech', about: 'Outils, protocoles, entraide.' },
  { id: 'catacomb-debats', title: 'Débats', about: 'Les idées qui fâchent, sans censure.' },
  { id: ROOM_LIVE, title: 'En direct', about: 'Salon audio : on parle en vrai.' },
] as const;
export type RoomId = (typeof ROOMS)[number]['id'];
export const ROOM_IDS: string[] = ROOMS.map((r) => r.id);
export const ROOM_PREFIX = 'catacomb-';
/** Anciens salons, toujours lus. */
export const LEGACY_ROOM_MAP: Record<string, string> = {
  'agora-veille': 'catacomb-actu',
  'agora-libertes': 'catacomb-tech',
  'agora-voix': 'catacomb-debats',
  live: ROOM_LIVE,
};

export function isRoomTag(value?: string): boolean {
  if (!value) return false;
  return value.startsWith(ROOM_PREFIX) || value in LEGACY_ROOM_MAP;
}

/** Comptes publics des anciens starter packs — hors réseau Glimium. */
export const PUBLIC_STARTER_PUBKEYS = new Set<string>([
  '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d',
  '82341f882b6eabcd2ba7f1ef90bab66268da959444e4c6789e24f4b1392922af',
  '6e468422dfb74a5738702a8823b9b28168abab8655faacb6853cd0ee15deee93',
  '04c915daefee38317fa734444acee390a8269fe5810b2241e2736dfe985a32aa',
  'eab0e756d32b80bcd464f3d844b80403041e3aaeb6ba4aaa2fdf4cd93071ae48',
  '72316547c6b28207fe16e7ae87b26a2a7b9b90b7246a44731f0cf5ae58018f52',
  '1bc70a0148b3f316da8d8dff90dc80877e36c7eb64e3d8f2f1d46a81f99a5e1e',
  'c9fc32c9c7ff81b0e5a56723e5295c013a0e528ca4a3731d25a5c4c853a3e2e6',
]);

function tagValues(tags: string[][], name: string): string[] {
  return tags.filter((t) => t[0] === name && t[1]).map((t) => t[1]);
}

export function swarmNoteTags(extra: string[][] = []): string[][] {
  const tags = [...extra];
  if (!tags.some((t) => t[0] === 't' && t[1] === SWARM_TAG)) tags.unshift(['t', SWARM_TAG]);
  if (!tags.some((t) => t[0] === 'net' && t[1] === SWARM_NET)) tags.push(['net', SWARM_NET]);
  if (!tags.some((t) => t[0] === 'client' && t[1] === SWARM_CLIENT)) tags.push(['client', SWARM_CLIENT]);
  return tags;
}

/** Vrai nœud Glimium (ou Catacombium) : hashtag + identifiant client (ou ancienne signature). */
export function isSwarmNote(tags: string[][]): boolean {
  const client = tagValues(tags, 'client');
  const ts = tagValues(tags, 't');
  const nets = tagValues(tags, 'net');
  if (client.includes(SWARM_CLIENT)) return ts.includes(SWARM_TAG) || nets.includes(SWARM_NET);
  for (const n of PREVIOUS_NETWORKS) {
    if (client.includes(n.client)) return ts.includes(n.tag) || nets.includes(n.net);
  }
  if (client.some((c) => LEGACY_CLIENTS.includes(c))) return ts.some((t) => LEGACY_TAGS.includes(t));
  return false;
}

/** Hashtag public posé par quelqu’un d’extérieur, sans la signature client. */
export function hasPublicSwarmTag(tags: string[][]): boolean {
  const ts = tagValues(tags, 't');
  return ts.some((t) => LISTEN_TAGS.includes(t)) && !isSwarmNote(tags);
}

/** Anciens hashtags / signatures réseau retirés lors du passage en v2. */
const RETIRED_TAGS = new Set(['glimium', 'catacombium', 'agarta', 'agarta.app']);
const RETIRED_NETS = new Set(['glimium-v1', 'catacombnet-v1']);

/** Vrai pour une ancienne publication v1 / Catacombium / AGARTA (y compris nos propres anciens posts). */
export function isRetiredNote(tags: string[][]): boolean {
  if (isSwarmNote(tags)) return false;
  const ts = tagValues(tags, 't');
  const nets = tagValues(tags, 'net');
  return ts.some((t) => RETIRED_TAGS.has(t)) || nets.some((n) => RETIRED_NETS.has(n));
}

export function isNetworkNote(event: { pubkey: string; tags: string[][] }, self?: string | null): boolean {
  if (isRetiredNote(event.tags)) return false;
  if (self && event.pubkey === self) return true;
  return isSwarmNote(event.tags);
}

export function sanitizeFollows(pubkeys: string[]): string[] {
  return [...new Set(pubkeys.filter((p) => p && !PUBLIC_STARTER_PUBKEYS.has(p)))];
}
