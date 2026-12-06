import { nip19 } from 'nostr-tools';
import type { ProfileRow } from '@/core/storage/dexie-db';
import { ghostFromTags } from '@/core/media-swarm/ghost-codec';
import { handleFromPubkey, isPlaceholderName } from '@/lib/persona';

export function appOrigin(): string {
  try {
    const o = window.location.origin;
    if (o && !/localhost|127\.0\.0\.1|capacitor:|https:\/\/localhost/i.test(o)) return o;
  } catch {
    /* */
  }
  return 'https://glimium.paravisium.com';
}

export function shortKey(pubkey: string): string {
  try {
    return nip19.npubEncode(pubkey).slice(0, 12);
  } catch {
    return pubkey.slice(0, 8);
  }
}

export function displayName(profile?: ProfileRow, pubkey?: string): string {
  const raw = (profile?.display_name || profile?.name || '').trim();
  if (raw && !isPlaceholderName(raw)) return raw;
  if (pubkey) return handleFromPubkey(pubkey);
  return raw || 'anonyme';
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1)} Mo`;
}

export function extractMedia(content: string, tags: string[][]): { ghost: string | null; urls: string[] } {
  const ghost = ghostFromTags(tags);
  const urls = [
    ...content.matchAll(/https?:\/\/\S+\.(?:jpg|jpeg|png|webp|gif|mp4|webm|mp3|m4a|ogg|opus|weba|aac)(?:\?\S*)?/gi),
  ].map((m) => m[0]);
  const imeta = tags.filter((t) => t[0] === 'imeta').flatMap((t) => t.slice(1));
  for (const part of imeta) {
    const m = part.match(/^url\s+(\S+)/);
    if (m) urls.push(m[1]);
  }
  return { ghost, urls: [...new Set(urls)] };
}

const IMG_URL = /\.(?:jpg|jpeg|png|webp|gif)(\?|$)/i;
const VID_URL = /\.(?:mp4|webm)(\?|$)/i;

/** Découpe image / vidéo pour le fil (notes avec vignette + MP4 Twitter). */
export function splitFeedMedia(urls: string[]): {
  imageUrl: string | undefined;
  videoUrl: string | undefined;
} {
  const imageUrl = urls.find((u) => IMG_URL.test(u.split('#')[0]));
  const videoUrl = urls.find((u) => VID_URL.test(u.split('#')[0]));
  return { imageUrl, videoUrl };
}

/**
 * Retire du texte les adresses des médias (affichés à part, en image, vidéo ou son).
 * Les autres liens restent dans le texte, où ils sont rendus cliquables.
 */
export function stripUrls(content: string, media: string[] = []): string {
  let out = content;
  for (const u of media) out = out.split(u).join('');
  return out
    .replace(/https?:\/\/\S+\.(?:jpg|jpeg|png|webp|gif|mp4|webm|mp3|m4a|ogg|opus|weba|aac)(?:\?\S*)?/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}
