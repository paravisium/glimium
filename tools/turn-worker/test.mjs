// Tests du Worker sans Cloudflare : NIP-98 et appel à l'API TURN simulés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import worker, { verifyNip98, _resetRateLimitsForTests } from './src/index.js';

const URL_ = 'https://glimium-turn.exemple.workers.dev/';
const sk = schnorr.utils.randomPrivateKey();
const pk = bytesToHex(schnorr.getPublicKey(sk));

function header({ u = URL_, method = 'POST', at = Math.floor(Date.now() / 1000), key = sk, tamper = false } = {}) {
  const ev = { pubkey: bytesToHex(schnorr.getPublicKey(key)), created_at: at, kind: 27235, tags: [['u', u], ['method', method]], content: '' };
  ev.id = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
  ev.sig = bytesToHex(schnorr.sign(ev.id, key));
  if (tamper) ev.tags[0][1] = 'https://autre.exemple/';
  return 'Nostr ' + Buffer.from(JSON.stringify(ev)).toString('base64');
}

const env = { TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok', ALLOWED_PUBKEYS: pk };
globalThis.fetch = async (url, init) => {
  assert.match(String(url), /rtc\.live\.cloudflare\.com\/v1\/turn\/keys\/kid\/credentials\/generate-ice-servers/);
  assert.equal(init.headers.Authorization, 'Bearer tok');
  return new Response(JSON.stringify({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] }, { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' }] }));
};
const post = (h, e = env) => worker.fetch(new Request(URL_, { method: 'POST', headers: h ? { Authorization: h } : {} }), e);

test('signature valide → identifiants, port 53 retiré', async () => {
  const r = await post(header());
  assert.equal(r.status, 200);
  const j = await r.json();
  const urls = j.iceServers.flatMap((s) => s.urls);
  assert.ok(urls.includes('turns:turn.cloudflare.com:443?transport=tcp'));
  assert.ok(!urls.some((u) => u.includes(':53')));
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
});

test('refus : sans signature, signature trafiquée, périmée, mauvaise adresse, mauvaise méthode', async () => {
  assert.equal((await post(null)).status, 401);
  assert.equal((await post(header({ tamper: true }))).status, 401);
  assert.equal((await post(header({ at: Math.floor(Date.now() / 1000) - 600 }))).status, 401);
  assert.equal((await post(header({ u: 'https://ailleurs.exemple/' }))).status, 401);
  assert.equal((await post(header({ method: 'GET' }))).status, 401);
});

test('liste blanche vide = refus ; hors liste = 403 ; quota horaire et plafond journalier', async () => {
  _resetRateLimitsForTests();
  assert.equal((await post(header(), { TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok', ALLOWED_PUBKEYS: '' })).status, 403);
  assert.equal((await post(header(), { ...env, ALLOWED_PUBKEYS: 'ab'.repeat(32) })).status, 403);
  assert.equal((await post(header(), { ...env, ALLOWED_PUBKEYS: `${'ab'.repeat(32)}, ${pk}` })).status, 200);

  _resetRateLimitsForTests();
  const other = schnorr.utils.randomPrivateKey();
  const otherPk = bytesToHex(schnorr.getPublicKey(other));
  let last = 0;
  for (let i = 0; i < 4; i++) {
    last = (await post(header({ key: other }), { ...env, ALLOWED_PUBKEYS: otherPk, MAX_PER_HOUR: '3' })).status;
  }
  assert.equal(last, 429);

  _resetRateLimitsForTests();
  const tiny = { ...env, TURN_DAILY_CAP: '1', MAX_PER_HOUR: '100' };
  assert.equal((await post(header(), tiny)).status, 200);
  assert.equal((await post(header(), tiny)).status, 429);
});

test('GET : état, et secrets manquants → 503', async () => {
  const g = await worker.fetch(new Request(URL_), {});
  assert.equal((await g.json()).ready, false);
  assert.equal((await post(header(), {})).status, 503);
  assert.equal(verifyNip98(header(), URL_.slice(0, -1), 'POST').pubkey, pk);
});
