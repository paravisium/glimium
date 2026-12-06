import type { Event as NostrEvent } from 'nostr-tools';
import { verifyEvent } from 'nostr-tools/pure';

export type MeshMode = 'online' | 'offline' | 'mesh';

export interface OfflineMeshPacket {
  v: number;
  app: string;
  origin: string;
  npub: string;
  relays?: string[];
  events?: NostrEvent[];
  t: number;
}

const CHANNEL = 'catacomb-mesh';

export function detectMeshMode(online = navigator.onLine): MeshMode {
  return online ? 'online' : 'mesh';
}

export function lanGuesses(): string[] {
  return ['192.168.43.', '172.20.10.', '192.168.1.', '10.0.0.'];
}

export async function probeLocalPeers(port = 5173): Promise<string[]> {
  const found: string[] = [];
  const bases = ['192.168.1', '192.168.0', '192.168.43', '172.20.10', '10.0.0'];
  const tails = [1, 2, 3, 4, 5, 10, 11, 20, 50, 100, 101, 150, 200, 254];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    await Promise.all(
      bases.flatMap((base) =>
        tails.map(async (n) => {
          const host = `${base}.${n}`;
          try {
            await fetch(`http://${host}:${port}/manifest.webmanifest`, {
              mode: 'no-cors',
              signal: ctrl.signal,
            });
            found.push(host);
          } catch {
            /* pas de pair */
          }
        }),
      ),
    );
  } finally {
    clearTimeout(timer);
  }
  return [...new Set(found)];
}

export function buildSharePayload(
  origin: string,
  npub?: string,
  relays: string[] = [],
  events: NostrEvent[] = [],
): string {
  const cleanEvents = events.slice(0, 8).map((e) => ({
    id: e.id,
    pubkey: e.pubkey,
    created_at: e.created_at,
    kind: e.kind,
    tags: e.tags,
    content: e.content,
    sig: e.sig,
  }));
  const pkt: OfflineMeshPacket = {
    v: 1,
    app: 'CATACOMBIUM',
    origin,
    npub: npub ?? '',
    relays: relays.slice(0, 6),
    events: cleanEvents,
    t: Date.now(),
  };
  return JSON.stringify(pkt);
}

export function parseOfflinePacket(raw: string): {
  relays: string[];
  events: NostrEvent[];
  npub?: string;
  origin?: string;
} {
  const cleaned = raw.trim().replace(/^(?:CATACOMB|AGARTA)\/\d+\/\d+\//, '');
  const parsed = JSON.parse(cleaned) as Partial<OfflineMeshPacket> & Partial<NostrEvent>;
  if (parsed.id && parsed.sig && typeof parsed.kind === 'number') {
    const ev = parsed as NostrEvent;
    return {
      relays: [],
      events: verifyEvent(ev) ? [ev] : [],
    };
  }
  const events = (parsed.events ?? []).filter((ev) => {
    try {
      return Boolean(ev?.id && ev?.sig && verifyEvent(ev));
    } catch {
      return false;
    }
  });
  const relays = (parsed.relays ?? []).filter((r) => typeof r === 'string' && r.startsWith('wss://'));
  return {
    relays,
    events,
    npub: typeof parsed.npub === 'string' ? parsed.npub : undefined,
    origin: typeof parsed.origin === 'string' ? parsed.origin : undefined,
  };
}

export function broadcastMeshPacket(payload: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage(JSON.parse(payload));
    ch.close();
  } catch {
    /* canal indisponible */
  }
}

export function startMeshSync(onPacket: (raw: string) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const ch = new BroadcastChannel(CHANNEL);
  ch.onmessage = (ev) => {
    try {
      onPacket(typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data));
    } catch {
      /* */
    }
  };
  return () => ch.close();
}

export async function pullLanPacks(hosts: string[]): Promise<string[]> {
  const ports = [5173, 4173, 8080, 3000];
  const packs: string[] = [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try {
    await Promise.all(
      hosts.flatMap((host) =>
        ports.map(async (port) => {
          try {
            const res = await fetch(`http://${host}:${port}/agarta-pack.json`, {
              cache: 'no-store',
              signal: ctrl.signal,
            });
            if (!res.ok) return;
            const text = await res.text();
            if (text.includes('"app"') || text.startsWith('{')) packs.push(text);
          } catch {
            /* hôte sourd */
          }
        }),
      ),
    );
  } finally {
    clearTimeout(timer);
  }
  return packs;
}

export async function startMeshWatch(): Promise<string[]> {
  return probeLocalPeers();
}
