import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/icons';

export const MAX_VOICE_MS = 60_000;

export function formatVoiceTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function pickVoiceMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

export function isVoiceNote(tags: string[][], mime?: string): boolean {
  const m = mime ?? tags.find((t) => t[0] === 'm')?.[1] ?? '';
  if (m.startsWith('audio/')) return true;
  return tags.some((t) => t[0] === 't' && t[1] === 'voice');
}

function barsFrom(seed: string, n = 32): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Array.from({ length: n }, (_, i) => 0.22 + ((h >>> (i % 24)) & 15) / 22);
}

let playingNow: HTMLAudioElement | null = null;

export function VoicePlayer({
  src,
  duration,
  seed,
  loading,
}: {
  src?: string | null;
  duration: number;
  seed?: string;
  loading?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const bars = barsFrom(seed || String(duration) || 'voice');

  useEffect(() => {
    return () => {
      const a = audioRef.current;
      if (a) {
        a.pause();
        audioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setPlaying(false);
    setProgress(0);
    const a = audioRef.current;
    if (a) {
      a.pause();
      audioRef.current = null;
    }
  }, [src]);

  function toggle() {
    if (!src || loading) return;
    let a = audioRef.current;
    if (!a) {
      a = new Audio(src);
      a.preload = 'auto';
      a.onended = () => {
        setPlaying(false);
        setProgress(1);
      };
      a.ontimeupdate = () => {
        const d = a!.duration || duration || 1;
        if (Number.isFinite(d) && d > 0) setProgress(a!.currentTime / d);
      };
      a.onpause = () => setPlaying(false);
      a.onplay = () => setPlaying(true);
      audioRef.current = a;
    }
    if (playing) {
      a.pause();
      return;
    }
    if (playingNow && playingNow !== a) playingNow.pause();
    playingNow = a;
    void a.play().catch(() => undefined);
  }

  const shown = duration ? formatVoiceTime(duration * 1000) : '—';

  return (
    <div className="flex items-center gap-3 rounded-2xl bg-panel px-3 py-2.5">
      <button
        type="button"
        onClick={toggle}
        disabled={!src || loading}
        aria-label={playing ? 'pause' : 'écouter'}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brass text-void disabled:opacity-40"
      >
        <Icon name={playing ? 'pause' : 'play'} className="h-4 w-4" />
      </button>
      <div className="flex min-w-0 flex-1 items-end gap-[3px] py-1" aria-hidden>
        {bars.map((h, i) => {
          const on = progress === 0 ? false : i / bars.length <= progress;
          return (
            <span
              key={i}
              className={`w-[3px] rounded-full ${on || playing ? 'bg-brass' : 'bg-line'}`}
              style={{ height: `${10 + h * 22}px` }}
            />
          );
        })}
      </div>
      <span className="w-10 shrink-0 text-right text-[12px] tabular-nums text-mute">
        {loading ? '…' : shown}
      </span>
    </div>
  );
}

export function useVoiceRec() {
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const startedRef = useRef(0);
  const timerRef = useRef<number>(0);
  const genRef = useRef(0);
  const [phase, setPhase] = useState<'idle' | 'rec' | 'done'>('idle');
  const [ms, setMs] = useState(0);
  const [file, setFile] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);

  function clearTimer() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = 0;
    }
  }

  function killStream() {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
  }

  function stop() {
    clearTimer();
    const rec = recRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
    else killStream();
  }

  function reset() {
    genRef.current += 1;
    stop();
    recRef.current = null;
    chunksRef.current = [];
    setPhase('idle');
    setFile(null);
    setMs(0);
    setError(null);
  }

  async function start() {
    genRef.current += 1;
    const my = genRef.current;
    stop();
    recRef.current = null;
    chunksRef.current = [];
    setFile(null);
    setMs(0);
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Micro indisponible');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      if (my !== genRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      streamRef.current = stream;
      const mime = pickVoiceMime();
      const rec = mime
        ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24_000 })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      rec.onerror = () => {
        if (my !== genRef.current) return;
        setError('Enregistrement raté');
        killStream();
        setPhase('idle');
      };
      rec.onstop = () => {
        clearTimer();
        killStream();
        if (my !== genRef.current) return;
        const type = rec.mimeType || mime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: type.split(';')[0] });
        const dur = Date.now() - startedRef.current;
        recRef.current = null;
        if (dur < 450 || blob.size < 180) {
          setPhase('idle');
          setFile(null);
          setMs(0);
          return;
        }
        setFile(blob);
        setMs(dur);
        setPhase('done');
      };
      recRef.current = rec;
      startedRef.current = Date.now();
      rec.start(250);
      setPhase('rec');
      setMs(0);
      timerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedRef.current;
        setMs(elapsed);
        if (elapsed >= MAX_VOICE_MS) stop();
      }, 180);
      navigator.vibrate?.(12);
    } catch {
      if (my !== genRef.current) return;
      killStream();
      setError('Micro refusé');
      setPhase('idle');
    }
  }

  useEffect(() => {
    return () => {
      clearTimer();
      killStream();
      const rec = recRef.current;
      if (rec && rec.state !== 'inactive') rec.stop();
    };
  }, []);

  return { phase, ms, file, error, start, stop, reset };
}
