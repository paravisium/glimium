/**
 * Mode fantôme 👻 : tout le trafic de Glimium passe par Tor.
 *  - PC : Tor est intégré (Arti, dans le cœur Rust). Activer = redémarrer l'appli.
 *  - Android : via Orbot (l'appli Tor officielle). Activer = immédiat.
 *  - Web : pas possible depuis une page web (utiliser le navigateur Tor).
 * Une fois actif, les appels et partages directs (WebRTC) sont coupés : ils révéleraient l'adresse IP.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type GhostPlatform = 'desktop' | 'android' | 'web';
export type GhostPhase = 'off' | 'starting' | 'ready' | 'error' | 'needs-orbot' | 'orbot-off' | 'restart';

export interface GhostInfo {
  platform: GhostPlatform;
  /** Choix enregistré. */
  enabled: boolean;
  /** Réellement actif dans cette session. */
  active: boolean;
  phase: GhostPhase;
  progress: number;
  error?: string;
}

interface GhostNative {
  status(): Promise<{ enabled: boolean; embedded?: boolean; orbotInstalled: boolean; orbot: string; progress?: number; supported: boolean }>;
  enable(): Promise<void>;
  disable(): Promise<void>;
  startOrbot(): Promise<void>;
  installOrbot(): Promise<void>;
  setScreenCapture(opts: { allowed: boolean }): Promise<void>;
  addListener(ev: 'status', fn: (s: { orbot: string; progress?: number }) => void): Promise<PluginListenerHandle>;
}
const Native = registerPlugin<GhostNative>('GlimiumGhost');
const KEY = 'glimium.ghost';

export function ghostPlatform(): GhostPlatform {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) return 'desktop';
  if (Capacitor.getPlatform() === 'android') return 'android';
  return 'web';
}

/** Bloque immédiatement RTCPeerConnection dans le contexte courant (audit M4). */
export function blockWebRtcNow(): void {
  if (typeof window === 'undefined') return;
  (window as { __GLIMIUM_GHOST__?: boolean }).__GLIMIUM_GHOST__ = true;
  class Blocked {
    constructor() {
      throw new Error('Mode fantôme : connexions directes désactivées');
    }
  }
  for (const prop of ['RTCPeerConnection', 'webkitRTCPeerConnection'] as const) {
    if (prop in window) {
      try {
        Object.defineProperty(window, prop, { value: Blocked, configurable: true });
      } catch {
        /* navigateur verrouillé */
      }
    }
  }
}

/** Lecture synchrone (source native prioritaire, puis cache) : vrai si le mode fantôme est actif. */
export function ghostOn(): boolean {
  if (typeof globalThis !== 'undefined' && (globalThis as { __GLIMIUM_GHOST__?: boolean }).__GLIMIUM_GHOST__ === true) {
    return true;
  }
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
function remember(on: boolean): void {
  if (on) {
    blockWebRtcNow();
  } else if (typeof window !== 'undefined') {
    (window as { __GLIMIUM_GHOST__?: boolean }).__GLIMIUM_GHOST__ = false;
  }
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* session seulement */
  }
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function ghostStatus(): Promise<GhostInfo> {
  const platform = ghostPlatform();
  if (platform === 'desktop') {
    const s = await invoke<{ enabled: boolean; active: boolean; state: string; progress: number; error?: string }>('ghost_status');
    remember(s.enabled || s.active);
    const phase: GhostPhase = s.enabled !== s.active ? 'restart' : !s.active ? 'off' : (s.state as GhostPhase);
    return { platform, enabled: s.enabled, active: s.active, phase, progress: s.progress, error: s.error ?? undefined };
  }
  if (platform === 'android') {
    const s = await Native.status();
    remember(s.enabled);
    let phase: GhostPhase = 'off';
    if (s.enabled) {
      if (s.embedded) phase = s.orbot === 'ON' ? 'ready' : 'starting';
      else phase = !s.orbotInstalled ? 'needs-orbot' : s.orbot === 'ON' ? 'ready' : s.orbot === 'STARTING' ? 'starting' : 'orbot-off';
    }
    const progress = typeof s.progress === 'number' ? s.progress : phase === 'ready' ? 100 : 0;
    return { platform, enabled: s.enabled, active: s.enabled, phase, progress };
  }
  return { platform, enabled: false, active: false, phase: 'off', progress: 0 };
}

export async function setGhost(on: boolean): Promise<GhostInfo> {
  const platform = ghostPlatform();
  remember(on);
  if (platform === 'desktop') await invoke('set_ghost', { enabled: on });
  else if (platform === 'android') {
    if (on) await Native.enable();
    else await Native.disable();
  }
  return ghostStatus();
}

export async function restartApp(): Promise<void> {
  if (ghostPlatform() === 'desktop') await invoke('restart_app');
  else window.location.reload();
}

export const startOrbot = () => Native.startOrbot();
export const installOrbot = () => Native.installOrbot();
export async function setScreenCaptureAllowed(allowed: boolean): Promise<void> {
  if (ghostPlatform() !== 'android') return;
  try {
    await Native.setScreenCapture({ allowed });
  } catch {
    /* ignore */
  }
}
export function onOrbotStatus(fn: () => void): () => void {
  if (ghostPlatform() !== 'android') return () => {};
  let h: PluginListenerHandle | undefined;
  void Native.addListener('status', fn).then((x) => (h = x));
  return () => void h?.remove();
}
