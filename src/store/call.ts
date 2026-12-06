/**
 * Appels audio et vidéo à deux (GLIMIUM-PROTOCOLE.md §6).
 *
 * La signalisation (offre, réponse, candidats, fin) voyage chiffrée comme un message privé ;
 * le son et l'image passent ensuite en direct entre les deux appareils (WebRTC, chiffré
 * DTLS-SRTP), ou par un relais TURN quand les réseaux ne se laissent pas joindre.
 */
import { create } from 'zustand';
import { getSecretKey, peekSecretKey } from '@/core/crypto/vault';
import type { ChatEvent, ChatPayload } from '@/core/chat/engine';
import { getIceServers, getTurnPrefs } from '@/core/call/ice';
import { addCallLine, sendCallSignal } from '@/store/chat';
import { endTone, startTone } from '@/lib/sfx';
import { ghostOn } from '@/lib/ghost';
import { t } from '@/lib/i18n';
import { toast } from '@/ui/toast';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';
export type CallMedia = 'audio' | 'video';

interface CallState {
  phase: CallPhase;
  peer: string | null;
  callId: string | null;
  media: CallMedia;
  direction: 'out' | 'in';
  local: MediaStream | null;
  remote: MediaStream | null;
  muted: boolean;
  camOff: boolean;
  facing: 'user' | 'environment';
  startedAt: number | null;
  relayed: boolean;
  /** Chemin pris : direct en IPv6, direct en IPv4, ou par un relais. */
  path: 'ipv6' | 'direct' | 'relay' | null;
  /** Aucun chemin trouvé (ni direct, ni IPv6, ni relais) : on propose un message vocal. */
  unreachable: boolean;
  dismiss: () => void;
  endText: string | null;
  start: (peer: string, media: CallMedia) => Promise<void>;
  accept: (video?: boolean) => Promise<void>;
  decline: () => void;
  hangup: () => void;
  toggleMute: () => void;
  toggleCam: () => void;
  flipCam: () => Promise<void>;
  signal: (ev: ChatEvent) => void;
}

const RING_MS = 45_000;
const OFFER_MAX_AGE = 60;
const GATHER_MS = 2500;

/** Transport des signaux (remplaçable pour les tests de bout en bout). */
let transport: (peer: string, payload: ChatPayload) => Promise<number> = sendCallSignal;
export function setCallTransport(fn: typeof transport): void {
  transport = fn;
}

let pc: RTCPeerConnection | null = null;
let pendingOffer: { sdp: string; at: number } | null = null;
let remoteQueue: RTCIceCandidateInit[] = [];
let outQueue: RTCIceCandidateInit[] = [];
let initialSent = false;
let flushTimer = 0;
let ringTimer = 0;
let dropTimer = 0;
let stopTone: (() => void) | null = null;

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const tag = (ev: ChatEvent, k: string) => ev.rumor.tags.find((x) => x[0] === k)?.[1];

function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function send(payload: ChatPayload): void {
  const peer = useCall.getState().peer;
  if (peer) void transport(peer, payload).catch(() => 0);
}

function tone(kind: 'ring' | 'ringback' | null): void {
  stopTone?.();
  stopTone = kind ? startTone(kind) : null;
}

function flushIce(): void {
  flushTimer = 0;
  const id = useCall.getState().callId;
  if (!id || !outQueue.length) return;
  const batch = outQueue.splice(0, 40);
  send({ type: 'call-ice', callId: id, candidates: batch });
}

async function makePc(): Promise<RTCPeerConnection> {
  const iceServers = await getIceServers(peekSecretKey(), useCall.getState().peer);
  // ICE essaie tout en parallèle et garde le meilleur : direct IPv6, direct IPv4, puis relais.
  const policy: RTCIceTransportPolicy = getTurnPrefs().forceRelay ? 'relay' : 'all';
  const p = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2, iceTransportPolicy: policy });
  p.onicecandidate = (e) => {
    if (!e.candidate || !initialSent) return; // avant l'envoi initial, les candidats partent dans le SDP
    outQueue.push(e.candidate.toJSON());
    if (!flushTimer) flushTimer = window.setTimeout(flushIce, 400);
  };
  p.ontrack = (e) => {
    // Nouvel objet à chaque piste : l'écran se met à jour quand la vidéo arrive après le son.
    const prev = useCall.getState().remote?.getTracks() ?? [];
    const src = e.streams[0]?.getTracks() ?? [e.track];
    useCall.setState({ remote: new MediaStream([...new Set([...prev, ...src, e.track])]) });
  };
  p.onconnectionstatechange = () => {
    const st = p.connectionState;
    const s = useCall.getState();
    if (st === 'connected') {
      window.clearTimeout(dropTimer);
      if (s.phase !== 'active') {
        tone(null);
        useCall.setState({ phase: 'active', startedAt: s.startedAt ?? Date.now() });
        void detectRelay(p);
      }
    } else if (st === 'disconnected') {
      window.clearTimeout(dropTimer);
      dropTimer = window.setTimeout(() => {
        if (p.connectionState !== 'connected') finish(t('call.lost'), 'hangup');
      }, 10_000);
    } else if (st === 'failed') {
      failNet();
    }
  };
  return p;
}

async function detectRelay(p: RTCPeerConnection): Promise<void> {
  try {
    const stats = await p.getStats();
    let pair: { localCandidateId?: string } | undefined;
    stats.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId);
    });
    const local = pair?.localCandidateId ? stats.get(pair.localCandidateId) : undefined;
    const relayed = local?.candidateType === 'relay';
    const addr = String(local?.address ?? local?.ip ?? '');
    useCall.setState({ relayed, path: relayed ? 'relay' : addr.includes(':') ? 'ipv6' : 'direct' });
  } catch {
    /* sans importance */
  }
}

/** Attend la collecte des candidats (au plus 2,5 s) : moins d'allers-retours par les relais. */
function gathered(p: RTCPeerConnection): Promise<void> {
  if (p.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      p.removeEventListener('icegatheringstatechange', check);
      window.clearTimeout(timer);
      resolve();
    };
    const check = () => p.iceGatheringState === 'complete' && done();
    const timer = window.setTimeout(done, GATHER_MS);
    p.addEventListener('icegatheringstatechange', check);
  });
}

async function getMedia(video: boolean, facing: 'user' | 'environment'): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('call.noDevices'));
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: video ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } : false,
  });
}

async function applyQueued(): Promise<void> {
  if (!pc || !pc.remoteDescription) return;
  const list = remoteQueue.splice(0);
  for (const c of list) await pc.addIceCandidate(c).catch(() => {});
}

function cleanup(): void {
  const s = useCall.getState();
  tone(null);
  window.clearTimeout(ringTimer);
  window.clearTimeout(flushTimer);
  window.clearTimeout(dropTimer);
  flushTimer = 0;
  for (const tr of s.local?.getTracks() ?? []) tr.stop();
  try {
    pc?.close();
  } catch {
    /* déjà fermé */
  }
  pc = null;
  pendingOffer = null;
  remoteQueue = [];
  outQueue = [];
  initialSent = false;
}

/** Aucun chemin réseau : l'écran reste affiché et propose un message vocal. */
function failNet(): void {
  const s = useCall.getState();
  if (s.phase === 'idle' || s.phase === 'ended') return;
  finish(t('call.unreachable'), 'failed', `📞 ${t('call.line.unreachable')}`);
  useCall.setState({ unreachable: true });
}

/** Termine l'appel, laisse « Appel terminé » à l'écran un instant, puis revient au repos. */
function finish(text: string, reason: 'hangup' | 'reject' | 'busy' | 'timeout' | 'failed' | null, line?: string): void {
  const s = useCall.getState();
  if (s.phase === 'idle' || s.phase === 'ended') return;
  if (reason && s.callId) send({ type: 'call-end', callId: s.callId, reason });
  if (s.peer && line !== '') {
    const icon = s.media === 'video' ? '🎥' : '📞';
    const short = text === t('call.failed') ? t('call.line.unreachable') : text;
    addCallLine(s.peer, line ?? (s.startedAt ? `${icon} ${t('call.line.done', { d: duration(Date.now() - s.startedAt) })}` : `${icon} ${short}`), s.direction === 'out');
  }
  cleanup();
  if (s.phase === 'active' || s.phase === 'connecting') endTone();
  useCall.setState({ phase: 'ended', endText: text, local: null, remote: null });
  window.setTimeout(() => {
    const now = useCall.getState();
    if (now.phase === 'ended' && !now.unreachable) {
      useCall.setState({ phase: 'idle', peer: null, callId: null, startedAt: null, endText: null, relayed: false, path: null, muted: false, camOff: false });
    }
  }, 1600);
}

async function bringToFront(peerName: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if ('__TAURI_INTERNALS__' in window) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('show_window');
    } catch {
      /* commande absente */
    }
  }
  if (document.hidden) {
    try {
      if ('__TAURI_INTERNALS__' in window) {
        const n = await import('@tauri-apps/plugin-notification');
        if (await n.isPermissionGranted()) n.sendNotification({ title: 'Glimium', body: t('call.notify', { name: peerName }) });
      } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('Glimium', { body: t('call.notify', { name: peerName }), tag: 'glimium-call' });
      }
    } catch {
      /* pas de notification */
    }
  }
}

export const useCall = create<CallState>((set, get) => ({
  phase: 'idle',
  peer: null,
  callId: null,
  media: 'audio',
  direction: 'out',
  local: null,
  remote: null,
  muted: false,
  camOff: false,
  facing: 'user',
  startedAt: null,
  relayed: false,
  path: null,
  unreachable: false,
  dismiss: () => {
    if (get().phase !== 'ended') return;
    set({ phase: 'idle', peer: null, callId: null, startedAt: null, endText: null, relayed: false, path: null, unreachable: false, muted: false, camOff: false });
  },
  endText: null,

  start: async (peer, media) => {
    if (get().phase === 'ended') get().dismiss();
    if (get().phase !== 'idle') return;
    if (ghostOn()) {
      toast(t('call.ghost'));
      return;
    }
    getSecretKey(); // lève si le coffre est verrouillé
    const callId = hex(32);
    set({ phase: 'outgoing', peer, callId, media, direction: 'out', muted: false, camOff: false, facing: 'user', startedAt: null, relayed: false, path: null, unreachable: false, endText: null });
    try {
      const local = await getMedia(media === 'video', 'user');
      if (get().callId !== callId) {
        for (const tr of local.getTracks()) tr.stop();
        return;
      }
      set({ local });
      pc = await makePc();
      for (const tr of local.getTracks()) pc.addTrack(tr, local);
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (get().callId !== callId || !pc) return;
      send({ type: 'call-offer', callId, sdp: pc.localDescription?.sdp ?? '', media });
      initialSent = true;
      tone('ringback');
      ringTimer = window.setTimeout(() => finish(t('call.noAnswer'), 'timeout'), RING_MS);
    } catch (e) {
      toast(e instanceof Error && e.name === 'NotAllowedError' ? t('call.denied') : e instanceof Error ? e.message : String(e));
      finish(t('call.failed'), 'hangup', '');
    }
  },

  accept: async (video) => {
    const s = get();
    if (s.phase !== 'incoming' || !pendingOffer || !s.callId) return;
    const callId = s.callId;
    const offer = pendingOffer;
    tone(null);
    window.clearTimeout(ringTimer);
    const withVideo = video ?? s.media === 'video';
    set({ phase: 'connecting', media: withVideo ? 'video' : 'audio' });
    try {
      const local = await getMedia(withVideo, 'user');
      set({ local });
      pc = await makePc();
      for (const tr of local.getTracks()) pc.addTrack(tr, local);
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await applyQueued();
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if (get().callId !== callId || !pc) return;
      send({ type: 'call-answer', callId, sdp: pc.localDescription?.sdp ?? '' });
      initialSent = true;
      // Pas de connexion au bout de 30 s : il manque sans doute un relais TURN.
      ringTimer = window.setTimeout(() => {
        if (get().phase === 'connecting') failNet();
      }, 30_000);
    } catch (e) {
      toast(e instanceof Error && e.name === 'NotAllowedError' ? t('call.denied') : e instanceof Error ? e.message : String(e));
      finish(t('call.failed'), 'hangup');
    }
  },

  decline: () => {
    if (get().phase !== 'incoming') return;
    finish(t('call.declined'), 'reject', `📞 ${t('call.line.declined')}`);
  },

  hangup: () => {
    const s = get();
    if (s.phase === 'outgoing') finish(t('call.cancelled'), 'hangup', `📞 ${t('call.line.cancelled')}`);
    else finish(t('call.ended'), 'hangup');
  },

  toggleMute: () => {
    const s = get();
    const muted = !s.muted;
    for (const tr of s.local?.getAudioTracks() ?? []) tr.enabled = !muted;
    set({ muted });
  },

  toggleCam: () => {
    const s = get();
    const camOff = !s.camOff;
    for (const tr of s.local?.getVideoTracks() ?? []) tr.enabled = !camOff;
    set({ camOff });
  },

  flipCam: async () => {
    const s = get();
    if (!s.local || !pc) return;
    const facing = s.facing === 'user' ? 'environment' : 'user';
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
      const track = cam.getVideoTracks()[0];
      const sender = pc.getSenders().find((x) => x.track?.kind === 'video');
      await sender?.replaceTrack(track);
      for (const old of s.local.getVideoTracks()) {
        old.stop();
        s.local.removeTrack(old);
      }
      s.local.addTrack(track);
      set({ facing, local: new MediaStream(s.local.getTracks()) });
    } catch {
      toast(t('call.noFlip'));
    }
  },

  signal: (ev) => {
    const s = get();
    const callId = tag(ev, 'call-id');
    if (!callId || !/^[0-9a-f]{64}$/.test(callId)) return;
    switch (ev.cls.type) {
      case 'call-offer': {
        if (ev.mine) return;
        if (ev.rumor.created_at < now() - OFFER_MAX_AGE) return;
        if (s.callId === callId) return; // déjà vu (plusieurs relais)
        const media: CallMedia = tag(ev, 'media') === 'video' ? 'video' : 'audio';
        if (ghostOn()) {
          addCallLine(ev.peer, `📞 ${t('call.line.missedGhost')}`, false, ev.rumor.created_at);
          return;
        }
        if (s.phase !== 'idle' && s.phase !== 'ended') {
          void transport(ev.peer, { type: 'call-end', callId, reason: 'busy' }).catch(() => 0);
          addCallLine(ev.peer, `📞 ${t('call.line.missed')}`, false, ev.rumor.created_at);
          return;
        }
        let sdp = '';
        try {
          sdp = String((JSON.parse(ev.rumor.content) as { sdp?: string }).sdp ?? '');
        } catch {
          return;
        }
        if (!sdp.startsWith('v=0')) return;
        if (s.phase === 'ended') cleanup();
        pendingOffer = { sdp, at: ev.rumor.created_at };
        remoteQueue = [];
        set({ phase: 'incoming', peer: ev.peer, callId, media, direction: 'in', muted: false, camOff: false, startedAt: null, relayed: false, path: null, unreachable: false, endText: null });
        tone('ring');
        ringTimer = window.setTimeout(() => finish(t('call.missed'), null, `📞 ${t('call.line.missed')}`), RING_MS);
        void import('@/store/app').then(({ useApp }) => {
          const p = useApp.getState().profiles[ev.peer];
          void bringToFront(p?.display_name || p?.name || '');
        });
        return;
      }
      case 'call-answer': {
        if (s.callId !== callId) return;
        if (ev.mine) {
          // J'ai décroché sur un autre appareil : celui-ci arrête de sonner.
          if (s.phase === 'incoming') {
            finish(t('call.elsewhere'), null, '');
          }
          return;
        }
        if (s.phase !== 'outgoing' || !pc) return;
        let sdp = '';
        try {
          sdp = String((JSON.parse(ev.rumor.content) as { sdp?: string }).sdp ?? '');
        } catch {
          return;
        }
        tone(null);
        window.clearTimeout(ringTimer);
        set({ phase: 'connecting' });
        void pc
          .setRemoteDescription({ type: 'answer', sdp })
          .then(applyQueued)
          .catch(() => finish(t('call.failed'), 'hangup'));
        ringTimer = window.setTimeout(() => {
          if (get().phase === 'connecting') failNet();
        }, 30_000);
        return;
      }
      case 'call-ice': {
        if (s.callId !== callId || ev.mine) return;
        let list: RTCIceCandidateInit[] = [];
        try {
          const v = JSON.parse(ev.rumor.content);
          if (Array.isArray(v)) list = v.filter((c) => c && typeof c.candidate === 'string').slice(0, 40);
        } catch {
          return;
        }
        if (pc?.remoteDescription) for (const c of list) void pc.addIceCandidate(c).catch(() => {});
        else remoteQueue.push(...list);
        return;
      }
      case 'call-end': {
        if (s.callId !== callId) return;
        const reason = ev.rumor.content;
        if (ev.mine) {
          if (s.phase === 'incoming') finish(t('call.declined'), null, '');
          return;
        }
        if (s.phase === 'incoming') finish(t('call.missed'), null, `📞 ${t('call.line.missed')}`);
        else if (reason === 'reject') finish(t('call.rejected'), null, `📞 ${t('call.line.rejected')}`);
        else if (reason === 'busy') finish(t('call.busy'), null, `📞 ${t('call.line.busy')}`);
        else if (reason === 'failed') {
          finish(t('call.unreachable'), null, `📞 ${t('call.line.unreachable')}`);
          set({ unreachable: true });
        }
        else finish(t('call.ended'), null);
        return;
      }
      default:
        return;
    }
  },
}));

export const isCallSignal = (ev: ChatEvent) => ev.cls.type.startsWith('call-');
