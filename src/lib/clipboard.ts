/**
 * Presse-papiers, sélection de texte et téléchargement de médias.
 * Fonctionne sur navigateur, bureau Tauri (WebKitGTK/WebView2) et mobile Capacitor.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { splitLinks } from '@/ui/rich-text';

interface MediaSavePluginApi {
  begin(opts: { filename: string; mime: string }): Promise<{ id: string }>;
  chunk(opts: { id: string; data: string }): Promise<void>;
  finish(opts: { id: string }): Promise<{ ok: boolean; filename: string }>;
}

const GlimiumMediaSave = registerPlugin<MediaSavePluginApi>('GlimiumMediaSave');

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

async function saveOnAndroidNative(blob: Blob, filename: string): Promise<boolean> {
  const mime = (blob.type || 'application/octet-stream').split(';')[0].trim();
  const { id } = await GlimiumMediaSave.begin({ filename, mime });
  const buf = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 512 * 1024; // 512 Ko par morceau
  for (let off = 0; off < buf.length; off += chunkSize) {
    const slice = buf.subarray(off, Math.min(buf.length, off + chunkSize));
    await GlimiumMediaSave.chunk({ id, data: bytesToBase64(slice) });
  }
  await GlimiumMediaSave.finish({ id });
  return true;
}

async function saveOnTauriNative(blob: Blob, filename: string): Promise<boolean> {
  const { invoke } = await import('@tauri-apps/api/core');
  const id = await invoke<string>('media_save_begin', { filename });
  const buf = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 512 * 1024; // 512 Ko par morceau
  for (let off = 0; off < buf.length; off += chunkSize) {
    const slice = buf.subarray(off, Math.min(buf.length, off + chunkSize));
    await invoke('media_save_chunk', { id, data: bytesToBase64(slice) });
  }
  await invoke('media_save_finish', { id });
  return true;
}

/** Vrai si l'utilisateur vient de sélectionner du texte (évite qu'un clic d'ouverture n'efface la sélection). */
export function hasActiveSelection(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.getSelection?.()?.toString().trim());
  } catch {
    return false;
  }
}

/** Premier lien détecté dans un texte (pour l'action « Copier le lien »). */
export function firstUrl(text: string): string | null {
  if (!text) return null;
  for (const part of splitLinks(text)) {
    if ('url' in part) return part.url;
  }
  return null;
}

/** Copie un texte dans le presse-papiers avec repli textarea si Clipboard API est indisponible. */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Repli ci-dessous (WebView sans contexte sécurisé ou permission refusée).
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
};

function guessExt(src: string, mime?: string): string {
  const cleanMime = (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanMime && MIME_EXT[cleanMime]) return MIME_EXT[cleanMime];
  const m = src.split(/[?#]/)[0]?.match(/\.([a-z0-9]{2,5})$/i);
  if (m?.[1]) return m[1].toLowerCase();
  return 'jpg';
}

function safeFileName(src: string, name?: string, mime?: string): string {
  const base = (name ?? '').trim().replace(/[\\/:*?"<>|]+/g, '-');
  if (base && /\.[a-z0-9]{2,5}$/i.test(base)) return base;
  const ext = guessExt(src, mime);
  return `${base || `glimium-${Date.now()}`}.${ext}`;
}

function triggerDownload(href: string, filename: string, openBlank = false): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  if (openBlank) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Télécharge une image, une vidéo ou un fichier vers l'appareil.
 * Utilise un Blob local quand c'est possible afin d'honorer l'attribut `download` même en cross-origin.
 */
export async function downloadMedia(src: string, name?: string): Promise<boolean> {
  if (!src || typeof document === 'undefined') return false;
  const isAndroidNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const isTauriDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  if (isAndroidNative || isTauriDesktop) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const filename = safeFileName(src, name, blob.type);
      return isAndroidNative
        ? await saveOnAndroidNative(blob, filename)
        : await saveOnTauriNative(blob, filename);
    } catch {
      return false;
    }
  }

  if (src.startsWith('blob:') || src.startsWith('data:')) {
    const mime = src.startsWith('data:') ? src.slice(5, src.indexOf(';')) : undefined;
    triggerDownload(src, safeFileName(src, name, mime));
    return true;
  }
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    triggerDownload(objUrl, safeFileName(src, name, blob.type));
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 15_000);
    return true;
  } catch {
    // Certains serveurs externes refusent CORS : repli lien direct.
    try {
      triggerDownload(src, safeFileName(src, name), true);
      return true;
    } catch {
      return false;
    }
  }
}
