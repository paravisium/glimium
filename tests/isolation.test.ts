import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hasPublicSwarmTag,
  isRoomTag,
  isNetworkNote,
  isSwarmNote,
  PUBLIC_STARTER_PUBKEYS,
  sanitizeFollows,
  swarmNoteTags,
} from '../src/core/swarm.ts';
import { QrAssembler, encodeQrFrame, encodeXorFrame, fountainOrder, splitFrames } from '../src/lib/qr-frames.ts';
import { passesImmunity, setSelf } from '../src/core/intelligence/wot-engine.ts';
import { deletionIds, isDeleted } from '../src/engine/ingest.ts';
import { originalIdOfRepost, parseRepostedEvent, serializeRepostedEvent } from '../src/lib/nostr-repost.ts';

describe('réseau Glimium', () => {
  it('exige le tag client, pas seulement le hashtag public', () => {
    assert.equal(isSwarmNote([['t', 'glimium-v2']]), false);
    assert.equal(isSwarmNote([['t', 'glimium']]), false);
    assert.equal(isSwarmNote([['t', 'catacombium']]), false);
    assert.equal(isSwarmNote([['t', 'agarta.app']]), false);
    assert.equal(hasPublicSwarmTag([['t', 'glimium-v2']]), true);
    assert.equal(hasPublicSwarmTag([['t', 'glimium']]), false);
    assert.equal(hasPublicSwarmTag([['t', 'catacombium']]), false);
    assert.equal(isSwarmNote(swarmNoteTags()), true);
  });

  it('signe chaque note avec #glimium-v2 et glimium-v2', () => {
    const tags = swarmNoteTags();
    assert.deepEqual(tags[0], ['t', 'glimium-v2']);
    assert.ok(tags.some((t) => t[0] === 'net' && t[1] === 'glimium-v2'));
    assert.ok(tags.some((t) => t[0] === 'client' && t[1] === 'GLIMIUM'));
  });

  it('coupe les anciens fils (#glimium v1, Catacombium, AGARTA) pour un fil neuf', () => {
    assert.equal(isSwarmNote([['t', 'glimium'], ['client', 'GLIMIUM']]), false);
    assert.equal(isSwarmNote([['net', 'glimium-v1'], ['client', 'GLIMIUM']]), false);
    assert.equal(isSwarmNote([['t', 'catacombium'], ['client', 'CATACOMBIUM']]), false);
    assert.equal(isSwarmNote([['net', 'catacombnet-v1'], ['client', 'CATACOMBIUM']]), false);
    assert.equal(
      isSwarmNote([
        ['t', 'agarta.app'],
        ['client', 'AGARTA'],
      ]),
      false,
    );
    assert.equal(isRoomTag('agora-veille'), true);
    assert.equal(isRoomTag('catacomb-actu'), true);
    assert.equal(isRoomTag('bitcoin'), false);
  });

  it('n’accepte pas Gigi et les comptes publics des anciens packs', () => {
    const gigi = [...PUBLIC_STARTER_PUBKEYS][2];
    assert.equal(isNetworkNote({ pubkey: gigi, tags: [['t', 'catacombium']] }, 'me'), false);
    assert.deepEqual(sanitizeFollows(['me', gigi, 'me']), ['me']);
  });

  it('garde nos propres notes neuves même sans tag, mais rejette nos anciens posts #glimium v1', () => {
    assert.equal(isNetworkNote({ pubkey: 'me', tags: [] }, 'me'), true);
    assert.equal(isNetworkNote({ pubkey: 'me', tags: swarmNoteTags() }, 'me'), true);
    assert.equal(isNetworkNote({ pubkey: 'me', tags: [['t', 'glimium'], ['net', 'glimium-v1'], ['client', 'GLIMIUM']] }, 'me'), false);
    assert.equal(isNetworkNote({ pubkey: 'me', tags: [['t', 'catacombium'], ['client', 'CATACOMBIUM']] }, 'me'), false);
  });
});

describe('QR animé', () => {
  it('réassemble les fragments dans l’ordre', () => {
    const payload = JSON.stringify({ v: 1, app: 'CATACOMBIUM', hello: 'world'.repeat(40) });
    const parts = splitFrames(payload, 80);
    const asm = new QrAssembler();
    let out: string | null = null;
    for (let i = 0; i < parts.length; i++) {
      out = asm.push(encodeQrFrame(i + 1, parts.length, parts[i]));
    }
    assert.equal(out, payload);
  });

  it('accepte un JSON unique', () => {
    const asm = new QrAssembler();
    assert.equal(asm.push('{"v":1}'), '{"v":1}');
  });

  it('réassemble malgré un fragment manquant grâce à la fontaine', () => {
    assert.deepEqual(fountainOrder(4), [1, 2, 3, 4, 1, 3, 2, 4]);
    const payload = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
    const parts = splitFrames(payload, 8);
    const asm = new QrAssembler();
    let out: string | null = null;
    let skipped = false;
    for (const idx of fountainOrder(parts.length)) {
      if (idx === 2 && !skipped) {
        skipped = true;
        continue;
      }
      const got = asm.push(encodeQrFrame(idx, parts.length, parts[idx - 1]));
      if (got) {
        out = got;
        break;
      }
    }
    assert.equal(out, payload);
  });

  it('reconstitue un fragment via XOR', () => {
    const payload = 'ABCDEFGHIJKLMNOP';
    const parts = splitFrames(payload, 8);
    const asm = new QrAssembler();
    asm.push(encodeQrFrame(1, parts.length, parts[0]));
    const out = asm.push(encodeXorFrame(1, 2, parts.length, parts[0], parts[1]));
    assert.equal(out, payload);
  });
  it('XOR ne plante pas sur un texte accentué ou typographique', () => {
    const payload = 'Quelqu’un écrit — été';
    const parts = splitFrames(payload, 11);
    const asm = new QrAssembler();
    asm.push(encodeQrFrame(2, parts.length, parts[1]));
    const out = asm.push(encodeXorFrame(1, 2, parts.length, parts[0], parts[1]));
    assert.equal(out, payload);
  });
});

describe('partages', () => {
  it('réemballe la publication d’origine dans le kind 6', () => {
    const orig = {
      id: 'ab'.repeat(32),
      pubkey: 'cd'.repeat(32),
      created_at: 1,
      kind: 1,
      tags: [['t', 'catacombium']],
      content: 'une photo',
      sig: 'ef'.repeat(32),
    };
    const raw = serializeRepostedEvent(orig);
    const back = parseRepostedEvent(raw);
    assert.equal(back?.id, orig.id);
    assert.equal(back?.content, 'une photo');
    assert.equal(originalIdOfRepost([['e', orig.id], ['p', orig.pubkey]]), orig.id);
    assert.equal(parseRepostedEvent('Publication partagée'), null);
  });
});

describe('suppressions', () => {
  it('lit les identifiants visés par un kind 5', () => {
    assert.deepEqual(deletionIds([['e', 'aa'], ['k', '1'], ['e', 'aa'], ['p', 'bb']]), ['aa']);
    assert.equal(isDeleted('inconnu'), false);
  });
});

describe('commentaires sans PoW', () => {
  it('garde une réponse adressée à soi même sans 16 bits', () => {
    setSelf('a'.repeat(64));
    const noPow = 'f'.repeat(64);
    assert.equal(passesImmunity('b'.repeat(64), noPow), false);
    assert.equal(passesImmunity('b'.repeat(64), noPow, [], 16, true), true);
  });
});
