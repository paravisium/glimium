/**
 * Vérification de nouvelles versions, selon la plateforme.
 *
 * Canal de publication : **ton LXC** derrière Cloudflare Tunnel
 * (`https://glimium.paravisium.com`), pas GitHub / Microsoft.
 *
 * Principes :
 *  - Jamais d'installation silencieuse : l'utilisateur confirme toujours.
 *  - Jamais en mode fantôme (révèlerait l'IP hors Tor).
 *  - Vérification auto activée par défaut (désactivable dans Réglages → Mises à jour).
 *  - Desktop : signature Tauri avant toute écriture disque.
 *  - Android : ouvre le téléchargement de l'APK ; Android confirme l'installation.
 *  - iOS : App Store / TestFlight seulement.
 *  - Web (PWA) : service worker ; on propose de recharger.
 */
import { Capacitor } from '@capacitor/core';
import { ghostOn } from '@/lib/ghost';
import embeddedNotes from '@/release-notes.json';

export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

/** Racine publique (web app + /releases/). */
export const UPDATE_ORIGIN = 'https://glimium.paravisium.com';
/** Manifest Android / liens humains / notes structurées. */
export const RELEASES_INFO = `${UPDATE_ORIGIN}/releases/info.json`;
/** Page téléchargements. */
export const RELEASES_PAGE = `${UPDATE_ORIGIN}/releases/`;
/** Manifest Tauri (signature) — aussi dans tauri.conf.json. */
export const UPDATER_JSON = `${UPDATE_ORIGIN}/releases/latest.json`;

export type UpdatePlatform = 'tauri' | 'android' | 'ios' | 'web';
export type ReleaseItemKind = 'security' | 'feature' | 'fix';

export interface ReleaseNoteItem {
  type: ReleaseItemKind;
  text: string;
}

export interface ReleaseInfo {
  version: string;
  title?: string;
  kind: ReleaseItemKind;
  items: ReleaseNoteItem[];
  notes: string;
  url: string;
  publishedAt: string;
}

const AUTO_KEY = 'glimium.update.autoCheck';
const DISMISSED_KEY = 'glimium.update.dismissed';
const SEEN_VERSION_KEY = 'glimium.update.seenVersion';

export function autoCheckEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoCheckEnabled(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, on ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
}

export function isVersionDismissed(version: string): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === version;
  } catch {
    return false;
  }
}

export function dismissVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    /* */
  }
}

/**
 * Détecte si l'utilisateur vient de passer à une version plus récente (pour afficher
 * une seule fois le résumé « Quoi de neuf »). Sur toute première installation, on
 * mémorise silencieusement la version courante sans ouvrir de fenêtre superflue.
 */
export function shouldShowWhatsNew(current = APP_VERSION): boolean {
  try {
    const prev = localStorage.getItem(SEEN_VERSION_KEY);
    if (!prev) {
      localStorage.setItem(SEEN_VERSION_KEY, current);
      return false;
    }
    return compareVersions(current, prev) > 0 && Boolean(getEmbeddedReleaseInfo(current));
  } catch {
    return false;
  }
}

export function markVersionSeen(current = APP_VERSION): void {
  try {
    localStorage.setItem(SEEN_VERSION_KEY, current);
  } catch {
    /* */
  }
}

export function currentPlatform(): UpdatePlatform {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) return 'tauri';
  const p = Capacitor.getPlatform();
  if (p === 'android') return 'android';
  if (p === 'ios') return 'ios';
  return 'web';
}

/** Compare deux versions "0.2.0" style. > 0 si `a` est plus récent que `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.-]/).map((x) => Number(x) || 0);
  const pb = b.replace(/^v/, '').split(/[.-]/).map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function normalizeKind(raw: unknown): ReleaseItemKind | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (v === 'security' || v === 'sécurité' || v === 'securite' || v === 'sec') return 'security';
  if (v === 'feature' || v === 'nouveauté' || v === 'nouveaute' || v === 'fonctionnalité' || v === 'fonctionnalite' || v === 'feat') return 'feature';
  if (v === 'fix' || v === 'correctif' || v === 'bugfix') return 'fix';
  return null;
}

/**
 * Transforme les notes structurées (`items`) ou un texte condensé (lignes préfixées
 * `[sécurité]`, `Sécurité :`, `[nouveauté]`, `[correctif]`, `- …`) en liste d'items typés.
 */
export function parseReleaseNotes(rawNotes: string, structuredItems?: unknown): ReleaseNoteItem[] {
  const out: ReleaseNoteItem[] = [];
  if (Array.isArray(structuredItems)) {
    for (const entry of structuredItems) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as { type?: unknown; text?: unknown };
      const text = typeof e.text === 'string' ? e.text.trim().slice(0, 260) : '';
      if (!text) continue;
      out.push({ type: normalizeKind(e.type) ?? 'feature', text });
      if (out.length >= 6) break;
    }
    if (out.length) return out;
  }
  const lines = (rawNotes || '')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean);
  for (const line of lines) {
    const bracket = line.match(/^\[(sécurité|securite|security|nouveauté|nouveaute|fonctionnalité|fonctionnalite|feature|correctif|fix)\]\s*:?\s*(.+)$/i);
    if (bracket) {
      out.push({ type: normalizeKind(bracket[1]) ?? 'feature', text: bracket[2]!.trim().slice(0, 260) });
      continue;
    }
    const colon = line.match(/^(sécurité|securite|security|nouveauté|nouveaute|fonctionnalité|fonctionnalite|feature|correctif|fix)\s*:\s*(.+)$/i);
    if (colon) {
      out.push({ type: normalizeKind(colon[1]) ?? 'feature', text: colon[2]!.trim().slice(0, 260) });
      continue;
    }
    const lower = line.toLowerCase();
    const guessed: ReleaseItemKind =
      /sécurit|securit|chiffre|vulnérabilit|faille|clé|pin|tor|fantôme|fuite/.test(lower)
        ? 'security'
        : /corrig|correctif|fix|répar|bug/.test(lower)
          ? 'fix'
          : 'feature';
    out.push({ type: guessed, text: line.slice(0, 260) });
    if (out.length >= 6) break;
  }
  return out;
}

export function inferReleaseKind(items: ReleaseNoteItem[], explicit?: unknown): ReleaseItemKind {
  const k = normalizeKind(explicit);
  if (k) return k;
  if (items.some((i) => i.type === 'security')) return 'security';
  if (items.some((i) => i.type === 'feature')) return 'feature';
  return 'fix';
}

export function getEmbeddedReleaseInfo(version = APP_VERSION): ReleaseInfo | null {
  const table = embeddedNotes as Record<string, { title?: string; kind?: string; items?: ReleaseNoteItem[] }>;
  const entry = table[version.replace(/^v/, '')];
  if (!entry) return null;
  const items = parseReleaseNotes('', entry.items);
  return {
    version: version.replace(/^v/, ''),
    title: entry.title,
    kind: inferReleaseKind(items, entry.kind),
    items,
    notes: items.map((i) => `[${i.type}] ${i.text}`).join('\n'),
    url: RELEASES_PAGE,
    publishedAt: '',
  };
}

/** GET JSON — sur Android/iOS via CapacitorHttp puis repli fetch, sinon fetch direct. */
async function getJson(url: string): Promise<unknown> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const res = await CapacitorHttp.get({
        url,
        headers: { Accept: 'application/json' },
        connectTimeout: 15_000,
        readTimeout: 15_000,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Le serveur de mises à jour a répondu ${res.status}`);
      }
      const d = res.data;
      if (typeof d === 'string') return JSON.parse(d) as unknown;
      return d;
    } catch {
      /* repli fetch ci-dessous */
    }
  }
  const res = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  if (!res.ok) throw new Error(`Le serveur de mises à jour a répondu ${res.status}`);
  return res.json();
}

/** Dernière version publiée sur ton LXC (`info.json`). */
export async function fetchLatestRelease(): Promise<ReleaseInfo | null> {
  if (ghostOn()) return null;
  let data: {
    version?: string;
    title?: string;
    kind?: string;
    items?: unknown;
    notes?: string;
    url?: string;
    apk?: string;
    publishedAt?: string;
    pub_date?: string;
  };
  try {
    data = (await getJson(RELEASES_INFO)) as typeof data;
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'échec réseau';
    throw new Error(msg.includes('répondu') ? msg : `Impossible de joindre le serveur de mises à jour (${msg})`);
  }
  if (!data?.version) return null;
  const platform = currentPlatform();
  const url =
    platform === 'android'
      ? data.apk || data.url || RELEASES_PAGE
      : RELEASES_PAGE;
  const notes = (data.notes || '').slice(0, 2000);
  const items = parseReleaseNotes(notes, data.items);
  return {
    version: data.version.replace(/^v/, ''),
    title: typeof data.title === 'string' ? data.title.trim().slice(0, 120) : undefined,
    kind: inferReleaseKind(items, data.kind),
    items,
    notes,
    url,
    publishedAt: data.publishedAt || data.pub_date || '',
  };
}

export interface UpdateCheckResult {
  platform: UpdatePlatform;
  current: string;
  available: ReleaseInfo | null;
}

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const platform = currentPlatform();
  // Jamais de requête réseau directe en mode fantôme (Tauri updater contourne le proxy WebView).
  if (ghostOn()) {
    return { platform, current: APP_VERSION, available: null };
  }
  if (platform === 'ios') {
    return { platform, current: APP_VERSION, available: null };
  }
  if (platform === 'tauri') {
    let update: Awaited<ReturnType<(typeof import('@tauri-apps/plugin-updater'))['check']>>;
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      update = await check();
    } catch (e) {
      // Repli lecture seule via la WebView (supporte les proxys système/SOCKS5) si l'updater natif échoue.
      const fallback = await fetchLatestRelease().catch(() => null);
      if (fallback) {
        if (compareVersions(fallback.version, APP_VERSION) <= 0) {
          return { platform, current: APP_VERSION, available: null };
        }
        return { platform, current: APP_VERSION, available: fallback };
      }
      const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : 'échec réseau';
      throw new Error(`Vérification impossible (${msg})`);
    }
    if (!update?.available) return { platform, current: APP_VERSION, available: null };
    // Enrichit les notes signées Tauri avec info.json (badges sécurité / nouveautés / correctifs).
    const enriched = await fetchLatestRelease().catch(() => null);
    const matches = enriched && compareVersions(enriched.version, update.version) === 0 ? enriched : null;
    const rawNotes = matches?.notes || update.body || '';
    const items = matches?.items.length ? matches.items : parseReleaseNotes(rawNotes);
    return {
      platform,
      current: APP_VERSION,
      available: {
        version: update.version,
        title: matches?.title,
        kind: inferReleaseKind(items, matches?.kind),
        items,
        notes: rawNotes,
        url: RELEASES_PAGE,
        publishedAt: matches?.publishedAt || update.date || '',
      },
    };
  }
  const latest = await fetchLatestRelease();
  if (!latest || compareVersions(latest.version, APP_VERSION) <= 0) {
    return { platform, current: APP_VERSION, available: null };
  }
  return { platform, current: APP_VERSION, available: latest };
}

export async function applyTauriUpdate(onProgress?: (pct: number) => void): Promise<void> {
  if (ghostOn()) throw new Error('Mise à jour indisponible en mode fantôme');
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  if (!update?.available) throw new Error('aucune mise à jour disponible');
  let total = 0;
  let got = 0;
  await update.downloadAndInstall((ev) => {
    if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
    else if (ev.event === 'Progress') {
      got += ev.data.chunkLength;
      if (total > 0) onProgress?.(Math.min(100, Math.round((got / total) * 100)));
    }
  });
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('restart_app');
}

/** Web / PWA : force la vérification du Service Worker puis recharge sur la nouvelle version. */
export async function applyWebUpdate(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (r) => {
          await r.update().catch(() => {});
          r.waiting?.postMessage({ type: 'SKIP_WAITING' });
        }),
      );
    }
  } catch {
    /* */
  }
  window.location.reload();
}

export function openReleasePage(url: string): void {
  void import('@/lib/open-link').then(({ openLink }) => openLink(url));
}
