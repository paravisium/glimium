/**
 * Avatars Nostr : télécharge l’image et la met en data: URL (comme les profils Glimium natifs).
 * Évite le placeholder abs.twimg.com et les blocages hotlink pbs.twimg.com dans le client.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function avatarDownloadUrl(url) {
  if (!url?.startsWith('http')) return url;
  if (url.includes('_400x400.')) return url.replace('_400x400.', '_normal.');
  if (url.includes('_bigger.')) return url.replace('_bigger.', '_normal.');
  if (url.includes('/profile_images/') && !/_normal\.|_mini\.|_400x400\./i.test(url)) {
    return url.replace(/(\.[a-z]+)$/i, '_normal$1');
  }
  return url;
}

async function httpToDataUrl(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'image/*' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 64) throw new Error('image vide');
  const mime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
  if (dataUrl.length > 28_000) throw new Error(`avatar trop lourd (${dataUrl.length} chars)`);
  return dataUrl;
}

/** Résout la photo (cache fichier par bot, invalidé si l’URL source change). */
export async function resolveBotPicture(persona, stateDir) {
  const raw = (persona.picture ?? '').trim();
  if (!raw) return undefined;
  if (raw.startsWith('data:')) return raw;

  const cachePath = path.join(stateDir, `${persona.id}-avatar.json`);
  try {
    const hit = JSON.parse(await fs.readFile(cachePath, 'utf8'));
    if (hit?.source === raw && hit?.dataUrl?.startsWith('data:')) return hit.dataUrl;
  } catch {
    /* recalcul */
  }

  const downloadUrl = avatarDownloadUrl(raw);
  const dataUrl = await httpToDataUrl(downloadUrl);
  await fs.mkdir(stateDir, { recursive: true });
  await fs.writeFile(cachePath, JSON.stringify({ source: raw, dataUrl }), 'utf8');
  return dataUrl;
}