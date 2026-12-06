#!/usr/bin/env node
/**
 * Republie des RT vidéo (vignette + MP4 à jour) sans doublon de clé seen :
 * retire la clé nitter, reposte une fois via fetchNewIIFBS.
 * Usage : node --env-file=../.env republish-video-posts.mjs 2128444124487450946 2128443493832126557
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bot } from '../glimium-bot.mjs';
import { fetchNewIIFBS } from './sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE =
  process.env.ANIMATEURS_STATE_DIR ?
    path.join(process.env.ANIMATEURS_STATE_DIR, 'animateurs-state.json')
  : path.join(__dirname, 'state', 'animateurs-state.json');

async function loadState() {
  const raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
  return { seen: new Set(raw.seen ?? []), raw };
}

async function saveState(raw, seen) {
  raw.seen = [...seen];
  await fs.writeFile(STATE_FILE, JSON.stringify(raw, null, 2));
}

function keysForStatus(statusId) {
  return [
    `nitter:IIFBS_:${statusId}`,
    `nitter:IIFBS_:rt:${statusId}`,
    `nitter:IIFBS_:reply:${statusId}`,
  ];
}

async function main() {
  const statusIds = process.argv.slice(2).filter((a) => /^\d+$/.test(a));
  if (!statusIds.length) {
    console.error('Indique au moins un statusId X (ex. 2128444124487450946)');
    process.exit(1);
  }
  const nsec = process.env.BOT_IIFBS_KEY;
  if (!nsec) throw new Error('BOT_IIFBS_KEY manquant');

  const state = await loadState();
  const bot = new Bot({ key: nsec, bot: true });
  await bot.start();
  await new Promise((r) => setTimeout(r, 1500));

  for (const statusId of statusIds) {
    for (const key of keysForStatus(statusId)) state.seen.delete(key);
    await saveState(state.raw, state.seen);

    const fresh = await fetchNewIIFBS(state.seen);
    const post = fresh.find((p) => p.key.includes(statusId));
    if (!post) {
      console.warn(`[warn] aucun post frais pour ${statusId}`);
      continue;
    }
    const ev = await bot.publishNote(post.text, post.tags);
    state.seen.add(post.key);
    await saveState(state.raw, state.seen);
    console.log(`[ok] ${post.key}`);
    console.log('     vignette:', post.text.match(/https:\/\/pbs\.twimg\.com\/\S+/)?.[0] ?? '—');
    console.log(`     note ${ev.id.slice(0, 14)}…`);
    await new Promise((r) => setTimeout(r, 5000));
  }

  bot.stop();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});