/**
 * Notifications quand l'appli est fermée.
 *
 * - Android : service natif InboxService (android/app/src/main/java/app/glimium). Il reçoit
 *   la clé publique + relais, et au déverrouillage une session (sk en RAM + follows/blocked/known)
 *   pour filtrer les sonneries comme absorbDm. stop / panique efface tout.
 * - Web / bureau : tant que la fenêtre existe (même cachée ou verrouillée), on compte les
 *   enveloppes adressées à soi et on affiche une notification générique (voir app.ts).
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { bytesToHex } from '@/lib/bytes';
import { isLiveNotice } from '@/lib/notify';

interface InboxPlugin {
  start(o: { pubkey: string; relays: string[] }): Promise<void>;
  stop(): Promise<void>;
  lockSession(): Promise<void>;
  isLockscreenCall(): Promise<{ active: boolean }>;
  clearLockscreenCall(): Promise<void>;
  setVisible(o: { visible: boolean }): Promise<void>;
  markSeen(o: { ids: string[]; createdAt?: number }): Promise<void>;
  setSession(o: {
    sk: string;
    follows: string[];
    blocked: string[];
    known: string[];
  }): Promise<void>;
  requestNotifications(): Promise<{ granted: boolean }>;
  openBatterySettings(): Promise<void>;
}

const native = Capacitor.getPlatform() === 'android';
const Inbox = registerPlugin<InboxPlugin>('GlimiumInbox');
let wired = false;

/** File d'attente pour regrouper les markSeen (évite un pont JNI par enveloppe). */
const pendingSeen = new Set<string>();
let pendingCreated = 0;
let seenFlush: ReturnType<typeof setTimeout> | undefined;

function wireVisibility(): void {
  if (wired) return;
  wired = true;
  const push = () => void Inbox.setVisible({ visible: !document.hidden }).catch(() => {});
  document.addEventListener('visibilitychange', push);
  push();
}

/** Démarre l'écoute appli fermée pour ce compte. Sans effet hors Android. */
export async function startBackgroundInbox(pubkey: string, relays: string[]): Promise<void> {
  if (!native) return;
  const list = [...new Set(relays.filter((r) => /^wss:\/\//.test(r)))].slice(0, 8);
  if (!list.length) return;
  try {
    await Inbox.requestNotifications();
    await Inbox.start({ pubkey, relays: list });
    wireVisibility();
    await pushInboxSession();
  } catch {
    /* plugin absent (ancienne version) : rien à faire */
  }
}

/** Pousse sk + listes pour le filtrage d'appels (appelé aussi après follow/block). */
export async function pushInboxSession(): Promise<void> {
  if (!native) return;
  try {
    const { peekSecretKey } = await import('@/core/crypto/vault');
    const sk = peekSecretKey();
    if (!sk) return;
    const { useApp } = await import('@/store/app');
    const { useChat } = await import('@/store/chat');
    const follows = useApp.getState().follows ?? [];
    const blocked = Object.keys(useChat.getState().blocked ?? {});
    const threads = useChat.getState().threads ?? {};
    const known = Object.keys(threads).filter((peer) => (threads[peer] ?? []).some((m) => m.mine));
    await Inbox.setSession({
      sk: bytesToHex(sk),
      follows,
      blocked,
      known,
    });
  } catch {
    /* coffre verrouillé ou plugin absent */
  }
}

/**
 * Signale au service Android qu'une enveloppe 1059 (DM ou groupe) a déjà été traitée
 * par l'UI — sinon au passage en arrière-plan le service la re-notifie.
 */
export function markWrapSeen(ev: { id: string; created_at?: number }): void {
  if (!native || !ev.id) return;
  pendingSeen.add(ev.id);
  if (typeof ev.created_at === 'number' && ev.created_at > pendingCreated) pendingCreated = ev.created_at;
  if (seenFlush) return;
  seenFlush = setTimeout(() => {
    seenFlush = undefined;
    const ids = [...pendingSeen];
    const createdAt = pendingCreated;
    pendingSeen.clear();
    pendingCreated = 0;
    if (!ids.length) return;
    void Inbox.markSeen({ ids, createdAt }).catch(() => {});
  }, 80);
}

/** Arrête l'écoute et oublie la clé publique (code de panique). */
export async function stopBackgroundInbox(): Promise<void> {
  if (!native) return;
  await Inbox.stop().catch(() => {});
}

/** Verrouillage du coffre : efface la clé secrète de la RAM du service natif (H1). */
export async function lockBackgroundInboxSession(): Promise<void> {
  if (!native) return;
  await Inbox.lockSession().catch(() => {});
}

/** Vrai si l'activité Android a été ouverte par un appel par-dessus l'écran verrouillé (M3). */
export async function isLockscreenCall(): Promise<boolean> {
  if (!native) return false;
  try {
    const r = await Inbox.isLockscreenCall();
    return Boolean(r?.active);
  } catch {
    return false;
  }
}

/** Retire l'affichage par-dessus l'écran verrouillé une fois l'appel terminé (M3). */
export async function clearLockscreenCall(): Promise<void> {
  if (!native) return;
  await Inbox.clearLockscreenCall().catch(() => {});
}

export async function openBatterySettings(): Promise<void> {
  if (native) await Inbox.openBatterySettings().catch(() => {});
}

export const hasBackgroundInbox = native;

// ───── Web et bureau : notification générique quand l'appli est cachée ─────
let pending = 0;
let lastAlert = 0;
const seenWraps = new Set<string>();

/**
 * Appelé pour chaque enveloppe 1059 reçue en direct. Si l'appli est cachée (ou verrouillée,
 * donc incapable de déchiffrer), on prévient sans rien révéler : « Nouveau message ».
 * Le rattrapage au (re)démarrage est coupé par `markLiveNotices` (filigrane created_at).
 */
export function maybeNotifyWrap(
  ev: { id: string; created_at?: number; tags: string[][] },
  me: string | null,
  opts?: { rumorId?: string; rumorCreatedAt?: number },
): void {
  markWrapSeen(ev);
  if (native || !me || typeof document === 'undefined' || !document.hidden) return;
  const ts = typeof opts?.rumorCreatedAt === 'number' ? opts.rumorCreatedAt : ev.created_at;
  if (typeof ts === 'number' && !isLiveNotice(ts)) return;
  const dedupKey = opts?.rumorId || ev.id;
  if (seenWraps.has(ev.id) || seenWraps.has(dedupKey)) return;
  seenWraps.add(ev.id);
  seenWraps.add(dedupKey);
  while (seenWraps.size > 1200) seenWraps.delete(seenWraps.values().next().value as string);
  const forMe = ev.tags.some((t) => t[0] === 'p' && t[1] === me);
  const silent = ev.tags.some((t) => t[0] === 'expiration');
  if (!forMe || silent) return;
  pending += 1;
  const body = pending === 1 ? 'Nouveau message' : `${pending} nouveaux messages`;
  const loud = Date.now() - lastAlert > 20_000;
  if (loud) lastAlert = Date.now();
  void showNotification(body, !loud);
}

let activeDmNotif: Notification | null = null;

function clearDmNotif(): void {
  pending = 0;
  if (activeDmNotif) {
    try {
      activeDmNotif.close();
    } catch {
      /* déjà fermée */
    }
    activeDmNotif = null;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) clearDmNotif();
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => clearDmNotif());
}

async function showNotification(body: string, silent: boolean): Promise<void> {
  if ('__TAURI_INTERNALS__' in window) {
    // Sous Linux (D-Bus/GNOME), renvoyer une notif « silencieuse » réaffiche quand même la bannière en boucle.
    if (silent) return;
    try {
      const n = await import('@tauri-apps/plugin-notification');
      if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== 'granted') return;
      // id fixe : remplace la notif précédente au lieu d'en empiler une par rattrapage.
      n.sendNotification({ id: 2, title: 'Glimium', body });
    } catch {
      /* notifications indisponibles */
    }
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    activeDmNotif = new Notification('Glimium', { body, tag: 'glimium-messages', silent });
    activeDmNotif.onclose = () => {
      activeDmNotif = null;
    };
  } catch {
    /* navigateur sans notifications */
  }
}
