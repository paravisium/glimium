/**
 * Effets plein écran.
 * - wizz : l'écran tremble (ici) ;
 * - danse : vidéo sur fond vert (ici, DanceClip) ;
 * - tous les autres jouent avec les bulles et les cartes à l'écran (fx-interact.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { onFx } from '@/core/chat/fx';
import type { Fx } from '@/core/chat/protocol';
import { play, playFxTone, soundsOn, vibrate } from '@/lib/sfx';
import danceMp4 from '@/assets/winks/dance.mp4?url';
import danceWebm from '@/assets/winks/dance.webm?url';
import { runInteractive } from './fx-interact';

export { WINK_ART, FX_EMOJI } from './fx-art';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function FxLayer() {
  const [danceKey, setDanceKey] = useState<number | null>(null);

  useEffect(
    () =>
      onFx((fx: Fx) => {
        if (fx === 'wizz') {
          play('wizz');
          vibrate([18, 22, 18, 22, 18, 22, 18, 22, 18, 22]);
          if (!reduced()) {
            document.documentElement.classList.remove('wizzing');
            void document.documentElement.offsetWidth;
            document.documentElement.classList.add('wizzing');
            window.setTimeout(() => document.documentElement.classList.remove('wizzing'), 1000);
          }
          return;
        }
        if (fx === 'dance') {
          vibrate([18, 80, 18]);
          setDanceKey(Date.now());
          return;
        }
        playFxTone(fx);
        if (fx === 'boom') vibrate([40, 30, 80, 30, 40]);
        if (fx === 'knock') vibrate([30, 80, 30, 80, 40]);
        runInteractive(fx);
      }),
    [],
  );

  if (danceKey === null) return null;
  return (
    <div className="fx-layer fx-dance" key={danceKey} aria-hidden>
      <DanceClip onDone={() => setDanceKey((k) => (k === danceKey ? null : k))} />
    </div>
  );
}

/**
 * Danse : vidéo sur fond vert (reprise d'undr) dont on retire le vert à chaque image,
 * dessinée dans un canvas. La musique est celle de la vidéo.
 */
function DanceClip({ onDone }: { onDone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const video = document.createElement('video');
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.muted = !soundsOn();
    // WebM (VP9 + Opus) se lit partout, y compris les navigateurs sans H.264 ; MP4 en secours.
    video.src = video.canPlayType('video/webm; codecs="vp9, opus"') ? danceWebm : danceMp4;
    let ctx: CanvasRenderingContext2D | null = null;
    let raf = 0;
    let closed = false;
    let safety = 0;

    const close = () => {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(safety);
      video.pause();
      video.removeAttribute('src');
      video.load();
      doneRef.current();
    };

    const tick = () => {
      if (closed) return;
      if (video.readyState >= 2 && video.videoWidth) {
        const w = Math.min(320, video.videoWidth);
        const h = Math.max(1, Math.round(video.videoHeight * (w / video.videoWidth)));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          ctx = canvas.getContext('2d', { willReadFrequently: true });
        }
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          chromaKey(ctx, w, h);
        }
      }
      if (video.ended) close();
      else raf = requestAnimationFrame(tick);
    };

    const start = () => {
      const ms = (Number.isFinite(video.duration) && video.duration ? video.duration : 9.5) * 1000 + 400;
      safety = window.setTimeout(close, ms);
      void video.play().catch(() => {
        // Lecture avec son refusée (pas de geste récent) : on danse en silence.
        video.muted = true;
        void video.play().catch(close);
      });
      raf = requestAnimationFrame(tick);
    };

    video.onended = close;
    video.onerror = close;
    if (video.readyState >= 2) start();
    else video.onloadeddata = start;
    return () => {
      closed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(safety);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, []);

  return (
    <div className="stage dance">
      <canvas ref={canvasRef} className="wink-art" />
    </div>
  );
}

/** Retire le fond vert d'une image déjà réduite (algorithme d'undr). */
function chromaKey(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const diff = g - Math.max(r, b);
    if (g > 80 && diff > 12) {
      const k = Math.min(1, (diff - 12) / 32);
      d[i + 3] = Math.round(d[i + 3] * (1 - k));
      if (d[i + 3] && k < 1) d[i + 1] = Math.round(g * (1 - Math.min(1, diff / 48) * 0.35));
    }
  }
  ctx.putImageData(img, 0, 0);
}
