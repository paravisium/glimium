import type { Event as NostrEvent } from 'nostr-tools';
import { hasDataKey, openJson, sealJson } from '@/core/crypto/data-seal';
import { db, getMeta, setMeta, type OutboxRow, type RelayRouteRow } from '@/core/storage/dexie-db';
import { FALLBACK_RELAYS, PRIORITY_RELAYS } from '@/core/network/deaddrop';
import { relayHub } from '@/core/network/relay-pool';

function outboxStub(event: NostrEvent): NostrEvent {
  return {
    id: event.id,
    pubkey: '',
    created_at: event.created_at,
    kind: event.kind,
    tags: [],
    content: '',
    sig: '',
  };
}

export function parseRelayList(event: NostrEvent): RelayRouteRow | null {
  if (event.kind !== 10002) return null;
  const read: string[] = [];
  const write: string[] = [];
  for (const tag of event.tags) {
    if (tag[0] !== 'r' || !tag[1]) continue;
    const marker = tag[2];
    if (!marker) {
      read.push(tag[1]);
      write.push(tag[1]);
    } else if (marker === 'read') read.push(tag[1]);
    else if (marker === 'write') write.push(tag[1]);
  }
  return {
    pubkey: event.pubkey,
    read_relays: [...new Set(read)],
    write_relays: [...new Set(write)],
    updated_at: event.created_at,
  };
}

export async function rememberRoute(event: NostrEvent): Promise<void> {
  const row = parseRelayList(event);
  if (!row) return;
  const prev = await db.relay_routes.get(row.pubkey);
  if (prev && prev.updated_at > row.updated_at) return;
  await db.relay_routes.put(row);
}

export async function rememberDmRelays(event: NostrEvent): Promise<void> {
  if (event.kind !== 10050) return;
  const prevAt = await getMeta<number>(`dm.relays.at.${event.pubkey}`, 0);
  if (prevAt > event.created_at) return;
  const relays = event.tags.filter((t) => t[0] === 'relay' && t[1]?.startsWith('ws')).map((t) => t[1]);
  if (!relays.length) return;
  await setMeta(`dm.relays.${event.pubkey}`, [...new Set(relays)].slice(0, 8));
  await setMeta(`dm.relays.at.${event.pubkey}`, event.created_at);
}

export async function dmRelaysFor(pubkey: string): Promise<string[]> {
  const listed = await getMeta<string[]>(`dm.relays.${pubkey}`, []);
  const active = relayHub.list().length ? relayHub.list() : FALLBACK_RELAYS;
  return [...new Set([...PRIORITY_RELAYS, ...listed, ...active])].slice(0, 12);
}

export async function relaysFor(pubkey: string, mode: 'read' | 'write'): Promise<string[]> {
  const row = await db.relay_routes.get(pubkey);
  const list = mode === 'read' ? row?.read_relays : row?.write_relays;
  if (list?.length) return list;
  return relayHub.list().length ? relayHub.list() : FALLBACK_RELAYS;
}

export async function enqueueOutbox(event: NostrEvent, not_before?: number): Promise<void> {
  const row: OutboxRow = {
    id: event.id,
    event,
    created_at: event.created_at,
    retry_count: 0,
  };
  if (not_before != null && not_before > 0) {
    row.not_before = not_before;
    // Alerte panique retardée : pas de clair sur disque (clé data-seal du faux compte).
    if (!hasDataKey()) throw new Error('coffre verrouillé');
    const sealed = await sealJson(event);
    row.event = outboxStub(event);
    row.sealed = 1;
    row.blob = sealed.data;
    row.iv = sealed.iv;
  }
  await db.outbox_queue.put(row);
}

function ackCount(result: unknown): number {
  if (typeof result === 'number' && Number.isFinite(result)) return result;
  if (result === true) return 1;
  return 0;
}

/** true si l’entrée peut partir maintenant (pas de not_before, ou déjà écoulé). */
export function isOutboxDue(not_before: number | undefined, nowS = Math.floor(Date.now() / 1000)): boolean {
  return not_before == null || not_before <= nowS;
}

export async function flushOutbox(publish: (ev: NostrEvent) => Promise<unknown>): Promise<number> {
  const pending = await db.outbox_queue.orderBy('created_at').toArray();
  const nowS = Math.floor(Date.now() / 1000);
  let ok = 0;
  for (const row of pending) {
    if (!isOutboxDue(row.not_before, nowS)) continue;
    try {
      let event = row.event;
      if (row.sealed === 1 && row.blob && row.iv) {
        event = await openJson<NostrEvent>(row.blob, row.iv);
      }
      const acks = ackCount(await publish(event));
      if (acks > 0) {
        await db.outbox_queue.delete(row.id);
        ok += 1;
      } else {
        await db.outbox_queue.update(row.id, { retry_count: row.retry_count + 1 });
      }
    } catch {
      await db.outbox_queue.update(row.id, { retry_count: row.retry_count + 1 });
    }
  }
  return ok;
}
