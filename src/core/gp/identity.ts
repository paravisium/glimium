/**
 * Glimium Protocol v1 (GPv1) — Identités hybrides post-quantiques.
 *
 * Une seule graine maître 256 bits dérive de façon déterministe :
 *  - Ed25519     (signature classique, 32 o pk)
 *  - ML-DSA-65   (signature post-quantique FIPS 204, 1952 o pk)
 *  - X25519      (échange DH classique, 32 o pk)
 *  - ML-KEM-768  (encapsulation post-quantique FIPS 203, 1184 o pk)
 *
 * Identifiant court partageable : `glim1...` (Bech32m du SHA-256 des deux clés publiques de signature).
 */

import { ed25519, x25519 } from '@noble/curves/ed25519';
import { schnorr } from '@noble/curves/secp256k1';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import { base64, bech32m } from '@scure/base';

export const GP_VERSION = 1 as const;
const ID_PREFIX = 'glim';
const ID_DOMAIN = utf8ToBytes('glimium-id-v1');
const SALT_DERIVE = utf8ToBytes('glimium-master-derive-v1');

export interface HybridSignature {
  /** Signature Ed25519 (base64, 64 octets). */
  ed: string;
  /** Signature ML-DSA-65 (base64, 3309 octets). */
  pq: string;
}

export interface KeyBundle {
  v: 1;
  /** Empreinte hex 64 caractères (= SHA-256(ID_DOMAIN || edPk || pqPk)). */
  id: string;
  /** Clé publique Ed25519 (base64). */
  edPk: string;
  /** Clé publique ML-DSA-65 (base64). */
  pqPk: string;
  /** Clé publique statique X25519 (base64). */
  dhPk: string;
  /** Clé publique statique ML-KEM-768 (base64). */
  kemPk: string;
  /** Horodatage UNIX (secondes). */
  createdAt: number;
  /** Ancien identifiant Nostr (hex 64 chars) lié cryptographiquement pour migration transparente. */
  legacyId?: string;
  /** Preuve Schnorr BIP-340 signée par l'ancienne clé sur `glimium-legacy-link-v1:${id}`. */
  legacySig?: string;
  /** Auto-signature hybride (Ed25519 + ML-DSA-65). */
  sig: HybridSignature;
}

export interface GlimiumIdentity {
  /** Graine maître 32 octets (à conserver secrète dans le coffre). */
  seed: Uint8Array;
  /** Empreinte hex 64 caractères. */
  id: string;
  /** Identifiant lisible `glim1...`. */
  glimId: string;
  edSk: Uint8Array;
  edPk: Uint8Array;
  pqSk: Uint8Array;
  pqPk: Uint8Array;
  dhSk: Uint8Array;
  dhPk: Uint8Array;
  kemSk: Uint8Array;
  kemPk: Uint8Array;
  /** Bundle public auto-signé. */
  bundle: KeyBundle;
}

export type SignedObjectKind =
  | 'post'
  | 'reply'
  | 'reaction'
  | 'delete'
  | 'profile'
  | 'status'
  | 'group_meta';

export interface SignedObject<T = Record<string, unknown>> {
  v: 1;
  /** SHA-256 hex du corps canonique. */
  id: string;
  kind: SignedObjectKind;
  /** Identifiant hex 64 chars de l'auteur. */
  author: string;
  /** Clés publiques de l'auteur (incluses ou résolues via KeyBundle). */
  edPk: string;
  pqPk: string;
  /** Horodatage UNIX (secondes). */
  createdAt: number;
  /** Expiration optionnelle (UNIX secondes). */
  expiresAt?: number;
  /** Charge utile spécifique au `kind`. */
  body: T;
  /** Signature hybride Ed25519 + ML-DSA-65 sur `id`. */
  sig: HybridSignature;
}

/* ───────────── Utilitaires canoniques & Bech32m ───────────── */

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

/** Sérialisation JSON déterministe (clés triées récursivement) pour hachage/signature. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function computeGlimIdHex(edPk: Uint8Array, pqPk: Uint8Array): string {
  return bytesToHex(sha256(concatBytes(ID_DOMAIN, edPk, pqPk)));
}

export function encodeGlimId(idHex: string): string {
  if (!/^[0-9a-f]{64}$/i.test(idHex)) throw new Error('Identifiant hex invalide (64 caractères requis)');
  return bech32m.encode(ID_PREFIX, bech32m.toWords(hexToBytes(idHex.toLowerCase())));
}

export function decodeGlimId(glimOrHex: string): string | null {
  const s = glimOrHex.trim();
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  if (!s.toLowerCase().startsWith(`${ID_PREFIX}1`)) return null;
  try {
    const decoded = bech32m.decode(s.toLowerCase() as `${string}1${string}`);
    if (decoded.prefix !== ID_PREFIX) return null;
    const bytes = new Uint8Array(bech32m.fromWords(decoded.words));
    if (bytes.length !== 32) return null;
    return bytesToHex(bytes);
  } catch {
    return null;
  }
}

export function isValidGlimId(s: string): boolean {
  return decodeGlimId(s) !== null;
}

export function shortGlimId(glimOrHex: string): string {
  const hex = decodeGlimId(glimOrHex);
  if (!hex) return glimOrHex.slice(0, 12);
  const g = encodeGlimId(hex);
  return `${g.slice(0, 10)}…${g.slice(-6)}`;
}

/* ───────────── Dérivation & génération d'identité ───────────── */

export function generateSeed(): Uint8Array {
  return randomBytes(32);
}

export function deriveIdentity(seed: Uint8Array, createdAt = Math.floor(Date.now() / 1000)): GlimiumIdentity {
  if (seed.length !== 32) throw new Error('La graine maître doit faire exactement 32 octets');
  const seedCopy = new Uint8Array(seed);
  const edSk = hkdf(sha256, seedCopy, SALT_DERIVE, utf8ToBytes('ed25519-sign'), 32);
  const edPk = ed25519.getPublicKey(edSk);

  const pqSeed = hkdf(sha256, seedCopy, SALT_DERIVE, utf8ToBytes('ml-dsa-65-sign'), 32);
  const { publicKey: pqPk, secretKey: pqSk } = ml_dsa65.keygen(pqSeed);

  const dhSk = hkdf(sha256, seedCopy, SALT_DERIVE, utf8ToBytes('x25519-dh'), 32);
  const dhPk = x25519.getPublicKey(dhSk);

  const kemSeed = hkdf(sha256, seedCopy, SALT_DERIVE, utf8ToBytes('ml-kem-768'), 64);
  const { publicKey: kemPk, secretKey: kemSk } = ml_kem768.keygen(kemSeed);

  const id = computeGlimIdHex(edPk, pqPk);
  const glimId = encodeGlimId(id);

  // Preuve cryptographique reliant l'ancien ID Nostr (secp256k1) au nouvel ID PQ glim1...
  const legacyId = bytesToHex(schnorr.getPublicKey(seedCopy));
  const legacyDigest = sha256(utf8ToBytes(`glimium-legacy-link-v1:${id}`));
  const legacySig = bytesToHex(schnorr.sign(legacyDigest, seedCopy));

  const unsignedBundle = {
    v: 1 as const,
    id,
    edPk: base64.encode(edPk),
    pqPk: base64.encode(pqPk),
    dhPk: base64.encode(dhPk),
    kemPk: base64.encode(kemPk),
    createdAt,
    legacyId,
    legacySig,
  };
  const bundleDigest = sha256(concatBytes(utf8ToBytes('glimium-bundle-v1'), utf8ToBytes(canonicalJson(unsignedBundle))));
  const sig: HybridSignature = {
    ed: base64.encode(ed25519.sign(bundleDigest, edSk)),
    pq: base64.encode(ml_dsa65.sign(bundleDigest, pqSk)),
  };

  return {
    seed: seedCopy,
    id,
    glimId,
    edSk,
    edPk,
    pqSk,
    pqPk,
    dhSk,
    dhPk,
    kemSk,
    kemPk,
    bundle: { ...unsignedBundle, sig },
  };
}

export function createIdentity(): GlimiumIdentity {
  return deriveIdentity(generateSeed());
}

/* ───────────── Signature & vérification hybrides ───────────── */

export function hybridSign(domain: string, message: Uint8Array, identity: Pick<GlimiumIdentity, 'edSk' | 'pqSk'>): HybridSignature {
  const digest = sha256(concatBytes(utf8ToBytes(domain), message));
  return {
    ed: base64.encode(ed25519.sign(digest, identity.edSk)),
    pq: base64.encode(ml_dsa65.sign(digest, identity.pqSk)),
  };
}

export function hybridVerify(
  domain: string,
  message: Uint8Array,
  sig: HybridSignature,
  edPk: Uint8Array,
  pqPk: Uint8Array,
): boolean {
  try {
    const digest = sha256(concatBytes(utf8ToBytes(domain), message));
    const edSig = base64.decode(sig.ed);
    const pqSig = base64.decode(sig.pq);
    if (!ed25519.verify(edSig, digest, edPk)) return false;
    if (!ml_dsa65.verify(pqSig, digest, pqPk)) return false;
    return true;
  } catch {
    return false;
  }
}

export function verifyKeyBundle(bundle: KeyBundle): boolean {
  try {
    if (!bundle || bundle.v !== 1 || !/^[0-9a-f]{64}$/.test(bundle.id)) return false;
    const edPk = base64.decode(bundle.edPk);
    const pqPk = base64.decode(bundle.pqPk);
    const dhPk = base64.decode(bundle.dhPk);
    const kemPk = base64.decode(bundle.kemPk);
    if (edPk.length !== 32 || pqPk.length !== 1952 || dhPk.length !== 32 || kemPk.length !== 1184) return false;
    if (computeGlimIdHex(edPk, pqPk) !== bundle.id) return false;
    if (bundle.legacyId !== undefined) {
      if (!/^[0-9a-f]{64}$/.test(bundle.legacyId) || !/^[0-9a-f]{128}$/.test(bundle.legacySig || '')) return false;
      const legacyDigest = sha256(utf8ToBytes(`glimium-legacy-link-v1:${bundle.id}`));
      if (!schnorr.verify(bundle.legacySig!, legacyDigest, bundle.legacyId)) return false;
    }
    const unsigned = {
      v: 1 as const,
      id: bundle.id,
      edPk: bundle.edPk,
      pqPk: bundle.pqPk,
      dhPk: bundle.dhPk,
      kemPk: bundle.kemPk,
      createdAt: bundle.createdAt,
      ...(bundle.legacyId !== undefined ? { legacyId: bundle.legacyId, legacySig: bundle.legacySig } : {}),
    };
    const payload = utf8ToBytes(canonicalJson(unsigned));
    return hybridVerify('glimium-bundle-v1', payload, bundle.sig, edPk, pqPk);
  } catch {
    return false;
  }
}

/* ───────────── Objets signés (fil social, profils, statuts, etc.) ───────────── */

export function signObject<T extends Record<string, unknown>>(
  identity: GlimiumIdentity,
  kind: SignedObjectKind,
  body: T,
  opts: { createdAt?: number; expiresAt?: number } = {},
): SignedObject<T> {
  const createdAt = opts.createdAt ?? Math.floor(Date.now() / 1000);
  const core = {
    v: 1 as const,
    kind,
    author: identity.id,
    createdAt,
    ...(opts.expiresAt !== undefined ? { expiresAt: opts.expiresAt } : {}),
    body,
  };
  const coreBytes = utf8ToBytes(canonicalJson(core));
  const id = bytesToHex(sha256(concatBytes(utf8ToBytes('glimium-obj-v1'), coreBytes)));
  const sig = hybridSign('glimium-obj-sig-v1', hexToBytes(id), identity);
  return {
    ...core,
    id,
    edPk: identity.bundle.edPk,
    pqPk: identity.bundle.pqPk,
    sig,
  };
}

export function verifyObject(obj: SignedObject): boolean {
  try {
    if (!obj || obj.v !== 1 || !/^[0-9a-f]{64}$/.test(obj.id) || !/^[0-9a-f]{64}$/.test(obj.author)) return false;
    const edPk = base64.decode(obj.edPk);
    const pqPk = base64.decode(obj.pqPk);
    if (edPk.length !== 32 || pqPk.length !== 1952) return false;
    if (computeGlimIdHex(edPk, pqPk) !== obj.author) return false;
    const core = {
      v: 1 as const,
      kind: obj.kind,
      author: obj.author,
      createdAt: obj.createdAt,
      ...(obj.expiresAt !== undefined ? { expiresAt: obj.expiresAt } : {}),
      body: obj.body,
    };
    const coreBytes = utf8ToBytes(canonicalJson(core));
    const expectedId = bytesToHex(sha256(concatBytes(utf8ToBytes('glimium-obj-v1'), coreBytes)));
    if (expectedId !== obj.id) return false;
    return hybridVerify('glimium-obj-sig-v1', hexToBytes(obj.id), obj.sig, edPk, pqPk);
  } catch {
    return false;
  }
}
