import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { decodeDrops, encodeDrop, splitForTxt } from '../src/core/network/drop-codec';
import { decodeAbiString, namehash } from '../src/core/network/ens';

const sk = bytesToHex(schnorr.utils.randomPrivateKey());
const pk = bytesToHex(schnorr.getPublicKey(sk));
const other = bytesToHex(schnorr.getPublicKey(schnorr.utils.randomPrivateKey()));

describe('boîtes aux lettres signées', () => {
  it('relit une boîte signée par une clé de confiance', async () => {
    const drop = await encodeDrop(sk, ['wss://a.example', 'wss://b.example:7447/x']);
    assert.ok(drop.startsWith('CATACOMB1.'));
    assert.ok(!drop.includes('wss://'), 'aucune adresse lisible en clair');
    const out = await decodeDrops(`bla bla\n${drop}\nbla`, [pk]);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].relays, ['wss://a.example', 'wss://b.example:7447/x']);
  });

  it('rejette une boîte signée par une autre clé', async () => {
    const drop = await encodeDrop(sk, ['wss://a.example']);
    assert.equal((await decodeDrops(drop, [other])).length, 0);
  });

  it('rejette une boîte modifiée', async () => {
    const drop = await encodeDrop(sk, ['wss://a.example']);
    const i = drop.length - 8;
    const tampered = drop.slice(0, i) + (drop[i] === 'A' ? 'B' : 'A') + drop.slice(i + 1);
    assert.equal((await decodeDrops(tampered, [pk])).length, 0);
  });

  it('se recolle après découpage DNS TXT', async () => {
    const drop = await encodeDrop(sk, Array.from({ length: 12 }, (_, i) => `wss://relay${i}.example`));
    const parts = splitForTxt(drop);
    assert.ok(parts.length > 1 && parts.every((p) => p.length <= 255));
    assert.equal((await decodeDrops(parts.join(''), [pk])).length, 1);
  });
});

describe('ENS', () => {
  it('calcule le namehash officiel', () => {
    assert.equal(bytesToHex(namehash('eth')), '93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae');
    assert.equal(
      bytesToHex(namehash('foo.eth')),
      'de9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f',
    );
  });

  it('décode une chaîne ABI', () => {
    const hex =
      '0x' +
      '0000000000000000000000000000000000000000000000000000000000000020' +
      '0000000000000000000000000000000000000000000000000000000000000005' +
      '68656c6c6f000000000000000000000000000000000000000000000000000000';
    assert.equal(decodeAbiString(hex), 'hello');
  });
});
