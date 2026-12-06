// Test de bout en bout : un bot et un « utilisateur » parlent à travers un vrai relais.
//   (cd ../relay-worker && npx wrangler dev --port 8787) puis : RELAY=ws://127.0.0.1:8787 node --test test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { nsecEncode } from 'nostr-tools/nip19';
import * as nip17 from 'nostr-tools/nip17';
import * as nip59 from 'nostr-tools/nip59';
import { Bot } from './glimium-bot.mjs';

const RELAY = process.env.RELAY || 'ws://127.0.0.1:8787';
const quiet = () => {};
const wait = (cond, ms = 8000) =>
  new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = () => (cond() ? res() : Date.now() - t0 > ms ? rej(new Error('délai dépassé')) : setTimeout(tick, 50));
    tick();
  });

test('bot ↔ utilisateur Glimium : commandes, réponse, wizz, écrit…, vu, pas de doublon', async () => {
  const bot = new Bot({ key: nsecEncode(generateSecretKey()), relays: [RELAY], name: 'Écho', statePath: '/tmp/bot-state-a.json', typingMs: 100, log: quiet });
  bot.on('text', (m) => m.reply(`🔁 ${m.text}`));
  bot.on('effect', (m) => m.wizz(m.fx));
  bot.command('ping', (m) => m.reply('pong'), 'répond pong');
  await bot.start();

  // L'utilisateur est simulé par un second Bot (même moteur que l'appli Glimium).
  const got = [];
  const user = new Bot({ key: nsecEncode(generateSecretKey()), relays: [RELAY], name: 'Alice', statePath: '/tmp/bot-state-b.json', typingMs: 0, seen: false, log: quiet });
  user.on('message', (m) => got.push(m));
  await user.start();

  await user.send(bot.npub, 'bonjour');
  await wait(() => got.some((m) => m.text === '🔁 bonjour'));
  await user.send(bot.npub, '/ping');
  await wait(() => got.some((m) => m.text === 'pong'));
  await user.send(bot.npub, '/aide');
  await wait(() => got.some((m) => m.text.includes('/ping — répond pong')));
  await user.effect(bot.npub, 'wizz');
  await wait(() => got.some((m) => m.type === 'effect' && m.fx === 'wizz'));
  assert.ok(got.every((m) => m.from === bot.pubkey));
  assert.equal(got.filter((m) => m.text === '🔁 bonjour').length, 1, 'une seule réponse');
  bot.stop();
  user.stop();
});

test('compatible avec les autres clients NIP-17 (dates antidatées) et liste blanche', async () => {
  const botSk = generateSecretKey();
  const bot = new Bot({ key: nsecEncode(botSk), relays: [RELAY], statePath: '/tmp/bot-state-c.json', typingMs: 0, seen: false, log: quiet });
  const replies = [];
  bot.on('text', (m) => {
    replies.push(m.text);
    return m.reply(`reçu : ${m.text}`);
  });
  await bot.start();
  const alice = generateSecretKey();
  const ws = new WebSocket(RELAY);
  const inbox = [];
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m[0] === 'EVENT') inbox.push(m[2]);
  };
  ws.send(JSON.stringify(['REQ', 'a', { kinds: [1059], '#p': [getPublicKey(alice)] }]));
  // Client NIP-17 « standard » (nostr-tools) : enveloppe antidatée au hasard.
  const wrap = nip17.wrapEvent(alice, { publicKey: bot.pubkey }, 'salut depuis un autre client');
  ws.send(JSON.stringify(['EVENT', wrap]));
  await wait(() => inbox.some((w) => {
    try { return nip59.unwrapEvent(w, alice).content === 'reçu : salut depuis un autre client'; } catch { return false; }
  }));
  bot.stop();

  // Liste blanche : un inconnu n'obtient rien.
  const strict = new Bot({ key: nsecEncode(botSk), relays: [RELAY], statePath: '/tmp/bot-state-d.json', allow: ['ab'.repeat(32)], typingMs: 0, seen: false, log: quiet });
  let answered = false;
  strict.on('text', () => { answered = true; });
  await strict.start();
  ws.send(JSON.stringify(['EVENT', nip17.wrapEvent(generateSecretKey(), { publicKey: bot.pubkey }, 'intrus')]));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(answered, false);
  strict.stop();
  ws.close();
});
