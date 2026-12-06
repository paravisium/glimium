/**
 * Photos en messagerie : l’image se construit pendant la réception (mosaïque qui
 * s’affine, ligne de scan lumineuse), puis « se matérialise » d’un coup une fois complète.
 */
import { useEffect, useRef, useState } from 'react';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function rgba(color: string, a: number): string {
  // Accepte #rgb / #rrggbb ; sinon on laisse le navigateur mélanger.
  const m = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return `color-mix(in srgb, ${color} ${Math.round(a * 100)}%, transparent)`;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Jusqu’où (0..1) un JPEG tronqué a réellement été décodé : la zone non reçue est transparente. */
function decodedFront(img: HTMLImageElement): number {
  const w = 48;
  const h = Math.max(8, Math.round((w * img.naturalHeight) / Math.max(1, img.naturalWidth)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return 0;
  g.drawImage(img, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 4; x < w; x += 8) if (data[(y * w + x) * 4 + 3] > 200) return (y + 1) / h;
  }
  return 0;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

/** Réception en cours. `partial` = début d’image déjà décodable (sinon tuiles holographiques). */
export function Materialize({ partial, frac, label }: { partial?: string; frac: number; label?: string }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const st = useRef({ img: null as HTMLImageElement | null, front: 0, shown: frac >= 1 ? 1 : 0, frac: 0, aspect: 0.75, sparks: [] as Spark[], lastRows: 0 });
  const [aspect, setAspect] = useState(0.75);
  st.current.frac = frac;

  useEffect(() => {
    if (!partial) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive || !img.naturalWidth) return;
      const a = Math.min(1.6, Math.max(0.5, img.naturalHeight / img.naturalWidth));
      st.current.img = img;
      st.current.front = decodedFront(img);
      st.current.aspect = a;
      setAspect(a);
    };
    img.src = partial;
    return () => {
      alive = false;
    };
  }, [partial]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = boxRef.current;
    if (!canvas || !box) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    const brass = cssVar('--color-brass', '#f2b544');
    const ink = cssVar('--color-ink', '#ece6d9');
    const sunk = cssVar('--color-sunk', '#1f2128');
    const off = document.createElement('canvas');
    const og = off.getContext('2d');
    const still = reduced();
    let raf = 0;
    let visible = true;
    let lastDraw = 0;
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([e]) => {
            visible = Boolean(e?.isIntersecting);
            if (visible && !raf && !still) raf = requestAnimationFrame(draw);
          })
        : null;
    io?.observe(box);
    const onVis = () => {
      if (!document.hidden && visible && !raf && !still) raf = requestAnimationFrame(draw);
    };
    document.addEventListener('visibilitychange', onVis);
    const draw = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || document.documentElement.classList.contains('win-hidden')) {
        return;
      }
      if (!still && lastDraw && now - lastDraw < 50) {
        raf = requestAnimationFrame(draw);
        return;
      }
      lastDraw = now;
      const s = st.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = box.clientWidth || 240;
      const H = Math.round(W * s.aspect);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = now / 1000;
      const target = s.img ? Math.max(s.front, 0.02) : s.frac;
      s.shown += (target - s.shown) * (still ? 1 : 0.07);
      const fy = s.shown * H;

      g.fillStyle = sunk;
      g.fillRect(0, 0, W, H);

      const cell = W / 14;
      const cols = Math.ceil(W / cell);
      const rows = Math.ceil(H / cell);

      if (s.img && og) {
        // Mosaïque qui s’affine à mesure que les octets arrivent.
        const bw = Math.round(5 + s.frac * 21);
        const bh = Math.max(2, Math.round(bw * s.aspect));
        off.width = bw;
        off.height = bh;
        og.clearRect(0, 0, bw, bh);
        og.drawImage(s.img, 0, 0, bw, bh);
        g.save();
        g.beginPath();
        g.rect(0, 0, W, fy);
        g.clip();
        g.imageSmoothingEnabled = false;
        g.drawImage(off, 0, 0, W, H);
        g.restore();
      } else {
        // Tuiles holographiques : la grille se remplit ligne par ligne.
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++) {
            const y = j * cell;
            if (y > fy) continue;
            const k = Math.sin(t * 2.2 + i * 1.3 + j * 2.1) * 0.5 + 0.5;
            g.fillStyle = rgba(brass, 0.08 + 0.16 * k);
            g.fillRect(i * cell + 1, y + 1, cell - 2, cell - 2);
          }
        }
      }

      // Zone pas encore reçue : constellation de points qui scintillent.
      for (let j = 0; j < rows; j++) {
        const y = j * cell + cell / 2;
        if (y < fy) continue;
        for (let i = 0; i < cols; i++) {
          const k = Math.sin(t * 3 + i * 1.7 + j * 2.3) * 0.5 + 0.5;
          g.fillStyle = rgba(ink, 0.08 + 0.22 * k);
          g.beginPath();
          g.arc(i * cell + cell / 2, y, 1.1 + k * 0.6, 0, Math.PI * 2);
          g.fill();
        }
      }

      // Ligne de scan : halo + trait lumineux + étincelles.
      if (s.shown < 0.995) {
        const band = g.createLinearGradient(0, fy - 26, 0, fy + 6);
        band.addColorStop(0, rgba(brass, 0));
        band.addColorStop(0.8, rgba(brass, 0.45));
        band.addColorStop(1, rgba(brass, 0));
        g.fillStyle = band;
        g.fillRect(0, fy - 26, W, 32);
        g.fillStyle = rgba('#ffffff', 0.85);
        g.fillRect(0, fy - 1, W, 1.5);
        if (!still && s.sparks.length < 40 && Math.random() < 0.6) {
          s.sparks.push({ x: Math.random() * W, y: fy, vx: (Math.random() - 0.5) * 0.6, vy: -0.4 - Math.random() * 1.1, life: 1 });
        }
      }
      for (const p of s.sparks) {
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 0.025;
        g.fillStyle = rgba(brass, Math.max(0, p.life));
        g.fillRect(p.x, p.y, 2, 2);
      }
      s.sparks = s.sparks.filter((p) => p.life > 0);

      // Reflet qui balaie l’ensemble.
      if (!still) {
        const sx = ((t * 0.45) % 1.6) * W * 1.4 - W * 0.4;
        const sweep = g.createLinearGradient(sx, 0, sx + W * 0.35, H);
        sweep.addColorStop(0, rgba('#ffffff', 0));
        sweep.addColorStop(0.5, rgba('#ffffff', 0.07));
        sweep.addColorStop(1, rgba('#ffffff', 0));
        g.fillStyle = sweep;
        g.fillRect(0, 0, W, H);
      }
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <span ref={boxRef} className="mat-box" style={{ aspectRatio: `1 / ${aspect}` }}>
      <canvas ref={canvasRef} className="mat-canvas" aria-hidden />
      <span className="mat-pct">{label ?? `${Math.round(frac * 100)} %`}</span>
    </span>
  );
}

/**
 * Image complète. `animate` : apparition « matérialisation » (pixels qui s’affinent,
 * éclat de lumière). Ne démarre pas tant que l’image est floutée (filtre sécurité).
 */
export function RevealImage({
  src,
  alt,
  className,
  animate,
  noSave = false,
  onDone,
}: {
  src: string;
  alt: string;
  className?: string;
  animate: boolean;
  noSave?: boolean;
  onDone?: () => void;
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [phase, setPhase] = useState<'wait' | 'run' | 'done'>(animate && !reduced() ? 'wait' : 'done');

  useEffect(() => {
    if (phase !== 'wait') return;
    let stop = false;
    let timer = 0;
    const tryStart = () => {
      if (stop) return;
      const img = imgRef.current;
      const hidden = !img || img.closest('.safe-blur') || !img.complete || !img.naturalWidth;
      if (hidden) {
        timer = window.setTimeout(tryStart, 150);
        return;
      }
      setPhase('run');
    };
    tryStart();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'run') return;
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return;
    const g = canvas.getContext('2d');
    if (!g) {
      setPhase('done');
      return;
    }
    const brass = cssVar('--color-brass', '#f2b544');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = img.clientWidth || 240;
    const H = img.clientHeight || 180;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const off = document.createElement('canvas');
    const og = off.getContext('2d');
    const D = 1150;
    const t0 = performance.now();
    let raf = 0;
    wrapRef.current?.animate(
      [
        { transform: 'scale(0.94)', filter: 'brightness(1.6)' },
        { transform: 'scale(1.02)', filter: 'brightness(1.15)', offset: 0.55 },
        { transform: 'scale(1)', filter: 'brightness(1)' },
      ],
      { duration: D, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / D);
      const e = 1 - Math.pow(1 - p, 3);
      g.clearRect(0, 0, W, H);
      const bw = Math.round(26 * Math.pow(2, e * 5));
      if (bw >= W || !og) {
        g.imageSmoothingEnabled = true;
        g.drawImage(img, 0, 0, W, H);
      } else {
        const bh = Math.max(2, Math.round((bw * H) / W));
        off.width = bw;
        off.height = bh;
        og.drawImage(img, 0, 0, bw, bh);
        g.imageSmoothingEnabled = false;
        g.drawImage(off, 0, 0, W, H);
      }
      // Éclat diagonal.
      const sx = (e * 1.7 - 0.45) * W;
      const sweep = g.createLinearGradient(sx - W * 0.3, 0, sx + W * 0.3, H);
      sweep.addColorStop(0, 'rgba(255,255,255,0)');
      sweep.addColorStop(0.5, `rgba(255,255,255,${0.55 * (1 - p)})`);
      sweep.addColorStop(1, 'rgba(255,255,255,0)');
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = sweep;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
      // Bord lumineux qui s’éteint.
      g.strokeStyle = rgba(brass, 0.9 * (1 - p));
      g.lineWidth = 3;
      g.strokeRect(1.5, 1.5, W - 3, H - 3);
      if (p < 1) raf = requestAnimationFrame(frame);
      else {
        setPhase('done');
        onDone?.();
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <span ref={wrapRef} className={`reveal-wrap ${phase}`}>
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        className={className}
        draggable={!noSave}
        style={phase === 'run' ? { visibility: 'hidden' } : undefined}
      />
      {phase === 'run' ? <canvas ref={canvasRef} className="reveal-canvas" aria-hidden /> : null}
    </span>
  );
}
