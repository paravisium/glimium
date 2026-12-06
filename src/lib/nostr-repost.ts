import type { Event as NostrEvent } from 'nostr-tools';

/** Identifiant de la note repartagée (tag e). */
export function originalIdOfRepost(tags: string[][]): string | null {
  return tags.find((t) => t[0] === 'e' && t[1])?.[1] ?? null;
}

/** NIP-18 : le contenu d’un kind 6 est l’événement d’origine en JSON. */
export function serializeRepostedEvent(event: NostrEvent): string {
  return JSON.stringify({
    id: event.id,
    pubkey: event.pubkey,
    created_at: event.created_at,
    kind: event.kind,
    tags: event.tags,
    content: event.content,
    sig: event.sig,
  });
}

export function parseRepostedEvent(content: string): NostrEvent | null {
  const raw = content.trim();
  if (!raw.startsWith('{')) return null;
  try {
    const ev = JSON.parse(raw) as Partial<NostrEvent>;
    if (
      typeof ev.id !== 'string' ||
      typeof ev.pubkey !== 'string' ||
      typeof ev.content !== 'string' ||
      typeof ev.created_at !== 'number' ||
      typeof ev.kind !== 'number' ||
      !Array.isArray(ev.tags)
    ) {
      return null;
    }
    return {
      id: ev.id,
      pubkey: ev.pubkey,
      created_at: ev.created_at,
      kind: ev.kind,
      tags: ev.tags,
      content: ev.content,
      sig: typeof ev.sig === 'string' ? ev.sig : '',
    };
  } catch {
    return null;
  }
}
