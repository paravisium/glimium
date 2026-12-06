#!/usr/bin/env node
/**
 * Une fois : publie en commentaire les réponses @Grok manquantes pour des notes IIFBS déjà relayées.
 * Usage (sur le CT animateurs) :
 *   node --env-file=../.env backfill-grok.mjs
 *   node --env-file=../.env backfill-grok.mjs --note 0000106f63… --status 2128479642948370777
 */
import { Bot } from '../glimium-bot.mjs'; // depuis animateurs/
import { refetchGrokReply } from './sources.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE =
  process.env.ANIMATEURS_STATE_DIR ?
    path.join(process.env.ANIMATEURS_STATE_DIR, 'animateurs-state.json')
  : path.join(__dirname, 'state', 'animateurs-state.json');

const RELAYS = (process.env.GLIMIUM_BOT_RELAYS ?? 'wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const DEFAULT_JOBS = [
  { statusId: '2128479642948370777', idPrefix: '0000106f63' },
  { statusId: '2128483292282524004', idPrefix: '00004495f4' },
];

function parseArgs() {
  const args = process.argv.slice(2);
  const jobs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--note' && args[i + 1] && args[i + 2] === '--status' && args[i + 3]) {
      jobs.push({ statusId: args[i + 3], idPrefix: args[i + 1].slice(0, 10) });
      i += 3;
    }
  }
  return jobs.length ? jobs : DEFAULT_JOBS;
}

function queryRelay(relay, pubkey, limit = 80) {
  return new Promise((resolve) => {
    const ws = new globalThis.WebSocket(relay);
    const events = [];
    const sub = crypto.randomUUID();
    const done = () => {
      try {
        ws.close();
      } catch {
        /* */
      }
      resolve(events);
    };
    const timer = setTimeout(done, 12_000);
    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify([
          'REQ',
          sub,
          { kinds: [1], authors: [pubkey], limit },
        ]),
      );
    });
    ws.addEventListener('message', (ev) => {
      try {
        const raw = typeof ev.data === 'string' ? ev.data : ev.data.toString();
        const msg = JSON.parse(raw);
        if (msg[0] === 'EVENT' && msg[1] === sub) events.push(msg[2]);
        if (msg[0] === 'EOSE' && msg[1] === sub) {
          clearTimeout(timer);
          done();
        }
      } catch {
        /* */
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      done();
    });
  });
}

async function loadState() {
  try {
    const raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
    return { seen: new Set(raw.seen ?? []), pendingGrok: raw.pendingGrok ?? [] };
  } catch {
    return { seen: new Set(), pendingGrok: [] };
  }
}

async function saveState(seen, pendingGrok) {
  let raw = {};
  try {
    raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
  } catch {
    /* */
  }
  raw.seen = [...seen];
  raw.pendingGrok = pendingGrok;
  await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify(raw, null, 2));
}

async function findNoteId(pubkey, idPrefix) {
  for (const relay of RELAYS) {
    const events = await queryRelay(relay, pubkey, 100);
    const hit = events.find(
      (ev) => ev.id.startsWith(idPrefix) && /@grok\b/i.test(ev.content),
    );
    if (hit) return hit.id;
  }
  return null;
}

async function main() {
  const nsec = process.env.BOT_IIFBS_KEY;
  if (!nsec) throw new Error('BOT_IIFBS_KEY manquant');
  const bot = new Bot({ key: nsec, bot: true });
  const pubkey = bot.pubkey;
  await bot.start();
  await new Promise((r) => setTimeout(r, 2000));

  const state = await loadState();
  const jobs = parseArgs();

  for (const { statusId, idPrefix } of jobs) {
    const grokReplyKey = `nitter:IIFBS_:grok:${statusId}`;
    if (state.seen.has(grokReplyKey)) {
      console.log(`[skip] ${statusId} déjà traité (${grokReplyKey})`);
      continue;
    }
    const noteId = await findNoteId(pubkey, idPrefix);
    if (!noteId) {
      console.warn(`[warn] note introuvable pour préfixe ${idPrefix}`);
      continue;
    }
    const hit = await refetchGrokReply('IIFBS_', `/IIFBS_/status/${statusId}`, statusId);
    if (!hit?.grokReply) {
      console.warn(`[warn] pas de réponse Grok sur Nitter pour ${statusId}`);
      continue;
    }
    const key = hit.grokReplyKey ?? grokReplyKey;
    try {
      const rev = await bot.publishReply(noteId, hit.grokReply);
      state.seen.add(key);
      console.log(`[ok] Grok sous ${noteId.slice(0, 12)}… → ${rev.id.slice(0, 12)}…`);
    } catch (e) {
      console.error(`[err] ${statusId}:`, e instanceof Error ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }

  await saveState(state.seen, state.pendingGrok);
  bot.stop();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});