import assert from 'node:assert/strict';
import { test } from 'node:test';
import sodium from 'libsodium-wrappers';
import { unlockSession, type UnlockRequest, type SealedReply } from '../src/lib/klenium-session';

const salt = '12'.repeat(32);
const id = '34'.repeat(8);
const derive = (input: ArrayBuffer) => crypto.subtle.importKey('raw', input, 'AES-GCM', false, ['encrypt', 'decrypt']);

async function reply({ salt, pk }: UnlockRequest) {
  await sodium.ready;
  const plain = sodium.from_hex('56'.repeat(32) + salt + id);
  const bytes = sodium.crypto_box_seal(plain, sodium.from_hex(pk));
  return { id, box: sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL) };
}

test('Klenium v2 conserve la clé du coffre tout en renouvelant la session', async () => {
  const recipients = new Set<string>();
  let recorded!: SealedReply;
  const exchange = async (request: UnlockRequest) => {
    recipients.add(request.pk);
    recorded = await reply(request);
    return recorded;
  };
  const a = await unlockSession(salt, exchange, derive);
  const b = await unlockSession(salt, exchange, derive);
  assert.equal(recipients.size, 2);
  const params = { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) };
  const msg = new Uint8Array([1, 2, 3]);
  const data = await crypto.subtle.encrypt(params, a.key, msg);
  assert.deepEqual(new Uint8Array(await crypto.subtle.decrypt(params, b.key, data)), msg);
  await assert.rejects(unlockSession(salt, async () => recorded, derive));
});

test('Klenium v2 refuse un ancien format, une autre clé ou un autre sel', async () => {
  await assert.rejects(unlockSession(salt, async () => ({ id, box: '' }), derive));
  await assert.rejects(unlockSession(salt, async req => ({ ...await reply(req), id: 'ab'.repeat(8) }), derive));
  await assert.rejects(unlockSession(salt, req => reply({ ...req, salt: 'ab'.repeat(32) }), derive));
});
