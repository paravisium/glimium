import MiniSearch from 'minisearch';
import type { StoredEvent, ProfileRow } from '@/core/storage/dexie-db';

export interface SearchHit {
  id: string;
  kind: 'note' | 'profile';
  title: string;
  snippet: string;
}

function tokenize(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const notes = new MiniSearch<StoredEvent & { text: string }>({
  fields: ['content', 'text', 'pubkey'],
  storeFields: ['id', 'content', 'pubkey', 'created_at'],
  searchOptions: { fuzzy: 0.2, prefix: true },
  tokenize,
});

const people = new MiniSearch<ProfileRow & { text: string }>({
  fields: ['name', 'display_name', 'about', 'nip05', 'text'],
  storeFields: ['pubkey', 'name', 'display_name', 'about'],
  searchOptions: { fuzzy: 0.2, prefix: true },
  tokenize,
});

export function indexNote(event: StoredEvent): void {
  if (event.kind !== 1 && event.kind !== 42) return;
  const doc = { ...event, text: event.content };
  if (notes.has(event.id)) notes.replace(doc);
  else notes.add(doc);
}

export function discardNote(id: string): void {
  if (notes.has(id)) notes.discard(id);
}

export function indexProfile(profile: ProfileRow): void {
  const doc = { ...profile, id: profile.pubkey, text: `${profile.name} ${profile.display_name} ${profile.about}` };
  if (people.has(profile.pubkey)) people.replace(doc);
  else people.add(doc);
}

export function searchLocal(query: string): SearchHit[] {
  const q = query.trim();
  if (q.length < 2) return [];
  const a = notes.search(q).slice(0, 12).map((r) => ({
    id: String(r.id),
    kind: 'note' as const,
    title: 'Note',
    snippet: String(r.content ?? '').slice(0, 140),
  }));
  const b = people.search(q).slice(0, 8).map((r) => ({
    id: String(r.pubkey),
    kind: 'profile' as const,
    title: String(r.display_name || r.name || r.pubkey.slice(0, 8)),
    snippet: String(r.about ?? '').slice(0, 140),
  }));
  return [...b, ...a];
}
