// Analyse des images SUR L’APPAREIL (nsfwjs, MobileNetV2 ~3,5 Mo).
// Rien n’est envoyé nulle part. Chargé seulement si le filtre est actif.
import { useEffect, useState } from 'react';

export type MediaVerdict = 'pending' | 'ok' | 'nsfw' | 'unknown';

type Model = { classify: (el: HTMLImageElement | HTMLCanvasElement, topk?: number) => Promise<{ className: string; probability: number }[]> };

let modelP: Promise<Model | null> | null = null;
const cache = new Map<string, MediaVerdict>();
const waiting = new Map<string, Promise<MediaVerdict>>();
let chain: Promise<unknown> = Promise.resolve();

const LS_VERDICTS = 'glimium.mediaVerdicts.v1';
const DISK_MAX = 2500;

function loadDiskVerdicts(): Record<string, MediaVerdict> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LS_VERDICTS);
    if (!raw) return {};
    const o = JSON.parse(raw) as Record<string, MediaVerdict>;
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

function saveDiskVerdict(key: string, v: MediaVerdict): void {
  if (typeof localStorage === 'undefined' || v === 'pending') return;
  try {
    const d = loadDiskVerdicts();
    d[key] = v;
    const keys = Object.keys(d);
    if (keys.length > DISK_MAX) {
      for (const k of keys.slice(0, keys.length - DISK_MAX)) delete d[k];
    }
    localStorage.setItem(LS_VERDICTS, JSON.stringify(d));
  } catch {
    /* quota / mode privé */
  }
}

/** Verdicts déjà calculés (survit à la fermeture de l’app). */
(function hydrateVerdictCache() {
  for (const [k, v] of Object.entries(loadDiskVerdicts())) {
    if (v === 'ok' || v === 'nsfw' || v === 'unknown') cache.set(k, v);
  }
})();

function cacheKeyFor(src: string | null | undefined, stableKey?: string): string {
  const sk = stableKey?.trim();
  if (sk) return sk;
  if (!src) return '';
  return keyOf(src);
}

function loadModel(): Promise<Model | null> {
  if (!modelP) {
    modelP = (async () => {
      try {
        const tf = await import('@tensorflow/tfjs');
        tf.enableProdMode();
        try {
          await tf.setBackend('webgl');
        } catch {
          await tf.setBackend('cpu');
        }
        await tf.ready();
        const [{ load }, { MobileNetV2Model }] = await Promise.all([
          import('nsfwjs/core'),
          import('nsfwjs/models/mobilenet_v2'),
        ]);
        return (await load('MobileNetV2', { modelDefinitions: [MobileNetV2Model] })) as unknown as Model;
      } catch (e) {
        console.warn('[glimium] analyse d’images indisponible', e);
        return null;
      }
    })();
  }
  return modelP;
}

/** Décision à partir des probabilités du modèle (exportée pour les tests). */
/** Précharge le modèle (ex. dès qu’une photo commence à arriver) pour qu’il soit prêt à la fin. */
export function warmUpScanner(): void {
  void loadModel();
}

export function decide(preds: { className: string; probability: number }[]): 'ok' | 'nsfw' {
  const p = (n: string) => preds.find((x) => x.className === n)?.probability ?? 0;
  const porn = p('Porn');
  const hentai = p('Hentai');
  const sexy = p('Sexy');
  if (porn >= 0.45 || hentai >= 0.55) return 'nsfw';
  if (porn + hentai + sexy * 0.6 >= 0.7) return 'nsfw';
  return 'ok';
}

function keyOf(src: string): string {
  return src.length > 200 ? `${src.length}:${src.slice(0, 64)}:${src.slice(-120)}` : src;
}

const local = (src: string) => src.startsWith('data:') || src.startsWith('blob:');

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!local(src)) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const timer = window.setTimeout(() => resolve(null), 15000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

/** Image clé d’une vidéo locale (les vidéos distantes ne sont pas lisibles sans CORS). */
function videoFrame(src: string): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const done = (c: HTMLCanvasElement | null) => {
      window.clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      resolve(c);
    };
    const timer = window.setTimeout(() => done(null), 15000);
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(1, (v.duration || 2) / 2);
    };
    v.onseeked = () => {
      const c = document.createElement('canvas');
      c.width = 224;
      c.height = Math.max(1, Math.round((224 * (v.videoHeight || 224)) / (v.videoWidth || 224)));
      try {
        c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
        done(c);
      } catch {
        done(null);
      }
    };
    v.onerror = () => done(null);
    v.src = src;
  });
}

async function run(src: string, video: boolean): Promise<MediaVerdict> {
  if (video && !local(src)) return 'unknown';
  const model = await loadModel();
  if (!model) return 'unknown';
  const el = video ? await videoFrame(src) : await loadImage(src);
  if (!el) return 'unknown';
  try {
    return decide(await model.classify(el, 5));
  } catch {
    return 'unknown'; // image distante sans CORS : illisible pour l’analyse
  }
}

function storeVerdict(k: string, v: MediaVerdict): void {
  cache.set(k, v);
  saveDiskVerdict(k, v);
  if (cache.size > 1200) cache.delete(cache.keys().next().value as string);
}

/** Analyse une image (ou une vidéo locale), une à la fois, avec cache mémoire + disque. */
export function scanMedia(src: string, video = false, stableKey?: string): Promise<MediaVerdict> {
  const k = cacheKeyFor(src, stableKey);
  if (!k || !src) return Promise.resolve('unknown');
  const hit = cache.get(k);
  if (hit) return Promise.resolve(hit);
  const w = waiting.get(k);
  if (w) return w;
  const p = new Promise<MediaVerdict>((resolve) => {
    chain = chain.then(async () => {
      const v = await run(src, video).catch(() => 'unknown' as const);
      storeVerdict(k, v);
      waiting.delete(k);
      resolve(v);
    });
  });
  waiting.set(k, p);
  return p;
}

export function cachedVerdict(src: string | null | undefined, stableKey?: string): MediaVerdict | undefined {
  const k = cacheKeyFor(src, stableKey);
  return k ? cache.get(k) : undefined;
}

/** Verdict pour un média affiché. `enabled=false` → 'ok' sans rien charger. */
export function useMediaVerdict(
  src: string | null | undefined,
  enabled: boolean,
  video = false,
  stableKey?: string,
): MediaVerdict {
  const [v, setV] = useState<MediaVerdict>(() => {
    if (!enabled || !src) return 'ok';
    return cachedVerdict(src, stableKey) ?? 'pending';
  });
  useEffect(() => {
    if (!enabled || !src) {
      setV('ok');
      return;
    }
    const hit = cachedVerdict(src, stableKey);
    if (hit) {
      setV(hit);
      return;
    }
    setV('pending');
    let alive = true;
    void scanMedia(src, video, stableKey).then((r) => alive && setV(r));
    return () => {
      alive = false;
    };
  }, [src, enabled, video, stableKey]);
  return v;
}
