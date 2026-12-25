export type SealedReply = { id: string; box: string };
export type UnlockRequest = { salt: string; pk: string };

// The vault needs the same PRF output on every unlock. A one-use recipient
// key protects it in transit without changing the enrolled secret or salt.
export async function unlockSession(
  salt: string,
  exchange: (request: UnlockRequest) => Promise<SealedReply>,
  derive: (input: ArrayBuffer) => Promise<CryptoKey>,
) {
  if (!/^[a-f0-9]{64}$/i.test(salt)) throw new Error('Sel Klenium invalide');
  const sodium = (await import('libsodium-wrappers')).default;
  await sodium.ready;
  const recipient = sodium.crypto_box_keypair();
  const deadline = Date.now() + 45_000;
  let plain: Uint8Array | undefined;
  try {
    const { id, box } = await exchange({ salt, pk: sodium.to_hex(recipient.publicKey) });
    if (Date.now() > deadline) throw new Error('Session Klenium expirée');
    if (!/^[a-f0-9]{16}$/.test(id) || typeof box !== 'string' || !/^[A-Za-z0-9+/]{160}$/.test(box))
      throw new Error('Réponse Klenium v2 attendue');
    const sealed = sodium.from_base64(box, sodium.base64_variants.ORIGINAL);
    plain = sodium.crypto_box_seal_open(sealed, recipient.publicKey, recipient.privateKey);
    if (plain.length !== 72 || sodium.to_hex(plain.subarray(32, 64)) !== salt.toLowerCase()
      || sodium.to_hex(plain.subarray(64)) !== id) throw new Error('Session Klenium incohérente');
    const material = new Uint8Array(plain.subarray(0, 32));
    try {
      return { id, key: await derive(material.buffer) };
    } finally {
      sodium.memzero(material);
    }
  } finally {
    sodium.memzero(recipient.privateKey);
    if (plain) sodium.memzero(plain);
  }
}
