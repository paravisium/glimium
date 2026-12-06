import { relayHub } from '@/core/network/relay-pool';
import { FOLLOWS_HANDOFF_D, PRIVATE_FOLLOWS_D } from '@/core/network/private-follows';
import { isSwarmNote, LISTEN_TAGS, sanitizeFollows } from '@/core/swarm';

/** Starter packs NIP-51 publiés par le réseau Catacombium (#catacomb-actu, #catacomb-tech…). */
export async function fetchCatacombFollowLists(packIds: string[] = []): Promise<string[]> {
  const events = await relayHub.query({ kinds: [30000], '#t': LISTEN_TAGS, limit: 40 });
  const pubs: string[] = [];
  for (const ev of events) {
    if (!isSwarmNote(ev.tags)) continue;
    const d = ev.tags.find((t) => t[0] === 'd')?.[1] ?? '';
    // Listes chiffrées Glimium : jamais des packs de démarrage.
    if (d === PRIVATE_FOLLOWS_D || d === FOLLOWS_HANDOFF_D) continue;
    if (packIds.length && d && !packIds.some((id) => d.includes(id))) continue;
    for (const t of ev.tags) {
      if (t[0] === 'p' && t[1] && /^[0-9a-f]{64}$/i.test(t[1])) pubs.push(t[1].toLowerCase());
    }
  }
  return sanitizeFollows(pubs);
}
