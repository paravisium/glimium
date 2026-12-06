import type { Event as NostrEvent } from 'nostr-tools';

let asked = false;
/** Seulement les événements créés après ce filigrane (unix s) peuvent sonner. */
let liveSince = Math.floor(Date.now() / 1000);
/** Déduplication : un même événement ne notifie jamais deux fois (multi-relais, HTTP poll, reconnexion). */
const notifiedIds = new Set<string>();
const activeNotifications = new Set<Notification>();
let lastFeedPing = 0;

export function clearDesktopNotifications(): void {
  for (const n of activeNotifications) {
    try {
      n.close();
    } catch {
      /* déjà fermée */
    }
  }
  activeNotifications.clear();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) clearDesktopNotifications();
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => clearDesktopNotifications());
}

/** Pose le filigrane au (re)branchement live — le rattrapage historique ne notifie plus. */
export function markLiveNotices(sinceS = Math.floor(Date.now() / 1000) - 2): void {
  liveSince = sinceS;
}

export function isLiveNotice(createdAt: number): boolean {
  return Number.isFinite(createdAt) && createdAt >= liveSince;
}

export async function enableNotifications(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const res = await Notification.requestPermission();
  return res === 'granted';
}

export function pingIncoming(event: NostrEvent): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  if (typeof document !== 'undefined' && !document.hidden) return;
  if (!isLiveNotice(event.created_at)) return;
  if (notifiedIds.has(event.id)) return;
  notifiedIds.add(event.id);
  if (notifiedIds.size > 1000) notifiedIds.delete(notifiedIds.values().next().value as string);
  const now = Date.now();
  if (now - lastFeedPing < 15_000) return;
  lastFeedPing = now;
  const body = event.content.replace(/\s+/g, ' ').trim().slice(0, 120) || 'nouvelle publication';
  try {
    const n = new Notification('Glimium', { body, tag: 'glimium-feed', silent: false });
    activeNotifications.add(n);
    n.onclose = () => activeNotifications.delete(n);
    n.onclick = () => {
      window.focus?.();
      clearDesktopNotifications();
    };
  } catch {
    /* WebView sans notifs */
  }
}

export function maybeAskNotifications(): void {
  if (asked) return;
  asked = true;
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'default') return;
  void enableNotifications();
}
