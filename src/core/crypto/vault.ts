import { HDKey } from '@scure/bip32';
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist as frenchWordlist } from '@scure/bip39/wordlists/french';
import { scryptAsync } from '@noble/hashes/scrypt';
import { getPublicKey } from 'nostr-tools/pure';
import { db, getMeta, setMeta } from '@/core/storage/dexie-db';
import { bytesToHex, hexToBytes, randomBytes } from '@/lib/bytes';
import { migratePlainDataToSealed, setDataKey } from '@/core/crypto/data-seal';
import {
  nativeBioAvailable,
  nativeBioEnroll,
  nativeBioPlatform,
  nativeBioUnlock,
} from '@/lib/native-bio';
import {
  nativeVaultHwAvailable,
  nativeVaultHwOpen,
  nativeVaultHwPlatform,
  nativeVaultHwSeal,
  nativeVaultHwWipe,
} from '@/lib/native-vault-hw';
import { challengeKleniumKey, probeKleniumKey } from '@/lib/klenium';

const AES = { name: 'AES-GCM', length: 256 } as const;
const PBKDF2_ITERS = 210_000;
/** Scrypt memory-hard pour les nouveaux PIN / réinitialisations (audit M1 : 32 Mio RAM). */
const SCRYPT_PARAMS = { N: 1 << 15, r: 8, p: 1, dkLen: 32 } as const;
const DURESS_MAGIC = new Uint8Array([0x47, 0x4c, 0x49, 0x4d, 0x44, 0x55, 0x52, 0x32]); // "GLIMDUR2"
/**
 * Longueur minimale d'un NOUVEAU code (audit du 2 novembre 2026, point 5) : 10 000 codes à 4 chiffres
 * se testent hors ligne en quelques minutes si les données de l'appli sont copiées ; 6 chiffres = 100× plus.
 * Les anciens codes à 4 chiffres ouvrent toujours l'appli, qui invite alors à les renforcer.
 */
export const PIN_MIN = 6;
const PIN_LOCK_BASE_MS = 30_000;
const PIN_LOCK_MAX_MS = 15 * 60_000;

export interface Identity {
  pubkey: string;
  mnemonic?: string;
}

let secretKeyRam: Uint8Array | null = null;
let pubkeyRam: string | null = null;
let wrapKeyRam: CryptoKey | null = null;
/** Clé de données unique (DEK 256 bits, audit M2) : identique entre PIN, PRF et biométrie. */
let dekRawRam: Uint8Array | null = null;
let dekKeyRam: CryptoKey | null = null;

function nip06PrivateKey(seed: Uint8Array, account = 0): Uint8Array {
  const hd = HDKey.fromMasterSeed(seed);
  const child = hd.derive(`m/44'/1237'/${account}'/0/0`);
  if (!child.privateKey) throw new Error('dérivation NIP-06 impossible');
  return child.privateKey;
}

async function getOrCreateMasterKey(): Promise<CryptoKey> {
  const existing = await db.keys.get('master');
  if (existing?.key) return existing.key;
  const key = await crypto.subtle.generateKey(AES, false, ['encrypt', 'decrypt']);
  await db.keys.put({ id: 'master', key });
  return key;
}

function toBuffer(u: Uint8Array): ArrayBuffer {
  return Uint8Array.from(u).buffer;
}

async function wrapBytes(key: CryptoKey, plain: Uint8Array): Promise<{ data: ArrayBuffer; iv: ArrayBuffer }> {
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toBuffer(iv) }, key, toBuffer(plain));
  return { data, iv: toBuffer(iv) };
}

async function unwrapBytes(key: CryptoKey, data: ArrayBuffer, iv: ArrayBuffer): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, key, data);
  return new Uint8Array(plain);
}

async function putWrapped(id: string, key: CryptoKey, plain: Uint8Array): Promise<void> {
  const wrapped = await wrapBytes(key, plain);
  await db.vault.put({ id, ...wrapped, created_at: Date.now() });
}

async function readWrapped(id: string, key: CryptoKey): Promise<Uint8Array> {
  const row = await db.vault.get(id);
  if (!row) throw new Error(`${id} absent`);
  return unwrapBytes(key, row.data, row.iv);
}

function domainSalt(domain: string, salt: Uint8Array): Uint8Array {
  const prefix = new TextEncoder().encode(domain);
  const out = new Uint8Array(prefix.length + salt.length);
  out.set(prefix, 0);
  out.set(salt, prefix.length);
  return out;
}

async function pinKdfVersion(): Promise<number> {
  return getMeta('pin.kdf', 1);
}

async function keyFromPin(pin: string, salt: Uint8Array, kdfVersion = 1): Promise<CryptoKey> {
  if (kdfVersion >= 2) {
    const raw = await scryptAsync(
      new TextEncoder().encode(pin),
      domainSalt('glimium-pin-kek-v2:', salt),
      SCRYPT_PARAMS,
    );
    try {
      return await crypto.subtle.importKey('raw', toBuffer(raw), AES, true, ['encrypt', 'decrypt']);
    } finally {
      raw.fill(0);
    }
  }
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toBuffer(salt), iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    material,
    AES,
    true,
    ['encrypt', 'decrypt'],
  );
}

async function keyForDuress(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const raw = await scryptAsync(
    new TextEncoder().encode(pin),
    domainSalt('glimium-duress-v2:', salt),
    SCRYPT_PARAMS,
  );
  try {
    return await crypto.subtle.importKey('raw', toBuffer(raw), AES, false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

async function pinDigest(pin: string, salt: Uint8Array): Promise<string> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: toBuffer(salt), iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    material,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

async function activateDek(raw: Uint8Array): Promise<void> {
  if (dekRawRam) dekRawRam.fill(0);
  dekRawRam = new Uint8Array(raw);
  dekKeyRam = await crypto.subtle.importKey('raw', toBuffer(dekRawRam), AES, false, ['encrypt', 'decrypt']);
  setDataKey(dekKeyRam);
}

/**
 * Charge ou migre la DEK unique (audit M2) :
 * - Si `slot` existe déjà, la déchiffre et l'active.
 * - Sinon (coffre pré-0.1.31), exporte la clé d'enveloppe existante comme DEK pour
 *   conserver 100 % des messages lisibles sans perte, puis l'enveloppe dans `slot`.
 */
async function ensureDekForUnlock(
  wrappingKey: CryptoKey,
  slot: 'dek-hw' | 'dek-pin' | 'dek-prf' | 'dek-master',
  isHwV2 = false,
): Promise<void> {
  try {
    const existing = isHwV2 ? await readHwPinWrapped(slot, wrappingKey) : await readWrapped(slot, wrappingKey);
    if (existing.length === 32) {
      await activateDek(existing);
      existing.fill(0);
      return;
    }
  } catch {
    /* migration depuis un coffre pré-DEK */
  }
  try {
    const exported = new Uint8Array(await crypto.subtle.exportKey('raw', wrappingKey));
    if (exported.length === 32) {
      if (isHwV2) await putHwPinWrapped(slot, wrappingKey, exported);
      else await putWrapped(slot, wrappingKey, exported);
      await activateDek(exported);
      exported.fill(0);
      return;
    }
  } catch {
    /* clé non exportable (ex. master ou PRF pré-0.1.31) : conserver temporairement wrappingKey */
  }
  setDataKey(wrappingKey);
}

async function keyFromPrf(raw: BufferSource): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return crypto.subtle.importKey('raw', digest, AES, false, ['encrypt', 'decrypt']);
}

function prfFirst(cred: PublicKeyCredential | null): ArrayBuffer | null {
  const ext = cred?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined;
  const first = ext?.prf?.results?.first;
  return first ?? null;
}

async function dropMasterCopies(): Promise<void> {
  await db.vault.bulkDelete(['nsec', 'mnemonic', 'nsec-backup', 'mnemonic-backup', 'dek-master']);
  // Audit M2 : supprimer db.keys.master une fois le coffre protégé par PIN.
  await db.keys.delete('master').catch(() => {});
}

async function migrateMasterTo(key: CryptoKey): Promise<void> {
  const master = await getOrCreateMasterKey();
  const pairs: Array<[string, string]> = [
    ['nsec', 'nsec-pin'],
    ['mnemonic', 'mnemonic-pin'],
    ['nsec-backup', 'nsec-backup-pin'],
    ['mnemonic-backup', 'mnemonic-backup-pin'],
  ];
  for (const [from, to] of pairs) {
    const src = await db.vault.get(from);
    const dst = await db.vault.get(to);
    if (src && !dst) {
      const plain = await unwrapBytes(master, src.data, src.iv);
      await putWrapped(to, key, plain);
    }
  }
  await dropMasterCopies();
}

export function getSecretKey(): Uint8Array {
  if (!secretKeyRam) throw new Error('coffre verrouillé');
  return secretKeyRam;
}

export function peekSecretKey(): Uint8Array | null {
  return secretKeyRam;
}

export function getLocalPubkey(): string {
  if (!pubkeyRam) throw new Error('identité absente');
  return pubkeyRam;
}

export function peekLocalPubkey(): string | null {
  return pubkeyRam;
}

export function lockVault(): void {
  // Effacement des octets secrets en RAM avant de relâcher les références (audit sécurité).
  if (secretKeyRam) secretKeyRam.fill(0);
  if (dekRawRam) dekRawRam.fill(0);
  secretKeyRam = null;
  pubkeyRam = null;
  wrapKeyRam = null;
  dekRawRam = null;
  dekKeyRam = null;
  setDataKey(null);
}

export async function hasVault(): Promise<boolean> {
  const rows = await db.vault.bulkGet(['nsec', 'nsec-pin', 'nsec-prf', 'nsec-hw']);
  return rows.some(Boolean);
}

export function vaultHwPlatform(): boolean {
  return nativeVaultHwPlatform();
}

const PIN_SOFTWARE_IDS = ['nsec-pin', 'mnemonic-pin', 'nsec-backup-pin', 'mnemonic-backup-pin'] as const;

async function vaultHwActive(): Promise<boolean> {
  return getMeta('vault.hw', false);
}

async function vaultHwVersion(): Promise<number> {
  return getMeta('vault.hw.v', 1);
}

async function putHwWrapped(id: string, plain: Uint8Array): Promise<void> {
  const sealed = await nativeVaultHwSeal(plain);
  await db.vault.put({ id, data: sealed.data, iv: sealed.iv, created_at: Date.now() });
}

async function readHwWrapped(id: string): Promise<Uint8Array> {
  const row = await db.vault.get(id);
  if (!row) throw new Error(`${id} absent`);
  return nativeVaultHwOpen(row.data, row.iv);
}

/**
 * Double scellement (audit sécurité — point 3) :
 * 1) chiffrement interne AES-GCM avec la clé dérivée du PIN (PBKDF2),
 * 2) enveloppe matérielle Android Keystore (DeviceVault).
 * Résultat : ni une extraction hors ligne (clé Keystore non exportable), ni un appel
 * direct au pont VaultHw sur appareil déverrouillé sans connaître le PIN ne peuvent lire la clé.
 */
async function putHwPinWrapped(id: string, pinKey: CryptoKey, plain: Uint8Array): Promise<void> {
  const inner = await wrapBytes(pinKey, plain);
  const iv = new Uint8Array(inner.iv);
  const cipher = new Uint8Array(inner.data);
  const packed = new Uint8Array(iv.length + cipher.length);
  packed.set(iv, 0);
  packed.set(cipher, iv.length);
  await putHwWrapped(id, packed);
}

async function readHwPinWrapped(id: string, pinKey: CryptoKey): Promise<Uint8Array> {
  const packed = await readHwWrapped(id);
  if (packed.length <= 12) throw new Error(`${id} corrompu`);
  const iv = packed.slice(0, 12);
  const cipher = packed.slice(12);
  return unwrapBytes(pinKey, toBuffer(cipher), toBuffer(iv));
}

async function checkDuressVault(pin: string): Promise<boolean> {
  const saltRow = await db.vault.get('duress-salt');
  const vaultRow = await db.vault.get('duress-vault');
  if (!saltRow || !vaultRow) return false;
  try {
    const key = await keyForDuress(pin, new Uint8Array(saltRow.data));
    const plain = await unwrapBytes(key, vaultRow.data, vaultRow.iv);
    let ok = plain.length >= DURESS_MAGIC.length;
    for (let i = 0; ok && i < DURESS_MAGIC.length; i++) {
      if (plain[i] !== DURESS_MAGIC[i]) ok = false;
    }
    plain.fill(0);
    if (ok) {
      await clearPinFails();
      return true;
    }
  } catch {
    /* pas le code de panique */
  }
  return false;
}

async function checkDuressDigest(pin: string, salt: Uint8Array): Promise<boolean> {
  if (await checkDuressVault(pin)) return true;
  const guards = await getMeta<string[]>('pin.guards', []);
  const legacy = await getMeta<string | null>('pin.duress-hash', null);
  if (guards.length || legacy) {
    const digest = await pinDigest(pin, salt);
    if ((guards.length && guards.includes(digest)) || (legacy && digest === legacy)) {
      await clearPinFails();
      return true;
    }
  }
  await rememberPinFail();
  return false;
}

async function checkPinDigest(pin: string, salt: Uint8Array): Promise<'ok' | 'duress'> {
  if (await checkDuressVault(pin)) return 'duress';
  const expected = await getMeta<string | null>('pin.verify', null);
  const guards = await getMeta<string[]>('pin.guards', []);
  const legacy = await getMeta<string | null>('pin.duress-hash', null);
  if (expected || guards.length || legacy) {
    const digest = await pinDigest(pin, salt);
    if (expected && digest === expected) return 'ok';
    if ((guards.length && guards.includes(digest)) || (legacy && digest === legacy)) {
      await clearPinFails();
      return 'duress';
    }
  }
  await rememberPinFail();
  throw new Error('PIN invalide');
}

async function sealAllHwV2(pinKey: CryptoKey): Promise<void> {
  if (!secretKeyRam) return;
  await putHwPinWrapped('nsec-hw', pinKey, secretKeyRam);
  if (dekRawRam) {
    await putHwPinWrapped('dek-hw', pinKey, dekRawRam);
  }
  try {
    await putHwPinWrapped('mnemonic-hw', pinKey, new TextEncoder().encode(await exportMnemonic()));
  } catch {
    /* */
  }
  try {
    await putHwPinWrapped('mnemonic-backup-hw', pinKey, new TextEncoder().encode(await exportBackupMnemonic()));
  } catch {
    /* */
  }
  try {
    await putHwPinWrapped('nsec-backup-hw', pinKey, await getBackupSecretKey());
  } catch {
    /* */
  }
  await db.vault.bulkDelete([...PIN_SOFTWARE_IDS, 'dek-pin', 'wrap-hw']);
  await setMeta('pin.verify', null);
  await setMeta('vault.hw', true);
  await setMeta('vault.hw.v', 2);
}

async function migratePinVaultToHw(pin: string): Promise<void> {
  if (!(await nativeVaultHwAvailable()) || !secretKeyRam) return;
  if ((await vaultHwActive()) && (await vaultHwVersion()) >= 2) return;
  const saltRow = await db.vault.get('pin-salt');
  if (!saltRow) return;
  const salt = new Uint8Array(saltRow.data);
  const kdfV = await pinKdfVersion();
  const pinKey = wrapKeyRam ?? (await keyFromPin(pin, salt, kdfV));
  await sealAllHwV2(pinKey);
}

async function applyUnlockedPinKey(pin: string, salt: Uint8Array): Promise<void> {
  const kdfV = await pinKdfVersion();
  const wrapRaw = (await db.vault.get('wrap-hw'))
    ? await readHwWrapped('wrap-hw').catch(() => null)
    : null;
  if (wrapRaw && wrapRaw.length === 32) {
    wrapKeyRam = await crypto.subtle.importKey('raw', toBuffer(wrapRaw), AES, true, ['encrypt', 'decrypt']);
  } else {
    wrapKeyRam = await keyFromPin(pin, salt, kdfV);
  }
  await ensureDekForUnlock(wrapKeyRam, 'dek-pin', false);
  pubkeyRam = getPublicKey(secretKeyRam!);
  if (await db.vault.get('nsec')) await migrateMasterTo(wrapKeyRam);
  await migratePlainDataToSealed();
}

export async function isPinEnabled(): Promise<boolean> {
  return getMeta('pin.enabled', false);
}

export async function isWebAuthnEnabled(): Promise<boolean> {
  return getMeta('webauthn.enabled', false);
}

export async function isPrfEnabled(): Promise<boolean> {
  return getMeta('webauthn.prf', false);
}

export function webAuthnAvailable(): boolean {
  if (nativeBioPlatform()) return true;
  return typeof window !== 'undefined' && 'credentials' in navigator && 'PublicKeyCredential' in window;
}

async function packBioSecret(): Promise<Uint8Array> {
  const sk = getSecretKey();
  // Audit M2 : empaqueter la DEK unique (stable même après changement de PIN) au lieu de wrapKeyRam.
  const dek =
    dekRawRam ??
    (wrapKeyRam ? new Uint8Array(await crypto.subtle.exportKey('raw', wrapKeyRam).catch(() => new ArrayBuffer(0))) : null);
  if (dek && dek.length === 32) {
    const out = new Uint8Array(64);
    out.set(sk, 0);
    out.set(dek, 32);
    return out;
  }
  return sk;
}

async function applyBioSecret(payload: Uint8Array): Promise<string> {
  if (payload.length < 32) throw new Error('empreinte refusée');
  secretKeyRam = payload.slice(0, 32);
  if (payload.length >= 64) {
    const dek = payload.slice(32, 64);
    await activateDek(dek);
    // Garder aussi wrapKeyRam pour compatibilité exportMnemonic si pré-DEK.
    wrapKeyRam = await crypto.subtle.importKey('raw', toBuffer(dek), AES, true, ['encrypt', 'decrypt']);
  }
  pubkeyRam = getPublicKey(secretKeyRam);
  await migratePlainDataToSealed();
  return pubkeyRam;
}

export async function registerWebAuthn(): Promise<void> {
  if (nativeBioPlatform()) {
    if (!(await nativeBioAvailable())) {
      throw new Error('Aucune empreinte ou visage n’est enregistré sur ce téléphone.');
    }
    await nativeBioEnroll(await packBioSecret());
    await setMeta('webauthn.enabled', true);
    await setMeta('webauthn.native', true);
    return;
  }
  if (!webAuthnAvailable()) throw new Error('WebAuthn indisponible');
  const pubkey = getLocalPubkey();
  const salt = randomBytes(32);
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32) as BufferSource,
      rp: { name: 'Glimium', id: window.location.hostname || 'localhost' },
      user: {
        id: toBuffer(hexToBytes(pubkey)),
        name: 'glimium',
        displayName: 'Glimium',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
      extensions: { prf: { eval: { first: toBuffer(salt) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('biométrie annulée');
  const raw = new Uint8Array(cred.rawId);
  await db.vault.put({
    id: 'webauthn-id',
    data: toBuffer(raw),
    iv: new ArrayBuffer(0),
    created_at: Date.now(),
  });
  await db.vault.put({
    id: 'webauthn-prf-salt',
    data: toBuffer(salt),
    iv: new ArrayBuffer(0),
    created_at: Date.now(),
  });
  await setMeta('webauthn.enabled', true);

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32) as BufferSource,
        timeout: 60_000,
        userVerification: 'required',
        allowCredentials: [{ type: 'public-key', id: toBuffer(raw) }],
        extensions: { prf: { eval: { first: toBuffer(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    const first = prfFirst(assertion);
    if (first && secretKeyRam) {
      const prfKey = await keyFromPrf(first);
      await putWrapped('nsec-prf', prfKey, secretKeyRam);
      // Audit M2 : envelopper la même DEK unique sous prfKey (PIN et PRF ouvrent les mêmes données).
      if (dekRawRam) await putWrapped('dek-prf', prfKey, dekRawRam);
      const mnemonic = await exportMnemonic().catch(() => '');
      if (mnemonic) await putWrapped('mnemonic-prf', prfKey, new TextEncoder().encode(mnemonic));
      await setMeta('webauthn.prf', true);
      if (await isPinEnabled()) await dropMasterCopies();
    }
  } catch {
    /* PRF optionnelle : sans elle, le PIN reste le verrou réel */
  }
}

export async function unlockWithWebAuthn(): Promise<string> {
  if (await getMeta('webauthn.native', false)) {
    return applyBioSecret(await nativeBioUnlock());
  }
  if (!webAuthnAvailable()) throw new Error('WebAuthn indisponible');
  const row = await db.vault.get('webauthn-id');
  if (!row) throw new Error('biométrie non configurée');
  const id = new Uint8Array(row.data);
  const saltRow = await db.vault.get('webauthn-prf-salt');
  const salt = saltRow ? new Uint8Array(saltRow.data) : randomBytes(32);
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32) as BufferSource,
      timeout: 60_000,
      userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: toBuffer(id) }],
      extensions: { prf: { eval: { first: toBuffer(salt) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!assertion) throw new Error('biométrie refusée');

  const first = prfFirst(assertion);
  if (first && (await db.vault.get('nsec-prf'))) {
    const prfKey = await keyFromPrf(first);
    secretKeyRam = await readWrapped('nsec-prf', prfKey);
    wrapKeyRam = prfKey;
    await ensureDekForUnlock(prfKey, 'dek-prf', false);
    pubkeyRam = getPublicKey(secretKeyRam);
    await migratePlainDataToSealed();
    return pubkeyRam;
  }

  if (await isPinEnabled()) {
    throw new Error('saisis ton code — la biométrie ne déchiffre pas le coffre');
  }
  return unlockWithMasterKey();
}

export interface KleniumKeyEntry {
  id: string;
  label: string;
  salt: string;
  addedAt: number;
}

const KLENIUM_META = 'klenium.keys';

export async function listKleniumKeys(): Promise<KleniumKeyEntry[]> {
  const list = await getMeta<KleniumKeyEntry[]>(KLENIUM_META, []);
  return Array.isArray(list) ? list : [];
}

export async function hasKleniumKeys(): Promise<boolean> {
  return (await listKleniumKeys()).length > 0;
}

/**
 * Associe une clé matérielle Klenium (ESP32-C3) au coffre actuel.
 * Exige un appui physique sur le bouton BOOT de la clé.
 */
export async function enrollKleniumKey(label?: string): Promise<KleniumKeyEntry> {
  if (!secretKeyRam) throw new Error('coffre verrouillé');
  const saltBytes = randomBytes(32);
  const saltHex = bytesToHex(saltBytes);
  const res = await challengeKleniumKey(saltHex);
  const key = await keyFromPrf(toBuffer(hexToBytes(res.response)));

  await putWrapped(`nsec-klenium-${res.id}`, key, secretKeyRam);
  if (dekRawRam) await putWrapped(`dek-klenium-${res.id}`, key, dekRawRam);
  const mnemonic = await exportMnemonic().catch(() => '');
  if (mnemonic) await putWrapped(`mnemonic-klenium-${res.id}`, key, new TextEncoder().encode(mnemonic));

  const cur = await listKleniumKeys();
  const cleanLabel = (label ?? '').trim() || `Clé Klenium ${res.id.slice(0, 4).toUpperCase()}`;
  const entry: KleniumKeyEntry = { id: res.id, label: cleanLabel, salt: saltHex, addedAt: Math.floor(Date.now() / 1000) };
  const next = [...cur.filter((k) => k.id !== res.id), entry];
  await setMeta(KLENIUM_META, next);
  return entry;
}

/**
 * Déverrouille le coffre avec une clé matérielle Klenium enregistrée.
 * Détecte la clé connectée (USB-C ou BLE), vérifie qu'elle est autorisée, puis demande l'appui bouton.
 */
export async function unlockWithKleniumKey(): Promise<string> {
  const keys = await listKleniumKeys();
  if (!keys.length) throw new Error('Aucune clé Klenium enregistrée');

  const info = await probeKleniumKey();
  if (!info) throw new Error('Aucune clé Klenium détectée (branche-la en USB-C ou active le Bluetooth)');
  const entry = keys.find((k) => k.id.toLowerCase() === info.id.toLowerCase());
  if (!entry) throw new Error(`Clé Klenium inconnue (${info.id.slice(0, 4).toUpperCase()})`);

  const res = await challengeKleniumKey(entry.salt);
  if (res.id.toLowerCase() !== entry.id.toLowerCase()) throw new Error('Identifiant de clé incohérent');

  const key = await keyFromPrf(toBuffer(hexToBytes(res.response)));
  const nsecSlot = `nsec-klenium-${entry.id}`;
  const dekSlot = `dek-klenium-${entry.id}`;
  if (!(await db.vault.get(nsecSlot))) throw new Error('Empreinte Klenium absente sur cet appareil');

  secretKeyRam = await readWrapped(nsecSlot, key);
  wrapKeyRam = key;
  await ensureDekForUnlock(key, dekSlot as never, false);
  pubkeyRam = getPublicKey(secretKeyRam);
  await migratePlainDataToSealed();
  return pubkeyRam;
}

export async function removeKleniumKey(id: string): Promise<void> {
  const cur = await listKleniumKeys();
  const next = cur.filter((k) => k.id !== id);
  await setMeta(KLENIUM_META, next);
  await db.vault.bulkDelete([`nsec-klenium-${id}`, `dek-klenium-${id}`, `mnemonic-klenium-${id}`]).catch(() => {});
}

export async function createIdentity(): Promise<{
  pubkey: string;
  mnemonic: string;
  backupPubkey: string;
  backupMnemonic: string;
}> {
  const mnemonic = generateMnemonic(frenchWordlist, 128);
  const seed = mnemonicToSeedSync(mnemonic);
  const sk = nip06PrivateKey(seed, 0);
  const pubkey = getPublicKey(sk);

  const backupMnemonic = generateMnemonic(frenchWordlist, 128);
  const backupSeed = mnemonicToSeedSync(backupMnemonic);
  const backupSk = nip06PrivateKey(backupSeed, 0);
  const backupPubkey = getPublicKey(backupSk);

  const master = await getOrCreateMasterKey();
  const dek = randomBytes(32);
  await putWrapped('nsec', master, sk);
  await putWrapped('nsec-backup', master, backupSk);
  await putWrapped('mnemonic', master, new TextEncoder().encode(mnemonic));
  await putWrapped('mnemonic-backup', master, new TextEncoder().encode(backupMnemonic));
  await putWrapped('dek-master', master, dek);

  await setMeta('pubkey', pubkey);
  await setMeta('backup.pubkey', backupPubkey);
  await setMeta('identity.created_at', Date.now());

  secretKeyRam = sk;
  pubkeyRam = pubkey;
  wrapKeyRam = master;
  await activateDek(dek);
  dek.fill(0);

  return { pubkey, mnemonic, backupPubkey, backupMnemonic };
}

export async function unlockWithMasterKey(): Promise<string> {
  if (await isPinEnabled()) throw new Error('coffre protégé par un code');
  if (await isPrfEnabled()) throw new Error('coffre protégé par la biométrie');
  const master = await getOrCreateMasterKey();
  const row = await db.vault.get('nsec');
  if (!row) throw new Error('coffre vide');
  secretKeyRam = await unwrapBytes(master, row.data, row.iv);
  wrapKeyRam = master;
  await ensureDekForUnlock(master, 'dek-master', false);
  pubkeyRam = getPublicKey(secretKeyRam);
  await migratePlainDataToSealed();
  return pubkeyRam;
}

async function assertPinUnlocked(): Promise<void> {
  const until = await getMeta('pin.lock-until', 0);
  if (Date.now() < until) {
    const wait = Math.ceil((until - Date.now()) / 1000);
    throw new Error(`trop d’essais, attends ${wait}s`);
  }
}

async function rememberPinFail(): Promise<void> {
  const n = (await getMeta('pin.fails', 0)) + 1;
  await setMeta('pin.fails', n);
  if (n >= 5) {
    const wait = Math.min(PIN_LOCK_MAX_MS, PIN_LOCK_BASE_MS * 2 ** (n - 5));
    await setMeta('pin.lock-until', Date.now() + wait);
  }
}

async function clearPinFails(): Promise<void> {
  await setMeta('pin.fails', 0);
  await setMeta('pin.lock-until', 0);
}

export async function unlockWithPin(pin: string): Promise<'ok' | 'duress'> {
  await assertPinUnlocked();
  const saltRow = await db.vault.get('pin-salt');
  if (!saltRow) throw new Error('PIN non configuré');
  const salt = new Uint8Array(saltRow.data);
  const kdfV = await pinKdfVersion();

  if (await vaultHwActive()) {
    const hwV = await vaultHwVersion();
    if (hwV >= 2) {
      const key = await keyFromPin(pin, salt, kdfV);
      try {
        secretKeyRam = await readHwPinWrapped('nsec-hw', key);
      } catch {
        if (await checkDuressDigest(pin, salt)) return 'duress';
        throw new Error('PIN invalide');
      }
      await clearPinFails();
      wrapKeyRam = key;
      await ensureDekForUnlock(key, 'dek-hw', true);
      pubkeyRam = getPublicKey(secretKeyRam);
      if (await db.vault.get('nsec')) await migrateMasterTo(key);
      await migratePlainDataToSealed();
      return 'ok';
    }
    // Compatibilité v1 (coffre matériel sans couche PIN) → migration auto vers v2.
    const verdict = await checkPinDigest(pin, salt);
    if (verdict === 'duress') return 'duress';
    secretKeyRam = await readHwWrapped('nsec-hw');
    await clearPinFails();
    await applyUnlockedPinKey(pin, salt);
    await migratePinVaultToHw(pin);
    return 'ok';
  }

  const wrap = await db.vault.get('nsec-pin');
  if (!wrap) throw new Error('PIN non configuré');
  const key = await keyFromPin(pin, salt, kdfV);
  try {
    secretKeyRam = await unwrapBytes(key, wrap.data, wrap.iv);
  } catch {
    const verdict = await checkPinDigest(pin, salt);
    if (verdict === 'duress') return 'duress';
    throw new Error('PIN invalide');
  }
  await clearPinFails();
  wrapKeyRam = key;
  await ensureDekForUnlock(key, 'dek-pin', false);
  pubkeyRam = getPublicKey(secretKeyRam);
  if (await db.vault.get('nsec')) await migrateMasterTo(key);
  await migratePlainDataToSealed();
  await migratePinVaultToHw(pin);
  return 'ok';
}

export async function setPins(normal: string, duress: string): Promise<void> {
  if (normal.length < PIN_MIN || duress.length < PIN_MIN) throw new Error(`Code trop court : ${PIN_MIN} chiffres minimum`);
  if (normal === duress) throw new Error('le PIN de panique doit différer');
  const sk = getSecretKey();
  const salt = randomBytes(16);
  // Audit M1 : dérivation memory-hard scrypt v2 (32 Mio RAM) pour tous les nouveaux codes.
  const key = await keyFromPin(normal, salt, 2);
  // Audit M2 : conserver la DEK unique existante lors d'un changement de PIN (zéro perte de messages).
  const dek = dekRawRam ? new Uint8Array(dekRawRam) : randomBytes(32);
  const useHw = await nativeVaultHwAvailable();
  await db.vault.put({
    id: 'pin-salt',
    data: toBuffer(salt),
    iv: new ArrayBuffer(0),
    created_at: Date.now(),
  });

  if (useHw) {
    await putHwPinWrapped('nsec-hw', key, sk);
    await putHwPinWrapped('dek-hw', key, dek);
    const encoder = new TextEncoder();
    try {
      await putHwPinWrapped('mnemonic-hw', key, encoder.encode(await exportMnemonic()));
    } catch {
      /* */
    }
    try {
      await putHwPinWrapped('mnemonic-backup-hw', key, encoder.encode(await exportBackupMnemonic()));
    } catch {
      /* */
    }
    try {
      await putHwPinWrapped('nsec-backup-hw', key, await getBackupSecretKey());
    } catch {
      /* */
    }
    await setMeta('pin.verify', null);
    await setMeta('vault.hw', true);
    await setMeta('vault.hw.v', 2);
    await db.vault.bulkDelete([...PIN_SOFTWARE_IDS, 'dek-pin', 'wrap-hw']);
  } else {
    await putWrapped('nsec-pin', key, sk);
    await putWrapped('dek-pin', key, dek);
    const encoder = new TextEncoder();
    try {
      const mnemonic = await exportMnemonic();
      await putWrapped('mnemonic-pin', key, encoder.encode(mnemonic));
    } catch {
      /* phrase déjà absente */
    }
    try {
      const backup = await exportBackupMnemonic();
      await putWrapped('mnemonic-backup-pin', key, encoder.encode(backup));
    } catch {
      /* */
    }
    try {
      const backupSk = await getBackupSecretKey();
      await putWrapped('nsec-backup-pin', key, backupSk);
    } catch {
      /* */
    }
    await setMeta('vault.hw', false);
    await setMeta('pin.verify', null);
  }

  // Audit M1 : coffre leurre chiffré (scrypt + sel indépendant) à la place d'un hash PBKDF2 pin.guards.
  const duressSalt = randomBytes(16);
  const duressKey = await keyForDuress(duress, duressSalt);
  const decoyPayload = new Uint8Array(32);
  decoyPayload.set(DURESS_MAGIC, 0);
  decoyPayload.set(randomBytes(24), DURESS_MAGIC.length);
  await db.vault.put({
    id: 'duress-salt',
    data: toBuffer(duressSalt),
    iv: new ArrayBuffer(0),
    created_at: Date.now(),
  });
  await putWrapped('duress-vault', duressKey, decoyPayload);
  decoyPayload.fill(0);

  await setMeta('pin.kdf', 2);
  await setMeta('pin.enabled', true);
  await setMeta('pin.guards', null);
  await setMeta('pin.duress-hash', null);
  await setMeta('pin.fails', 0);
  wrapKeyRam = key;
  await activateDek(dek);
  dek.fill(0);
  await dropMasterCopies();
  await migratePlainDataToSealed();
}

export async function wipeVaultHardware(): Promise<void> {
  await nativeVaultHwWipe();
  await setMeta('vault.hw', false);
  await setMeta('vault.hw.v', 0);
  await setMeta('pin.verify', null);
}

export async function exportMnemonic(): Promise<string> {
  const key = wrapKeyRam;
  if (!key) throw new Error('coffre verrouillé');
  if (await vaultHwActive()) {
    try {
      const bytes = (await vaultHwVersion()) >= 2
        ? await readHwPinWrapped('mnemonic-hw', key)
        : await readHwWrapped('mnemonic-hw');
      return new TextDecoder().decode(bytes);
    } catch {
      /* essai logiciel */
    }
  }
  for (const id of ['mnemonic-pin', 'mnemonic-prf', 'mnemonic']) {
    const row = await db.vault.get(id);
    if (!row) continue;
    try {
      return new TextDecoder().decode(await unwrapBytes(key, row.data, row.iv));
    } catch {
      /* essai suivant */
    }
  }
  throw new Error('phrase absente');
}

export async function exportBackupMnemonic(): Promise<string> {
  const key = wrapKeyRam;
  if (!key) throw new Error('coffre verrouillé');
  if (await vaultHwActive()) {
    try {
      const bytes = (await vaultHwVersion()) >= 2
        ? await readHwPinWrapped('mnemonic-backup-hw', key)
        : await readHwWrapped('mnemonic-backup-hw');
      return new TextDecoder().decode(bytes);
    } catch {
      /* */
    }
  }
  const ids = ['mnemonic-backup-pin', 'mnemonic-backup'];
  for (const id of ids) {
    const row = await db.vault.get(id);
    if (!row) continue;
    try {
      return new TextDecoder().decode(await unwrapBytes(key, row.data, row.iv));
    } catch {
      /* */
    }
  }
  throw new Error('phrase de secours absente');
}

export async function getBackupSecretKey(): Promise<Uint8Array> {
  const key = wrapKeyRam;
  if (!key) throw new Error('coffre verrouillé');
  if (await vaultHwActive()) {
    try {
      return (await vaultHwVersion()) >= 2
        ? await readHwPinWrapped('nsec-backup-hw', key)
        : await readHwWrapped('nsec-backup-hw');
    } catch {
      /* */
    }
  }
  const ids = ['nsec-backup-pin', 'nsec-backup'];
  for (const id of ids) {
    const row = await db.vault.get(id);
    if (!row) continue;
    try {
      return await unwrapBytes(key, row.data, row.iv);
    } catch {
      /* */
    }
  }
  throw new Error('compte de secours absent');
}

/**
 * Garantit qu’un compte de secours existe (cas d’un compte restauré avec ses 12 mots).
 * Avec `backupMnemonic`, on retrouve l’ancien compte de secours ; sinon on en crée un nouveau.
 */
export async function ensureBackupKey(backupMnemonic?: string): Promise<{ pubkey: string; created: boolean }> {
  const key = wrapKeyRam;
  if (!key) throw new Error('coffre verrouillé');
  if (!backupMnemonic) {
    try {
      const existing = await getBackupSecretKey();
      return { pubkey: getPublicKey(existing), created: false };
    } catch {
      /* pas encore de compte de secours */
    }
  }
  const words = backupMnemonic
    ? backupMnemonic.trim().toLowerCase().replace(/\s+/g, ' ')
    : generateMnemonic(frenchWordlist, 128);
  if (!validateMnemonic(words, frenchWordlist)) throw new Error('mots du compte de secours invalides');
  const backupSk = nip06PrivateKey(mnemonicToSeedSync(words), 0);
  const backupPubkey = getPublicKey(backupSk);
  if (await vaultHwActive()) {
    const enc = new TextEncoder().encode(words);
    if ((await vaultHwVersion()) >= 2) {
      await putHwPinWrapped('nsec-backup-hw', key, backupSk);
      await putHwPinWrapped('mnemonic-backup-hw', key, enc);
    } else {
      await putHwWrapped('nsec-backup-hw', backupSk);
      await putHwWrapped('mnemonic-backup-hw', enc);
    }
    await db.vault.bulkDelete(['nsec-backup-pin', 'mnemonic-backup-pin', 'nsec-backup', 'mnemonic-backup']);
  } else {
    const suffix = (await isPinEnabled()) ? '-pin' : '';
    await putWrapped(`nsec-backup${suffix}`, key, backupSk);
    await putWrapped(`mnemonic-backup${suffix}`, key, new TextEncoder().encode(words));
  }
  await setMeta('backup.pubkey', backupPubkey);
  return { pubkey: backupPubkey, created: true };
}

export async function restoreFromMnemonic(mnemonic: string): Promise<string> {
  const normalized = mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!validateMnemonic(normalized, frenchWordlist)) {
    throw new Error('phrase mnémonique invalide');
  }
  const seed = mnemonicToSeedSync(normalized);
  const sk = nip06PrivateKey(seed, 0);
  const pubkey = getPublicKey(sk);
  const master = await getOrCreateMasterKey();
  const dek = randomBytes(32);
  await putWrapped('nsec', master, sk);
  await putWrapped('mnemonic', master, new TextEncoder().encode(normalized));
  await putWrapped('dek-master', master, dek);
  await setMeta('pubkey', pubkey);
  secretKeyRam = sk;
  pubkeyRam = pubkey;
  wrapKeyRam = master;
  await activateDek(dek);
  dek.fill(0);
  return pubkey;
}

export function secretKeyHex(): string {
  return bytesToHex(getSecretKey());
}

export function parseSecret(hex: string): Uint8Array {
  return hexToBytes(hex);
}
