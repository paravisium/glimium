import { resolveTxt } from '@/core/network/doh-resolver';
import { decodeDrops, type VerifiedDrop } from '@/core/network/drop-codec';
import {
  DROP_ENS_NAMES,
  DROP_ENS_TEXT_KEY,
  DROP_HTTPS_URLS,
  DROP_NOSTR_D,
  DROP_PUBLISHER_PUBKEYS,
  DROP_TXT_HOSTS,
  LEGACY_PLAIN_URLS,
} from '@/core/network/drop-config';
import { isRetiredEndpoint } from '../../lib/local-net';
import { ensText } from '@/core/network/ens';
import { getMeta, setMeta } from '@/core/storage/dexie-db';

/** Relais officiels Glimium, toujours en tête de liste (prioritaires). */
export const PRIORITY_RELAYS = [
  'wss://relay.paravisium.com',
];

export const FALLBACK_RELAYS = [
  ...PRIORITY_RELAYS,
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.nostr.band',
  'wss://nostr.wine',
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://relay.snort.social',
  'wss://nostr.mom',
  'wss://relay.nostr.bg',
];

export type DropChannel = 'https' | 'dns' | 'ens' | 'nostr' | 'legacy';

export interface DropReport {
  relays: string[];
  /** Canaux qui ont livré une liste signée valide. */
  channels: DropChannel[];
  /** Date de la liste signée retenue (0 si aucune). */
  signedAt: number;
}

const WSS_RE = /wss:\/\/[^\s"'<>,;]+/gi;

async function fetchText(url: string, ms = 3000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
    return res.ok ? await res.text() : '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cherche une liste de relais dans toutes les boîtes aux lettres en parallèle.
 * `nostrQuery` permet de lire aussi l’événement signé publié sur les relais encore joignables.
 */
export async function fetchDeadDrops(
  nostrQuery?: (filter: { kinds: number[]; authors: string[]; '#d': string[]; limit: number }) => Promise<{ content: string }[]>,
): Promise<DropReport> {
  const trusted = DROP_PUBLISHER_PUBKEYS;
  const found: { drop: VerifiedDrop; channel: DropChannel }[] = [];
  const plain = new Set<string>();

  const collect = async (text: string, channel: DropChannel) => {
    if (!text) return;
    for (const drop of await decodeDrops(text, trusted)) found.push({ drop, channel });
  };

  await Promise.all([
    ...DROP_HTTPS_URLS.map(async (url) => collect(await fetchText(url), 'https')),
    ...DROP_TXT_HOSTS.map(async (host) => {
      const txts = await resolveTxt(host).catch(() => [] as string[]);
      const joined = txts.join('\n');
      await collect(joined, 'dns');
      for (const m of joined.match(WSS_RE) ?? []) plain.add(m);
    }),
    ...DROP_ENS_NAMES.map(async (name) => collect(await ensText(name, DROP_ENS_TEXT_KEY).catch(() => ''), 'ens')),
    nostrQuery && trusted.length
      ? nostrQuery({ kinds: [30078], authors: trusted, '#d': [DROP_NOSTR_D], limit: 5 })
          .then((evs) => collect(evs.map((e) => e.content).join('\n'), 'nostr'))
          .catch(() => undefined)
      : Promise.resolve(),
    ...LEGACY_PLAIN_URLS.map(async (url) => {
      for (const m of (await fetchText(url, 2000)).match(WSS_RE) ?? []) plain.add(m);
    }),
  ]);

  // Protection contre le retour en arrière : une liste plus vieille que la dernière acceptée est ignorée.
  const lastSigned = await getMeta<number>('drops.signedAt', 0);
  const fresh = found.filter((f) => f.drop.t >= lastSigned);
  if (fresh.length) {
    const newest = Math.max(...fresh.map((f) => f.drop.t));
    const winners = fresh.filter((f) => f.drop.t === newest);
    const relays = [...new Set(winners.flatMap((w) => w.drop.relays))];
    await setMeta('drops.signedAt', newest);
    await setMeta('drops.lastRelays', relays);
    return { relays: [...new Set([...PRIORITY_RELAYS, ...relays, ...FALLBACK_RELAYS])].filter((url) => !isRetiredEndpoint(url)).slice(0, 24), channels: [...new Set(winners.map((w) => w.channel))], signedAt: newest };
  }

  // Rien de signé : on garde la dernière liste signée connue, puis les sources historiques en clair.
  const cached = await getMeta<string[]>('drops.lastRelays', []);
  const legacy = [...plain].map((u) => u.replace(/[.,;]+$/, '')).filter((u) => /^wss:\/\/[a-z0-9.-]+/i.test(u));
  return {
    relays: [...new Set([...PRIORITY_RELAYS, ...cached, ...FALLBACK_RELAYS, ...legacy])].filter((url) => !isRetiredEndpoint(url)).slice(0, 24),
    channels: legacy.length ? ['legacy'] : [],
    signedAt: 0,
  };
}
