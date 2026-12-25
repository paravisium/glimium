// Appels : signaux chiffrés, durées de vie lisibles par le service Android, NIP-98 ↔ Worker TURN.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { buildRumor, openChat, wrapForPeerAndSelf, CALL_OFFER_LIFE, CALL_END_LIFE, type ChatPayload } from '../src/core/chat/engine';
import { cleanIce, nip98 } from '../src/core/call/ice';
import { parseRelayOffer, publicHost } from '../src/core/call/peer-relays';
// @ts-expect-error module JS sans types
import { verifyNip98 } from '../tools/turn-worker/src/index.js';

const a = generateSecretKey();
const b = generateSecretKey();
const pa = getPublicKey(a);
const pb = getPublicKey(b);
const callId = 'c4'.repeat(32);

function send(payload: ChatPayload) {
  const rumor = buildRumor(a, pb, payload, true);
  return wrapForPeerAndSelf(rumor, a, pb);
}
const life = (w: { created_at: number; tags: string[][] }) => Number(w.tags.find((t) => t[0] === 'expiration')?.[1]) - w.created_at;

describe('signalisation d’appel', () => {
  it('offre : 75 s, pas de copie pour soi, lisible par le destinataire', () => {
    const wraps = send({ type: 'call-offer', callId, sdp: 'v=0\r\nfake', media: 'video' });
    assert.equal(wraps.length, 1);
    assert.equal(life(wraps[0]), CALL_OFFER_LIFE);
    const ev = openChat(wraps[0], b)!;
    assert.equal(ev.cls.type, 'call-offer');
    assert.equal(ev.peer, pa);
    assert.equal(ev.rumor.tags.find((t) => t[0] === 'call-id')?.[1], callId);
    assert.equal(ev.rumor.tags.find((t) => t[0] === 'media')?.[1], 'video');
    assert.equal(JSON.parse(ev.rumor.content).sdp, 'v=0\r\nfake');
  });

  it('fin : 110 s (arrête la sonnerie Android), copiée pour mes autres appareils', () => {
    const wraps = send({ type: 'call-end', callId, reason: 'reject' });
    assert.equal(wraps.length, 2);
    for (const w of wraps) assert.equal(life(w), CALL_END_LIFE);
    const mine = openChat(wraps[1], a)!;
    assert.equal(mine.mine, true);
    assert.equal(mine.rumor.content, 'reject');
  });

  it('réponse et ICE : 120 s, jamais confondues avec une offre', () => {
    const ans = send({ type: 'call-answer', callId, sdp: 'v=0' });
    assert.equal(ans.length, 2);
    assert.equal(life(ans[0]), 120);
    const ice = send({ type: 'call-ice', callId, candidates: [{ candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0' }] });
    assert.equal(ice.length, 1);
    assert.equal(life(ice[0]), 120);
    const ev = openChat(ice[0], b)!;
    assert.equal(ev.cls.type, 'call-ice');
    assert.equal(JSON.parse(ev.rumor.content)[0].sdpMid, '0');
  });

  it('les durées sont toutes distinctes (le service sans clé en dépend)', () => {
    const typing = send({ type: 'typing' });
    const lifes = new Set([CALL_OFFER_LIFE, CALL_END_LIFE, life(typing[0])]);
    assert.equal(lifes.size, 3);
  });
});

describe('serveurs ICE', () => {
  it('retire le port 53 et les adresses non ICE', () => {
    const out = cleanIce([{ urls: ['turn:t.example:53?transport=udp', 'turn:t.example:3478', 'https://x'] }, { urls: 'stun:s.example:53' }]);
    assert.deepEqual(out, [{ urls: ['turn:t.example:3478'] }]);
  });

  it('l’en-tête NIP-98 de l’appli est accepté par le Worker TURN', () => {
    const url = 'https://glimium-turn.exemple.workers.dev';
    const h = nip98(url, 'POST', a);
    assert.equal(verifyNip98(h, url + '/', 'POST').pubkey, pa);
    assert.ok(verifyNip98(h, url + '/', 'GET').error);
    assert.ok(verifyNip98(h, 'https://autre.workers.dev/', 'POST').error);
  });
});

describe('relais prêtés par les contacts', () => {
  const until = Math.floor(Date.now() / 1000) + 86400;
  it('offre de relais : 7 jours, sans copie par contact, contenu intact', () => {
    const wraps = send({ type: 'relay-offer', urls: ['turn:203.0.113.5:3478?transport=udp'], username: 'u', credential: 'c', until });
    assert.equal(wraps.length, 1);
    assert.equal(life(wraps[0]), 7 * 86400);
    const ev = openChat(wraps[0], b)!;
    assert.equal(ev.cls.type, 'relay-offer');
    assert.equal(JSON.parse(ev.rumor.content).credential, 'c');
  });

  it('refuse les adresses locales, les offres périmées et les champs bizarres', () => {
    const ok = parseRelayOffer(JSON.stringify({ urls: ['turn:203.0.113.5:3478?transport=udp', 'turn:192.168.99.9:3478', 'turn:[fd00::1]:3478', 'http://x'], username: 'u', credential: 'c', until }));
    assert.deepEqual(ok?.urls, ['turn:203.0.113.5:3478?transport=udp']);
    assert.equal(parseRelayOffer(JSON.stringify({ urls: ['turn:10.0.0.1:3478'], username: 'u', credential: 'c', until })), null);
    assert.equal(parseRelayOffer(JSON.stringify({ urls: ['turn:203.0.113.5:3478'], username: 'u', credential: 'c', until: 5 })), null);
    assert.equal(parseRelayOffer('pas du json'), null);
    for (const h of ['127.0.0.1', '100.64.1.1', '169.254.0.1', 'localhost', 'box.lan', '::1', 'fe80::1']) assert.equal(publicHost(h), false, h);
    for (const h of ['8.8.8.8', 'turn.exemple.org', '2a01:e0a::5']) assert.equal(publicHost(h), true, h);
  });
});
