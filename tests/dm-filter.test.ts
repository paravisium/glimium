import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDisplayableRumor } from '../src/core/crypto/dm-filter';

const P = ['p', 'ab'.repeat(32)];
const r = (kind: number, content: string, tags: string[][] = []) => ({ kind, content, tags: [P, ...tags] });

test('un message texte normal (Catacombium, Glimium, autre client NIP-17) s’affiche', () => {
  assert.equal(isDisplayableRumor(r(14, 'Salut')), true);
});

test('un message texte undr (berid=msg) s’affiche', () => {
  assert.equal(isDisplayableRumor(r(14, 'Salut', [['berid', 'msg']])), true);
});

test('les contrôles undr ne deviennent jamais des bulles', () => {
  for (const mark of ['seen', 'type', 'del', 'react', 'fx', 'face', 'file', 'part', 'offer', 'answer', 'ice', 'hang', 'call', 'talk']) {
    assert.equal(isDisplayableRumor(r(14, mark === 'part' ? 'QUJD'.repeat(4000) : '', [['berid', mark]])), false, mark);
  }
});

test('les contrôles Glimium (kinds 214xx), réactions et fichiers kind 15 ne sont pas des bulles texte', () => {
  for (const kind of [5, 7, 15, 21410, 21411, 21416, 21420]) {
    assert.equal(isDisplayableRumor(r(kind, 'x')), false, String(kind));
  }
});

test('un kind 14 vide est ignoré', () => {
  assert.equal(isDisplayableRumor(r(14, '   ')), false);
});

import { isTrustedRumor } from '../src/core/crypto/dm-filter';
import { generateSecretKey, getPublicKey, getEventHash } from 'nostr-tools/pure';

const me = getPublicKey(generateSecretKey());
const them = getPublicKey(generateSecretKey());
const other = getPublicKey(generateSecretKey());
const rumor = (pubkey: string, to: string, content = 'Salut') => {
  const r = { kind: 14, pubkey, created_at: 1790000000, tags: [['p', to]], content, id: '' };
  r.id = getEventHash(r);
  return r;
};

test('rumeur reçue d’un contact : acceptée', () => {
  assert.equal(isTrustedRumor(rumor(them, me), me), true);
});

test('ma propre copie : acceptée', () => {
  assert.equal(isTrustedRumor(rumor(me, them), me), true);
});

test('rumeur qui ne m’est pas adressée : refusée', () => {
  assert.equal(isTrustedRumor(rumor(them, other), me), false);
});

test('id trafiqué : refusé', () => {
  const r = rumor(them, me);
  assert.equal(isTrustedRumor({ ...r, content: 'autre chose' }, me), false);
});
