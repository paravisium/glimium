// Moteur de messagerie Glimium : conformité, compatibilité undr, compatibilité Catacombium.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { classify, FX, type Fx } from '../src/core/chat/protocol';
import { buildRumor, openChat, wrapForPeerAndSelf, type ChatPayload } from '../src/core/chat/engine';
import { isDisplayableRumor } from '../src/core/crypto/dm-filter';
// Vrai code de réception d'undr (copie de undr/src/crypto.js).
// @ts-expect-error module JS sans types
import { receive, rumorType, rumorFx, rumorReact, rumorTargets } from './fixtures/undr-crypto.js';

const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'));
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!, (b) => parseInt(b, 16));

describe('conformité Glimium (vecteurs de glimium-protocol)', () => {
  it('classe chaque rumeur comme la référence', () => {
    for (const c of fixture('classify.json').cases) assert.deepEqual(classify(c.rumor), c.expect, c.note);
  });
  it('ouvre les enveloppes valides et refuse chaque attaque', () => {
    for (const c of fixture('envelopes.json').cases) {
      const got = openChat(c.event, unhex(c.opener_secret_key));
      if (c.expect.error) assert.equal(got, null, c.note);
      else {
        assert.ok(got, c.note);
        assert.equal(got!.rumor.id, c.expect.rumor_id, c.note);
        assert.equal(got!.rumor.pubkey, c.expect.pubkey, c.note);
      }
    }
  });
});

const alice = generateSecretKey();
const bob = generateSecretKey();
const A = getPublicKey(alice);
const B = getPublicKey(bob);
const ID = 'ab'.repeat(32);

function roundTrip(payload: ChatPayload, glimium: boolean) {
  const rumor = buildRumor(alice, B, payload, glimium);
  const [toBob, toSelf] = wrapForPeerAndSelf(rumor, alice, B);
  return { rumor, toBob, toSelf, atBob: openChat(toBob, bob), atAlice: toSelf ? openChat(toSelf, alice) : null };
}

const PAYLOADS: [ChatPayload, string][] = [
  [{ type: 'text', text: 'Salut 👋', ttl: 60 }, 'text'],
  [{ type: 'effect', fx: 'wizz' }, 'effect'],
  [{ type: 'seen', ids: [ID] }, 'seen'],
  [{ type: 'typing' }, 'typing'],
  [{ type: 'react', id: ID, emoji: '🔥' }, 'reaction'],
  [{ type: 'delete', ids: [ID] }, 'delete'],
  [{ type: 'inline-file', fid: ID, meta: { mime: 'image/jpeg', name: 'a.jpg', bytes: 3, parts: 1 } }, 'inline-file'],
  [{ type: 'inline-part', fid: ID, i: 0, n: 1, data: 'QUJD' }, 'inline-part'],
];

for (const glimium of [true, false]) {
  describe(`aller-retour Glimium → Glimium (contact ${glimium ? 'Glimium' : 'inconnu, format compatible'})`, () => {
    for (const [payload, type] of PAYLOADS) {
      it(`${payload.type} arrive comme « ${type} »`, () => {
        const r = roundTrip(payload, glimium);
        assert.equal(r.atBob?.cls.type, type);
        assert.equal(r.atBob?.peer, A);
        assert.equal(r.atBob?.mine, false);
        assert.equal(r.atBob?.glimium, true, 'marque client=glimium reconnue');
        if (payload.type === 'typing') assert.equal(r.toSelf, undefined, 'pas de copie pour « écrit… »');
        else {
          assert.equal(r.atAlice?.peer, B, 'ma copie retrouve la bonne conversation');
          assert.equal(r.atAlice?.mine, true);
        }
      });
    }
  });
}

describe('compatibilité undr (son vrai code de réception)', () => {
  const legacy = (p: ChatPayload) => receive(roundTrip(p, false).toBob, bob);
  it('texte : message normal, avec son éphémère', () => {
    const r = legacy({ type: 'text', text: 'Salut', ttl: 60 });
    assert.equal(rumorType(r), 'msg');
    assert.equal(r.content, 'Salut');
  });
  it('chaque wizz est joué par undr', () => {
    for (const fx of FX) assert.equal(rumorFx(legacy({ type: 'effect', fx: fx as Fx })), fx);
  });
  it('vu, écrit…, réaction, suppression, fichier : compris par undr', () => {
    assert.equal(rumorType(legacy({ type: 'seen', ids: [ID] })), 'seen');
    assert.deepEqual(rumorTargets(legacy({ type: 'seen', ids: [ID] })), [ID]);
    assert.equal(rumorType(legacy({ type: 'typing' })), 'type');
    const react = legacy({ type: 'react', id: ID, emoji: '🔥' });
    assert.equal(rumorType(react), 'react');
    assert.equal(rumorReact(react), '🔥');
    assert.equal(rumorType(legacy({ type: 'delete', ids: [ID] })), 'del');
    assert.equal(rumorType(legacy({ type: 'inline-file', fid: ID, meta: { mime: 'image/jpeg', name: 'a.jpg', bytes: 3, parts: 1 } })), 'file');
    assert.equal(rumorType(legacy({ type: 'inline-part', fid: ID, i: 0, n: 1, data: 'QUJD' })), 'part');
  });
  it('les contrôles au format Glimium v1 sont ignorés par undr (pas de bulle parasite)', () => {
    assert.throws(() => receive(roundTrip({ type: 'seen', ids: [ID] }, true).toBob, bob));
  });
});

describe('compatibilité Catacombium (filtre dm-filter)', () => {
  it('le texte s’affiche, aucun contrôle ne devient une bulle', () => {
    for (const glimium of [true, false]) {
      for (const [payload] of PAYLOADS) {
        const r = buildRumor(alice, B, payload, glimium);
        assert.equal(isDisplayableRumor(r), payload.type === 'text', `${payload.type} (${glimium ? 'v1' : 'compat'})`);
      }
    }
  });
});

describe('notifications sans déchiffrer (expiration des signaux)', () => {
  const exp = (ev: { tags: string[][] }) => ev.tags.find((t) => t[0] === 'expiration')?.[1];
  for (const glimium of [true, false]) {
    it(`les vrais messages n'expirent pas, les signaux si (${glimium ? 'v1' : 'compat'})`, () => {
      for (const [payload] of PAYLOADS) {
        const { toBob } = roundTrip(payload, glimium);
        const loud = payload.type === 'text' || payload.type === 'effect' || payload.type === 'inline-file';
        assert.equal(exp(toBob) === undefined, loud, payload.type);
      }
    });
  }
});
