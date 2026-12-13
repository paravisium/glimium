import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeMailboxes,
  createIdentity,
  decodeDmPayload,
  decodeGlimId,
  decryptIncoming,
  deriveIdentity,
  deriveMailboxId,
  encodeDmPayload,
  encodeGlimId,
  generateSeed,
  initSessionSender,
  openBlob,
  ratchetDecrypt,
  ratchetEncrypt,
  safetyNumber,
  sealBlob,
  signObject,
  verifyKeyBundle,
  verifyObject,
} from '../src/core/gp/index';

test('GPv1 identity: deterministic derivation, glim1 Bech32m, hybrid KeyBundle', () => {
  const seed = generateSeed();
  const a = deriveIdentity(seed, 1700000000);
  const b = deriveIdentity(seed, 1700000000);

  assert.equal(a.id, b.id);
  assert.equal(a.glimId, b.glimId);
  assert.ok(a.glimId.startsWith('glim1'));
  assert.equal(decodeGlimId(a.glimId), a.id);
  assert.equal(encodeGlimId(a.id), a.glimId);
  assert.equal(decodeGlimId('invalid123'), null);
  assert.equal(verifyKeyBundle(a.bundle), true);

  // Tamper ML-DSA-65 signature → must fail
  const tamperedPq = { ...a.bundle, sig: { ...a.bundle.sig, pq: 'AAAA' + a.bundle.sig.pq.slice(4) } };
  assert.equal(verifyKeyBundle(tamperedPq), false);

  // Tamper Ed25519 signature → must fail
  const tamperedEd = { ...a.bundle, sig: { ...a.bundle.sig, ed: 'AAAA' + a.bundle.sig.ed.slice(4) } };
  assert.equal(verifyKeyBundle(tamperedEd), false);

  // Tamper KEM key → must fail
  const tamperedKem = { ...a.bundle, kemPk: 'AAAA' + a.bundle.kemPk.slice(4) };
  assert.equal(verifyKeyBundle(tamperedKem), false);
});

test('GPv1 signed objects: hybrid Ed25519 + ML-DSA-65 sign/verify & tamper detection', () => {
  const alice = createIdentity();
  const obj = signObject(alice, 'post', { text: 'Bonjour Glimium post-quantique !', tags: ['glimium'] });

  assert.equal(verifyObject(obj), true);
  assert.equal(verifyObject({ ...obj, body: { text: 'Modifié !' } }), false);
  assert.equal(verifyObject({ ...obj, author: '0'.repeat(64) }), false);
});

test('GPv1 PQ-X3DH + Double Ratchet: offline init, out-of-order, 12 PQ ratchet turns, padding & AAD', () => {
  const alice = createIdentity();
  const bob = createIdentity();

  assert.equal(safetyNumber(alice.id, bob.id), safetyNumber(bob.id, alice.id));

  // Alice starts offline using Bob's KeyBundle and sends 3 messages before Bob responds
  let aliceSess = initSessionSender(alice, bob.bundle);
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const s0 = ratchetEncrypt(aliceSess, enc.encode('Message 0'));
  aliceSess = s0.session;
  const s1 = ratchetEncrypt(aliceSess, enc.encode('Message 1'));
  aliceSess = s1.session;
  const s2 = ratchetEncrypt(aliceSess, enc.encode('Message 2'));
  aliceSess = s2.session;

  // Padding check: short messages of different lengths must produce equal ciphertext length
  const pShort = ratchetEncrypt(aliceSess, enc.encode('a'));
  const pMedium = ratchetEncrypt(aliceSess, enc.encode('a'.repeat(120)));
  assert.equal(pShort.packet.ct.length, pMedium.packet.ct.length);

  // Bob receives out-of-order: 2, then 0, then 1!
  let r2 = decryptIncoming(bob, null, decodeDmPayload(encodeDmPayload(s2.packet)));
  assert.equal(dec.decode(r2.plaintext), 'Message 2');
  let bobSess = r2.session;

  let r0 = ratchetDecrypt(bobSess, s0.packet);
  assert.equal(dec.decode(r0.plaintext), 'Message 0');
  bobSess = r0.session;

  let r1 = ratchetDecrypt(bobSess, s1.packet);
  assert.equal(dec.decode(r1.plaintext), 'Message 1');
  bobSess = r1.session;

  // 12 back-and-forth turns (every turn does X25519 DH + ML-KEM-768 re-encapsulation!)
  for (let turn = 0; turn < 12; turn++) {
    const bOut = ratchetEncrypt(bobSess, enc.encode(`Bob tour ${turn}`));
    bobSess = bOut.session;
    assert.ok(bOut.packet.header.kemCt, `Turn ${turn}: Bob should include ML-KEM-768 re-encapsulation`);

    const aIn = ratchetDecrypt(aliceSess, bOut.packet);
    aliceSess = aIn.session;
    assert.equal(dec.decode(aIn.plaintext), `Bob tour ${turn}`);

    const aOut = ratchetEncrypt(aliceSess, enc.encode(`Alice tour ${turn}`));
    aliceSess = aOut.session;
    assert.ok(aOut.packet.header.kemCt, `Turn ${turn}: Alice should include ML-KEM-768 re-encapsulation`);

    const bIn = ratchetDecrypt(bobSess, aOut.packet);
    bobSess = bIn.session;
    assert.equal(dec.decode(bIn.plaintext), `Alice tour ${turn}`);
  }

  // Tamper AAD (header.n) → must throw
  const bNext = ratchetEncrypt(bobSess, enc.encode('secret'));
  const badPacket = { ...bNext.packet, header: { ...bNext.packet.header, n: 99 } };
  assert.throws(() => ratchetDecrypt(aliceSess, badPacket));
});

test('GPv1 blinded mailboxes & XChaCha20-Poly1305 media blobs', () => {
  const alice = createIdentity();
  const mb1 = deriveMailboxId(alice.id, 20000);
  const mb2 = deriveMailboxId(alice.id, 20001);
  assert.notEqual(mb1, mb2);
  assert.equal(mb1.length, 32);
  assert.ok(activeMailboxes(alice.id).length >= 2);

  const raw = new Uint8Array([1, 2, 3, 4, 5, 42, 99]);
  const sealed = sealBlob(raw);
  const opened = openBlob(sealed.ciphertext, sealed.keyB64, sealed.nonceB64);
  assert.deepEqual(opened, raw);
});
