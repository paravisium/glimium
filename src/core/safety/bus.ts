// Petit relais pour éviter les imports circulaires : ingest → store sécurité.
import type { Event as NostrEvent } from 'nostr-tools';

type Sink = (ev: NostrEvent) => void;
let sink: Sink | null = null;
const early: NostrEvent[] = [];

export function setSafetySink(fn: Sink | null): void {
  sink = fn;
  if (fn) for (const ev of early.splice(0)) fn(ev);
}

export function emitSafety(ev: NostrEvent): void {
  if (sink) sink(ev);
  else if (early.length < 500) early.push(ev);
}
