/**
 * Statut « façon MSN » : humeur et morceau en écoute (NIP-38, kind 30315).
 * Public : visible par tout le monde, comme le message perso de MSN.
 */
import { create } from 'zustand';
import { finalizeEvent, getPublicKey, type Event as NostrEvent } from 'nostr-tools/pure';
import { getSecretKey } from '@/core/crypto/vault';
import { relayHub } from '@/core/network/relay-pool';
import { enqueueOutbox, relaysFor } from '@/core/network/gossip-outbox';
import { db } from '@/core/storage/dexie-db';

export interface UserStatus {
  mood: string;
  music: string;
  at: number;
}

const MAX = 80;
const MUSIC_HOURS = 4;
const clean = (s: string) => s.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX);
const asked = new Map<string, number>();

interface StatusState {
  byPubkey: Record<string, UserStatus>;
  ingest: (ev: NostrEvent) => void;
  fetch: (pubkeys: string[]) => Promise<void>;
  publish: (mood: string, music: string) => Promise<void>;
}

function expired(ev: NostrEvent): boolean {
  const exp = Number(ev.tags.find((t) => t[0] === 'expiration')?.[1]);
  return Number.isFinite(exp) && exp > 0 && exp < Date.now() / 1000;
}

export const useStatus = create<StatusState>((set, get) => ({
  byPubkey: {},

  ingest: (ev) => {
    if (ev.kind !== 30315) return;
    const d = ev.tags.find((t) => t[0] === 'd')?.[1];
    if (d !== 'general' && d !== 'music') return;
    const prev = get().byPubkey[ev.pubkey] ?? { mood: '', music: '', at: 0 };
    const field = d === 'general' ? 'mood' : 'music';
    // Événement remplaçable : on garde le plus récent par type.
    const stampKey = `${ev.pubkey}:${d}`;
    const stamp = stamps.get(stampKey) ?? 0;
    if (ev.created_at < stamp) return;
    stamps.set(stampKey, ev.created_at);
    const value = expired(ev) ? '' : clean(ev.content);
    set((s) => ({ byPubkey: { ...s.byPubkey, [ev.pubkey]: { ...prev, [field]: value, at: Math.max(prev.at, ev.created_at) } } }));
  },

  fetch: async (pubkeys) => {
    const fresh = [...new Set(pubkeys)].filter((p) => /^[0-9a-f]{64}$/.test(p) && Date.now() - (asked.get(p) ?? 0) > 120_000);
    if (!fresh.length) return;
    for (const p of fresh) asked.set(p, Date.now());
    const events = await relayHub.query({ kinds: [30315], authors: fresh.slice(0, 60), '#d': ['general', 'music'], limit: 120 }).catch(() => []);
    for (const ev of events.sort((a, b) => a.created_at - b.created_at)) get().ingest(ev);
  },

  publish: async (mood, music) => {
    const sk = getSecretKey();
    const pubkey = getPublicKey(sk);
    const at = Math.floor(Date.now() / 1000);
    const events = [
      finalizeEvent({ kind: 30315, created_at: at, tags: [['d', 'general']], content: clean(mood) }, sk),
      finalizeEvent({
        kind: 30315, created_at: at,
        tags: [['d', 'music'], ...(music.trim() ? [['expiration', String(at + MUSIC_HOURS * 3600)]] : [])],
        content: clean(music),
      }, sk),
    ];
    const writes = [...new Set([...relayHub.list(), ...(await relaysFor(pubkey, 'write'))])];
    for (const ev of events) {
      get().ingest(ev);
      await enqueueOutbox(ev);
      const ok = await relayHub.publish(ev, writes).catch(() => 0);
      if (ok > 0) await db.outbox_queue.delete(ev.id);
    }
  },
}));

const stamps = new Map<string, number>();

/** Ligne à afficher sous un nom : humeur, sinon musique. */
export function statusLine(s?: UserStatus): string {
  if (!s) return '';
  if (s.mood && s.music) return `${s.mood} · 🎵 ${s.music}`;
  if (s.mood) return s.mood;
  if (s.music) return `🎵 ${s.music}`;
  return '';
}
