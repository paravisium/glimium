import { SimplePool, type Event as NostrEvent, type Filter } from 'nostr-tools';
import { verifyEvent } from 'nostr-tools/pure';
import { FALLBACK_RELAYS } from '@/core/network/deaddrop';
import { isAllowedRelayUrl } from '@/lib/local-net';

/** Jamais de relais en clair (ws://) vers Internet, d'où qu'il vienne (réglages, profils de contacts…). */
const safe = (urls: string[]) => urls.filter(isAllowedRelayUrl);

export type RelayStatus = 'connecting' | 'open' | 'closed';

export interface RelayState {
  url: string;
  status: RelayStatus;
}

type SubHandler = (event: NostrEvent, relay: string) => void;

class RelayHub {
  private pool = new SimplePool({ enableReconnect: true });
  private urls = [...FALLBACK_RELAYS];
  private statuses = new Map<string, RelayStatus>();
  private listeners = new Set<(s: RelayState[]) => void>();
  private abortors: AbortController[] = [];
  private lastEventAt = Date.now();

  lastActivityAt(): number {
    return this.lastEventAt;
  }

  hasOpenRelay(): boolean {
    return this.urls.some((u) => this.statuses.get(u) === 'open');
  }

  /** Ferme les sockets zombies (veille, reprise réseau Linux) et recrée un pool neuf. */
  resetPool(): void {
    try {
      this.pool.close(this.urls);
    } catch {
      /* pool déjà fermé */
    }
    this.pool = new SimplePool({ enableReconnect: true });
    for (const url of this.urls) this.statuses.set(url, 'connecting');
    this.emit();
  }

  list(): string[] {
    return [...this.urls];
  }

  snapshot(): RelayState[] {
    return this.urls.map((url) => ({
      url,
      status: this.statuses.get(url) ?? 'connecting',
    }));
  }

  onStatus(fn: (s: RelayState[]) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  private emit() {
    const snap = this.snapshot();
    for (const fn of this.listeners) fn(snap);
  }

  setRelays(urls: string[]) {
    const next = [...new Set(safe(urls))];
    if (next.length) this.urls = next;
    this.emit();
  }

  addRelay(url: string) {
    if (!isAllowedRelayUrl(url)) return;
    if (!this.urls.includes(url)) {
      this.urls.push(url);
      this.emit();
    }
  }

  async get(filter: Filter): Promise<NostrEvent | null> {
    try {
      const ev = await this.pool.get(this.urls, filter, { maxWait: 4000 });
      return ev && strictVerifyEvent(ev) ? ev : null;
    } catch {
      return null;
    }
  }

  async query(filter: Filter): Promise<NostrEvent[]> {
    try {
      const raw = await this.pool.querySync(this.urls, filter, { maxWait: 5000 });
      const out = raw.filter(strictVerifyEvent);
      if (out.length) return out;
    } catch {
      /* fallback HTTP */
    }
    return this.httpQuery(filter);
  }

  async search(q: string): Promise<NostrEvent[]> {
    const query = q.trim();
    if (query.length < 2) return [];
    const tag = query.replace(/^#/, '').toLowerCase();
    const [viaNip50, viaTag] = await Promise.all([
      query.length >= 3 ? this.query({ kinds: [1], search: query, limit: 30 }) : Promise.resolve([]),
      this.query({ kinds: [1], '#t': [tag], limit: 25 }),
    ]);
    const seen = new Set<string>();
    const out: NostrEvent[] = [];
    for (const ev of [...viaNip50, ...viaTag]) {
      if (ev?.id && !seen.has(ev.id)) {
        seen.add(ev.id);
        out.push(ev);
      }
    }
    return out;
  }

  private httpUrls(): string[] {
    return this.urls.map((u) => u.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'));
  }

  async httpQuery(filter: Filter): Promise<NostrEvent[]> {
    const out: NostrEvent[] = [];
    const seen = new Set<string>();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      await Promise.all(
        this.httpUrls()
          .slice(0, 4)
          .map(async (url) => {
            try {
              const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/nostr+json, application/json' },
                body: JSON.stringify(['REQ', 'glimium-http', filter]),
                signal: ctrl.signal,
              });
              if (!res.ok) return;
              const text = await res.text();
              const lines = text
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean);
              const chunks = lines.length > 1 ? lines : [text];
              for (const chunk of chunks) {
                try {
                  const msg = JSON.parse(chunk) as unknown;
                  const event = extractHttpEvent(msg);
                  if (event && !seen.has(event.id)) {
                    seen.add(event.id);
                    out.push(event);
                  }
                } catch {
                  /* ligne ignorée */
                }
              }
            } catch {
              /* relais HTTP sourd */
            }
          }),
      );
    } finally {
      clearTimeout(timer);
    }
    return out;
  }

  async publish(event: NostrEvent, relays = this.urls): Promise<number> {
    const targets = safe(relays.length ? relays : this.urls);
    const results = await Promise.allSettled(this.pool.publish(targets, event, { maxWait: 8000 }));
    let ok = results.filter((r) => r.status === 'fulfilled').length;
    if (ok === 0) ok = await this.httpPublish(event, targets);
    return ok;
  }

  async httpPublish(event: NostrEvent, relays = this.urls): Promise<number> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    let ok = 0;
    try {
      await Promise.all(
        safe(relays).slice(0, 6).map(async (wss) => {
          const url = wss.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
          try {
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/nostr+json, application/json' },
              body: JSON.stringify(['EVENT', event]),
              signal: ctrl.signal,
            });
            if (!res.ok) return;
            const text = await res.text();
            if (/ok/i.test(text) || res.status === 200) ok += 1;
          } catch {
            /* HTTP sourd */
          }
        }),
      );
    } finally {
      clearTimeout(timer);
    }
    return ok;
  }

  subscribe(filters: Filter[], onEvent: SubHandler, relays = this.urls): () => void {
    const targets = safe(relays.length ? relays : this.urls);
    for (const url of targets) this.statuses.set(url, 'connecting');
    this.emit();

    const localSeen = new Set<string>();
    const onevent = (event: NostrEvent) => {
      this.lastEventAt = Date.now();
      if (!event?.id || !event.sig || localSeen.has(event.id)) return;
      if (!strictVerifyEvent(event)) return;
      localSeen.add(event.id);
      if (localSeen.size > 40_000) localSeen.clear();
      onEvent(event, '');
    };

    const closers = filters.map((filter) =>
      this.pool.subscribeMany(targets, filter, {
        onevent,
        oneose: () => {
          this.lastEventAt = Date.now();
          for (const url of targets) this.statuses.set(url, 'open');
          this.emit();
        },
        onclose: () => {
          for (const url of targets) {
            if (this.statuses.get(url) === 'open') this.statuses.set(url, 'closed');
          }
          this.emit();
        },
      }),
    );

    return () => {
      for (const sub of closers) sub.close();
    };
  }

  startHttpPoll(filters: Filter[], onEvent: SubHandler): () => void {
    let stop = false;
    const pollSeen = new Set<string>();
    const tick = async () => {
      if (stop) return;
      const anyOpen = this.urls.some((u) => this.statuses.get(u) === 'open');
      if (anyOpen) return;
      const evs = await this.httpQuery(filters[0] ?? { kinds: [1], limit: 20 });
      for (const ev of evs) {
        if (pollSeen.has(ev.id)) continue;
        pollSeen.add(ev.id);
        if (pollSeen.size > 4000) pollSeen.clear();
        onEvent(ev, 'http');
      }
    };
    const id = window.setInterval(() => void tick(), 15000);
    void tick();
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }

  close() {
    this.pool.close(this.urls);
    for (const a of this.abortors) a.abort();
    this.abortors = [];
  }
}

/** Vérification Schnorr stricte (strip le cache interne `[verifiedSymbol]` de nostr-tools). */
function strictVerifyEvent(ev: NostrEvent): boolean {
  if (!ev?.id || !ev.sig) return false;
  try {
    return verifyEvent({
      id: ev.id,
      pubkey: ev.pubkey,
      created_at: ev.created_at,
      kind: ev.kind,
      tags: ev.tags,
      content: ev.content,
      sig: ev.sig,
    });
  } catch {
    return false;
  }
}

function extractHttpEvent(msg: unknown): NostrEvent | null {
  if (!msg || typeof msg !== 'object') return null;
  let ev: NostrEvent | null = null;
  if (Array.isArray(msg) && msg[0] === 'EVENT' && msg[2] && typeof msg[2] === 'object') {
    ev = msg[2] as NostrEvent;
  } else {
    const rec = msg as { id?: string; kind?: number; pubkey?: string; sig?: string };
    if (rec.id && typeof rec.kind === 'number' && rec.pubkey) ev = msg as NostrEvent;
  }
  // Sans verifyEvent, un relais HTTP peut forger profils / follows / migrations.
  if (!ev) return null;
  return strictVerifyEvent(ev) ? ev : null;
}

export const relayHub = new RelayHub();
