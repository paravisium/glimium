function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image illisible'));
    };
    img.src = url;
  });
}

async function canvasBlob(
  img: CanvasImageSource,
  w: number,
  h: number,
  quality: number,
  type = 'image/webp',
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, w);
  canvas.height = Math.max(1, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error('encodage webp impossible');
  return blob;
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export interface GhostBundle {
  ghostTag: string;
  ghostDataUrl: string;
  preview: Blob;
  hd: Blob;
  width: number;
  height: number;
  dominant: string;
}

async function ghostUrl(img: CanvasImageSource, ratio: number): Promise<string> {
  const tries: Array<[number, number, string]> = [
    [32, 0.32, 'image/webp'],
    [28, 0.24, 'image/webp'],
    [24, 0.2, 'image/jpeg'],
    [16, 0.16, 'image/jpeg'],
    [12, 0.12, 'image/jpeg'],
  ];
  let last = '';
  for (const [w, q, type] of tries) {
    const blob = await canvasBlob(img, w, Math.max(1, Math.round(w / ratio)), q, type);
    last = await dataUrl(blob);
    if (last.length <= 1500) return last;
  }
  return last;
}

async function previewBlob(img: CanvasImageSource, ratio: number, maxW: number): Promise<Blob> {
  let w = Math.min(maxW, 720);
  let q = 0.62;
  let blob = await canvasBlob(img, w, Math.max(1, Math.round(w / ratio)), q);
  for (let i = 0; i < 8 && (blob.size > 50_000 || blob.size < 12_000); i++) {
    if (blob.size > 50_000) {
      if (q > 0.28) q -= 0.08;
      else w = Math.max(240, Math.floor(w * 0.85));
    } else {
      q = Math.min(0.82, q + 0.08);
    }
    blob = await canvasBlob(img, w, Math.max(1, Math.round(w / ratio)), q);
  }
  return blob;
}

export async function encodeGhost(file: Blob): Promise<GhostBundle> {
  const img = await loadImage(file);
  const ratio = img.width / img.height || 1;
  const ghostDataUrl = await ghostUrl(img, ratio);
  const preview = await previewBlob(img, ratio, Math.min(720, img.width));
  let hd = await canvasBlob(img, Math.min(1440, img.width), Math.round(Math.min(1440, img.width) / ratio), 0.82);
  if (hd.size > 15 * 1024 * 1024) {
    hd = await canvasBlob(img, Math.min(1080, img.width), Math.round(Math.min(1080, img.width) / ratio), 0.7, 'image/jpeg');
  }

  const sample = document.createElement('canvas');
  sample.width = 1;
  sample.height = 1;
  sample.getContext('2d')?.drawImage(img, 0, 0, 1, 1);
  const px = sample.getContext('2d')?.getImageData(0, 0, 1, 1).data;
  const dominant = px ? `rgb(${px[0]},${px[1]},${px[2]})` : '#333';

  return {
    ghostTag: ghostDataUrl,
    ghostDataUrl,
    preview,
    hd,
    width: img.width,
    height: img.height,
    dominant,
  };
}

export function ghostFromTags(tags: string[][]): string | null {
  const g = tags.find((t) => t[0] === 'ghost' && t[1]);
  return g?.[1] ?? null;
}

export interface VideoLayers {
  ghostDataUrl: string;
  preview: Blob;
  hd: Blob;
  previewMime: string;
}

async function clipThreeSeconds(video: HTMLVideoElement): Promise<Blob | null> {
  const cap = video as HTMLVideoElement & { captureStream?: (fps?: number) => MediaStream };
  if (typeof MediaRecorder === 'undefined' || !cap.captureStream) return null;
  const stream = cap.captureStream(12);
  if (!stream.getVideoTracks().length) return null;
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ? 'video/webm;codecs=vp8' : 'video/webm';
  return new Promise((resolve) => {
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 180_000 });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    rec.onerror = () => resolve(null);
    rec.onstop = () => {
      const blob = new Blob(parts, { type: 'video/webm' });
      resolve(blob.size > 800 ? blob : null);
    };
    try {
      video.currentTime = 0;
      void video.play().then(() => {
        rec.start(400);
        window.setTimeout(() => {
          if (rec.state === 'recording') rec.stop();
          video.pause();
        }, 3000);
      });
    } catch {
      resolve(null);
    }
  });
}

export async function encodeVideoLayers(file: Blob): Promise<VideoLayers> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    await new Promise<void>((resolve) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => resolve();
      window.setTimeout(() => resolve(), 2500);
    });
    try {
      video.currentTime = Math.min(0.2, (video.duration || 1) * 0.05);
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        window.setTimeout(() => resolve(), 800);
      });
    } catch {
      /* frame 0 */
    }
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 360;
    const ratio = w / h || 1;
    const ghostDataUrl = await ghostUrl(video, ratio);
    const clip = await clipThreeSeconds(video);
    let hd = file;
    if (hd.size > 15 * 1024 * 1024) {
      hd = clip ?? (await previewBlob(video, ratio, 640));
    }
    if (clip) return { ghostDataUrl, preview: clip, hd, previewMime: 'video/webm' };
    const preview = await previewBlob(video, ratio, 640);
    return { ghostDataUrl, preview, hd, previewMime: preview.type || 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}
