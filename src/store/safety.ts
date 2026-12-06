/**
 * Sécurité : filtre NSFW, flou des inconnus, signalements et blocage automatique.
 * Le « bannissement » est local (Nostr n’a pas de serveur central) : chaque
 * Glimium décide seul, à partir des signalements de gens de confiance.
 */
import { create } from 'zustand';
import { nip19 } from 'nostr-tools';
import { finalizeEvent, getPublicKey, verifyEvent, type Event as NostrEvent } from 'nostr-tools/pure';
import { getSecretKey } from '@/core/crypto/vault';
import { relayHub } from '@/core/network/relay-pool';
import { enqueueOutbox, relaysFor } from '@/core/network/gossip-outbox';
import { db, getMeta, setMeta } from '@/core/storage/dexie-db';
import { trustOf } from '@/core/intelligence/wot-engine';
import { mutePubkey, unmuteTarget } from '@/core/intelligence/moderation-labels';
import { refreshMutes } from '@/engine/ingest';
import { setSafetySink } from '@/core/safety/bus';
import {
  buildReport,
  parseReport,
  ReportTally,
  SEVERE,
  sensitiveOf,
  type Category,
  type Verdict,
} from '@/core/safety/labels';
import { useChat } from '@/store/chat';
import { useApp } from '@/store/app';

export type NsfwMode = 'hide' | 'blur' | 'show';

export interface Ban {
  category: Category;
  at: number;
  by: string[];
  auto: boolean;
}

const LS = {
  nsfw: 'glimium.nsfw',
  scan: 'glimium.scan',
  strangers: 'glimium.blurStrangers',
  mods: 'glimium.moderators',
};

function lsGet(k: string, d: string): string {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
}
function lsSet(k: string, v: string): void {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible */
  }
}

const HEX64 = /^[0-9a-f]{64}$/;
export function parsePubkey(input: string): string | null {
  const s = input.trim().replace(/^nostr:/, '');
  if (HEX64.test(s)) return s;
  try {
    const d = nip19.decode(s);
    if (d.type === 'npub') return d.data as string;
    if (d.type === 'nprofile') return (d.data as { pubkey: string }).pubkey;
  } catch {
    /* pas une clé */
  }
  return null;
}

interface SafetyState {
  nsfw: NsfwMode;
  scan: boolean;
  blurStrangers: boolean;
  moderators: string[];
  bans: Record<string, Ban>;
  pardoned: Record<string, number>;
  hiddenEvents: Record<string, Category>;
  sensitiveEvents: Record<string, true>;
  sensitivePeople: Record<string, true>;
  hydrate: (self: string) => Promise<void>;
  reset: () => void;
  setNsfw: (m: NsfwMode) => void;
  setScan: (on: boolean) => void;
  setBlurStrangers: (on: boolean) => void;
  addModerator: (input: string) => boolean;
  removeModerator: (pk: string) => void;
  ingest: (ev: NostrEvent) => void;
  report: (o: { pubkey: string; eventId?: string; category: Category; publish: boolean; privateMsg?: boolean }) => Promise<void>;
  unban: (pk: string) => Promise<void>;
  checkPeople: (pubkeys: string[]) => Promise<void>;
}

let tally = new ReportTally(null);
let selfPk: string | null = null;
const checked = new Set<string>();
const pending = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let reloadTimer: ReturnType<typeof setTimeout> | undefined;

function reloadSoon() {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => void useApp.getState().reloadFeed?.(), 600);
}

async function persist() {
  const s = useSafety.getState();
  await Promise.all([
    setMeta('safety.bans', s.bans),
    setMeta('safety.pardoned', s.pardoned),
    setMeta('safety.hidden', s.hiddenEvents),
    setMeta('safety.sensitive', { events: s.sensitiveEvents, people: s.sensitivePeople }),
  ]);
}

async function banLocally(pk: string, ban: Ban) {
  if (!pk || pk === selfPk) return;
  useSafety.setState((s) => ({ bans: { ...s.bans, [pk]: ban } }));
  await mutePubkey(pk, `${ban.auto ? 'auto' : 'signalé'}:${ban.category}`);
  await refreshMutes();
  await useChat.getState().block(pk);
  // On efface aussi ce qui était déjà stocké de cette personne.
  const ids = await db.events.where('pubkey').equals(pk).primaryKeys().catch(() => [] as string[]);
  if (ids.length) await db.events.bulkDelete(ids as string[]);
  void persist();
  reloadSoon();
}

function applyVerdicts(vs: Verdict[], createdAt: number) {
  for (const v of vs) {
    const s = useSafety.getState();
    if (v.on === 'pubkey' && v.action === 'ban') {
      const pardon = s.pardoned[v.target];
      if (pardon && createdAt <= pardon) continue;
      if (s.bans[v.target]) continue;
      void banLocally(v.target, { category: v.category, at: Math.floor(Date.now() / 1000), by: v.reporters, auto: true });
    } else if (v.on === 'event' && v.action === 'hide') {
      useSafety.setState((st) => ({ hiddenEvents: { ...st.hiddenEvents, [v.target]: v.category } }));
      void persist();
      reloadSoon();
    } else if (v.action === 'sensitive') {
      if (v.on === 'event') useSafety.setState((st) => ({ sensitiveEvents: { ...st.sensitiveEvents, [v.target]: true } }));
      else useSafety.setState((st) => ({ sensitivePeople: { ...st.sensitivePeople, [v.target]: true } }));
      void persist();
    }
  }
}

async function publishReport(tmpl: ReturnType<typeof buildReport>) {
  const sk = getSecretKey();
  const ev = finalizeEvent(tmpl, sk);
  const writes = [...new Set([...relayHub.list(), ...(await relaysFor(getPublicKey(sk), 'write'))])];
  await enqueueOutbox(ev);
  const ok = await relayHub.publish(ev, writes).catch(() => 0);
  if (ok > 0) await db.outbox_queue.delete(ev.id);
}

export const useSafety = create<SafetyState>((set, get) => ({
  nsfw: (lsGet(LS.nsfw, 'hide') as NsfwMode) || 'hide',
  scan: lsGet(LS.scan, 'on') !== 'off',
  blurStrangers: lsGet(LS.strangers, 'on') !== 'off',
  moderators: (() => {
    try {
      const v = JSON.parse(lsGet(LS.mods, '[]'));
      return Array.isArray(v) ? v.filter((x) => HEX64.test(x)) : [];
    } catch {
      return [];
    }
  })(),
  bans: {},
  pardoned: {},
  hiddenEvents: {},
  sensitiveEvents: {},
  sensitivePeople: {},

  hydrate: async (self) => {
    selfPk = self;
    tally = new ReportTally(self);
    checked.clear();
    const [bans, pardoned, hiddenEvents, sens] = await Promise.all([
      getMeta<Record<string, Ban>>('safety.bans', {}),
      getMeta<Record<string, number>>('safety.pardoned', {}),
      getMeta<Record<string, Category>>('safety.hidden', {}),
      getMeta<{ events: Record<string, true>; people: Record<string, true> }>('safety.sensitive', { events: {}, people: {} }),
    ]);
    set({ bans, pardoned, hiddenEvents, sensitiveEvents: sens.events ?? {}, sensitivePeople: sens.people ?? {} });
    setSafetySink((ev) => get().ingest(ev));
  },

  reset: () => {
    setSafetySink(null);
    selfPk = null;
    tally = new ReportTally(null);
    set({ bans: {}, pardoned: {}, hiddenEvents: {}, sensitiveEvents: {}, sensitivePeople: {} });
  },

  setNsfw: (m) => {
    lsSet(LS.nsfw, m);
    set({ nsfw: m });
  },
  setScan: (on) => {
    lsSet(LS.scan, on ? 'on' : 'off');
    set({ scan: on });
  },
  setBlurStrangers: (on) => {
    lsSet(LS.strangers, on ? 'on' : 'off');
    set({ blurStrangers: on });
  },
  addModerator: (input) => {
    const pk = parsePubkey(input);
    if (!pk || pk === selfPk) return false;
    const moderators = [...new Set([...get().moderators, pk])];
    lsSet(LS.mods, JSON.stringify(moderators));
    set({ moderators });
    void relayHub.query({ kinds: [1984, 1985], authors: [pk], limit: 500 }).then((evs) => evs.forEach((e) => get().ingest(e)));
    return true;
  },
  removeModerator: (pk) => {
    const moderators = get().moderators.filter((m) => m !== pk);
    lsSet(LS.mods, JSON.stringify(moderators));
    set({ moderators });
  },

  ingest: (ev) => {
    const r = parseReport(ev);
    if (!r) return;
    // Un signalement doit être signé par celui qui le fait (sinon n’importe qui parle au nom d’un ami).
    try {
      if (!verifyEvent(ev)) return;
    } catch {
      return;
    }
    const mods = new Set(get().moderators);
    applyVerdicts(tally.add(r, trustOf, (pk) => mods.has(pk)), r.created_at);
  },

  report: async ({ pubkey, eventId, category, publish, privateMsg }) => {
    const at = Math.floor(Date.now() / 1000);
    if (publish) {
      // Message privé : on ne publie jamais l’id du message, seulement la personne.
      void publishReport(buildReport({ pubkey, eventId: privateMsg ? undefined : eventId, category })).catch(() => {});
    }
    if (category === 'nudity' && eventId && !privateMsg) {
      set((s) => ({ sensitiveEvents: { ...s.sensitiveEvents, [eventId]: true }, hiddenEvents: { ...s.hiddenEvents, [eventId]: category } }));
      void persist();
      reloadSoon();
      return;
    }
    await banLocally(pubkey, { category, at, by: selfPk ? [selfPk] : [], auto: false });
  },

  unban: async (pk) => {
    const bans = { ...get().bans };
    delete bans[pk];
    const pardoned = { ...get().pardoned, [pk]: Math.floor(Date.now() / 1000) };
    set({ bans, pardoned });
    await unmuteTarget(pk);
    await refreshMutes();
    useChat.getState().unblock(pk);
    await persist();
    reloadSoon();
  },

  /** Va chercher les signalements visant des gens qu’on ne connaît pas encore (groupés). */
  checkPeople: async (pubkeys) => {
    for (const p of pubkeys) {
      if (p && p !== selfPk && !checked.has(p) && !get().bans[p] && trustOf(p) >= 2) {
        checked.add(p);
        pending.add(p);
      }
    }
    if (!pending.size || flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = undefined;
      const batch = [...pending];
      pending.clear();
      void (async () => {
        for (let i = 0; i < batch.length; i += 50) {
          const evs = await relayHub.query({ kinds: [1984, 1985], '#p': batch.slice(i, i + 50), limit: 500 }).catch(() => []);
          for (const ev of evs) get().ingest(ev);
        }
      })();
    }, 800);
  },
}));

/** Ce contenu est-il sensible (déclaré, signalé, ou auteur signalé) ? */
export function sensitiveNote(ev: { id: string; pubkey: string; tags: string[][]; content: string }): 'nsfw' | 'gore' | null {
  const s = useSafety.getState();
  const own = sensitiveOf(ev.tags, ev.content);
  if (own) return own;
  if (s.sensitiveEvents[ev.id] || s.sensitivePeople[ev.pubkey]) return 'nsfw';
  return null;
}

export const isSevere = (c: Category) => SEVERE.has(c);
