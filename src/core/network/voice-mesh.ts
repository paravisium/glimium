import type { Event as NostrEvent, EventTemplate } from 'nostr-tools';
import { ghostOn } from '@/lib/ghost';
import { finalizeEvent } from 'nostr-tools/pure';
import { getSecretKey, peekLocalPubkey } from '@/core/crypto/vault';
import { relayHub } from '@/core/network/relay-pool';
import { KIND_SIGNAL, protectIce } from '@/core/media-swarm/webrtc-swarm';
import { sleep } from '@/lib/time';

const ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }];

export interface VoiceRoomState {
  active: boolean;
  room: string | null;
  muted: boolean;
  peers: string[];
  error: string | null;
}

let localStream: MediaStream | null = null;
let currentRoom: string | null = null;
let mutedState = false;
let unsubSignal: (() => void) | null = null;
const peerMap = new Map<string, RTCPeerConnection>();
const audioElements = new Map<string, HTMLAudioElement>();
const listeners = new Set<(state: VoiceRoomState) => void>();

function snapshot(): VoiceRoomState {
  return {
    active: Boolean(currentRoom),
    room: currentRoom,
    muted: mutedState,
    peers: [...peerMap.keys()],
    error: null,
  };
}

function emit(err?: string | null) {
  const s = { ...snapshot(), error: err ?? null };
  for (const fn of listeners) fn(s);
}

export function onVoiceState(fn: (s: VoiceRoomState) => void): () => void {
  listeners.add(fn);
  fn(snapshot());
  return () => listeners.delete(fn);
}

function tuneOpusLowBitrate(sdp: string): string {
  // Force Opus CBR/VBR bas débit (~16 kbps, DTX + FEC activés pour survie réseau faible)
  return sdp.replace(
    /a=fmtp:(\d+) minptime=10;useinbandfec=1/g,
    'a=fmtp:$1 minptime=20;useinbandfec=1;usedtx=1;maxaveragebitrate=16000;stereo=0',
  );
}

async function waitIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await Promise.race([
    new Promise<void>((resolve) => {
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') resolve();
      });
    }),
    sleep(1600),
  ]);
}

async function publishVoiceSignal(tags: string[][], content: unknown): Promise<void> {
  const sk = getSecretKey();
  const now = Math.floor(Date.now() / 1000);
  const ev = finalizeEvent(
    {
      kind: KIND_SIGNAL,
      created_at: now,
      tags: [...tags, ['expiration', String(now + 60)]],
      content: JSON.stringify(content),
    } satisfies EventTemplate,
    sk,
  );
  await relayHub.publish(ev);
}

function attachRemoteTrack(peerPubkey: string, pc: RTCPeerConnection) {
  pc.ontrack = (ev) => {
    const stream = ev.streams[0];
    if (!stream) return;
    let audio = audioElements.get(peerPubkey);
    if (!audio) {
      audio = new Audio();
      audio.autoplay = true;
      audioElements.set(peerPubkey, audio);
    }
    audio.srcObject = stream;
    void audio.play().catch(() => undefined);
    emit();
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'closed' || pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      peerMap.delete(peerPubkey);
      const a = audioElements.get(peerPubkey);
      if (a) {
        a.pause();
        a.srcObject = null;
        audioElements.delete(peerPubkey);
      }
      emit();
    }
  };
}

async function handleVoiceSignal(ev: NostrEvent): Promise<void> {
  const self = peekLocalPubkey();
  if (!self || ev.pubkey === self || !currentRoom) return;
  const room = ev.tags.find((t) => t[0] === 'room')?.[1];
  const subKind = ev.tags.find((t) => t[0] === 'voice')?.[1];
  if (room !== currentRoom || !subKind) return;

  if (subKind === 'join' && localStream && !peerMap.has(ev.pubkey) && peerMap.size < 4) {
    if (ghostOn()) return; // mode fantôme : pas de connexion directe (révélerait l’IP)
    const pc = new RTCPeerConnection({ iceServers: ICE });
    for (const track of localStream.getAudioTracks()) pc.addTrack(track, localStream);
    attachRemoteTrack(ev.pubkey, pc);
    const offer = await pc.createOffer();
    const sdp = offer.sdp ? tuneOpusLowBitrate(offer.sdp) : offer.sdp;
    await pc.setLocalDescription({ type: 'offer', sdp });
    await waitIce(pc);
    peerMap.set(ev.pubkey, pc);
    emit();
    await publishVoiceSignal(
      [
        ['room', currentRoom],
        ['voice', 'offer'],
        ['p', ev.pubkey],
      ],
      { sdp: pc.localDescription?.sdp ? protectIce(pc.localDescription.sdp) : '' },
    );
    return;
  }

  if (subKind === 'offer' && localStream) {
    const dest = ev.tags.find((t) => t[0] === 'p')?.[1];
    if (dest && dest !== self) return;
    let payload: { sdp?: string } = {};
    try {
      payload = JSON.parse(ev.content) as { sdp?: string };
    } catch {
      return;
    }
    if (!payload.sdp) return;
    if (ghostOn()) return; // mode fantôme : pas de connexion directe (révélerait l’IP)
    const pc = new RTCPeerConnection({ iceServers: ICE });
    for (const track of localStream.getAudioTracks()) pc.addTrack(track, localStream);
    attachRemoteTrack(ev.pubkey, pc);
    await pc.setRemoteDescription({ type: 'offer', sdp: protectIce(payload.sdp) });
    const answer = await pc.createAnswer();
    const sdp = answer.sdp ? tuneOpusLowBitrate(answer.sdp) : answer.sdp;
    await pc.setLocalDescription({ type: 'answer', sdp });
    await waitIce(pc);
    peerMap.set(ev.pubkey, pc);
    emit();
    await publishVoiceSignal(
      [
        ['room', currentRoom],
        ['voice', 'answer'],
        ['p', ev.pubkey],
      ],
      { sdp: pc.localDescription?.sdp ? protectIce(pc.localDescription.sdp) : '' },
    );
    return;
  }

  if (subKind === 'answer') {
    const dest = ev.tags.find((t) => t[0] === 'p')?.[1];
    if (dest && dest !== self) return;
    const pc = peerMap.get(ev.pubkey);
    if (!pc || pc.signalingState !== 'have-local-offer') return;
    let payload: { sdp?: string } = {};
    try {
      payload = JSON.parse(ev.content) as { sdp?: string };
    } catch {
      return;
    }
    if (!payload.sdp) return;
    await pc.setRemoteDescription({ type: 'answer', sdp: protectIce(payload.sdp) });
    emit();
  }
}

export async function joinVoiceRoom(room: string): Promise<void> {
  if (currentRoom === room) return;
  leaveVoiceRoom();
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 16000,
      },
      video: false,
    });
  } catch {
    emit('Micro inaccessible ou refusé');
    return;
  }
  currentRoom = room;
  mutedState = false;
  emit();

  unsubSignal = relayHub.subscribe(
    [{ kinds: [KIND_SIGNAL], since: Math.floor(Date.now() / 1000) - 30, limit: 40 }],
    (ev) => {
      void handleVoiceSignal(ev);
    },
  );

  await publishVoiceSignal(
    [
      ['room', room],
      ['voice', 'join'],
    ],
    { codec: 'opus/16k' },
  );
}

export function toggleVoiceMute(): void {
  if (!localStream) return;
  mutedState = !mutedState;
  for (const t of localStream.getAudioTracks()) {
    t.enabled = !mutedState;
  }
  emit();
}

export function leaveVoiceRoom(): void {
  unsubSignal?.();
  unsubSignal = null;
  for (const pc of peerMap.values()) pc.close();
  peerMap.clear();
  for (const a of audioElements.values()) {
    a.pause();
    a.srcObject = null;
  }
  audioElements.clear();
  if (localStream) {
    for (const t of localStream.getTracks()) t.stop();
    localStream = null;
  }
  currentRoom = null;
  mutedState = false;
  emit();
}
