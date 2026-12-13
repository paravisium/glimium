/**
 * Glimium Protocol v1 (GPv1) — Handshake PQ-X3DH + Double Ratchet hybride post-quantique.
 *
 * Garanties cryptographiques :
 *  - Confidentialité post-quantique dès le 1er message : X25519 + ML-KEM-768 (résiste au Harvest Now, Decrypt Later).
 *  - Forward Secrecy (secret persistant) : chaque message dérive une clé symétrique unique et efface la précédente.
 *  - Post-Compromise Security (guérison) : à chaque changement de tour, nouveau DH X25519 + ré-encapsulation ML-KEM-768.
 *  - Résistance aux messages hors-ordre : table bornée de clés sautées (skippedKeys, max 200).
 *  - Anti-analyse de taille : padding par blocs de 256 octets avant chiffrement XChaCha20-Poly1305.
 */

import { x25519 } from '@noble/curves/ed25519';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import { base64 } from '@scure/base';
import { canonicalJson, verifyKeyBundle, type GlimiumIdentity, type KeyBundle } from './identity';

const INFO_PQXDH = utf8ToBytes('glimium-pqxdh-v1');
const INFO_RK = utf8ToBytes('glimium-rk-v1');
const INFO_CK_MSG = new Uint8Array([0x01]);
const INFO_CK_NEXT = new Uint8Array([0x02]);
const PAD_BLOCK = 256;
const MAX_SKIP = 200;

export interface RatchetInitHeader {
  /** Bundle complet signé de l'initiateur (vérifié par le destinataire). */
  senderBundle: KeyBundle;
  /** Clé éphémère X25519 de l'initiateur (base64). */
  ekPk: string;
  /** Ciphertext ML-KEM-768 encapsulé vers le `kemPk` statique du destinataire (base64). */
  kemCt: string;
}

export interface RatchetHeader {
  /** Clé publique DH ratchet courante de l'expéditeur (base64). */
  dhPk: string;
  /** Clé publique ML-KEM-768 fraîche pour le prochain tour du pair (base64). */
  nextKemPk: string;
  /** Ciphertext ML-KEM-768 encapsulé vers le `nextKemPk` annoncé par le pair (base64, optionnel). */
  kemCt?: string;
  /** Index du message dans la chaîne d'envoi courante. */
  n: number;
  /** Longueur de la chaîne d'envoi précédente. */
  pn: number;
  /** Présent uniquement sur les messages d'initialisation tant que le pair n'a pas répondu. */
  init?: RatchetInitHeader;
}

export interface RatchetPacket {
  v: 1;
  header: RatchetHeader;
  /** Nonce 24 octets XChaCha20-Poly1305 (base64). */
  nonce: string;
  /** Texte chiffré + tag Poly1305 (base64). */
  ct: string;
}

export interface RatchetSession {
  v: 1;
  peerId: string;
  peerBundle: KeyBundle;
  /** Clé racine courante (32 o, base64). */
  rootKey: string;
  /** Paire DH ratchet locale courante. */
  dhSendSk: string;
  dhSendPk: string;
  /** Clé DH ratchet distante connue. */
  dhRecvPk: string | null;
  /** Paire ML-KEM-768 locale courante (pour recevoir la prochaine ré-encapsulation PQ). */
  kemRecvSk: string;
  kemRecvPk: string;
  /** Prochaine clé ML-KEM-768 annoncée par le pair. */
  peerNextKemPk: string | null;
  /** Chaînes symétriques d'envoi et de réception. */
  sendChainKey: string | null;
  recvChainKey: string | null;
  sendN: number;
  recvN: number;
  prevSendN: number;
  /** En-tête d'initialisation conservé tant que le pair n'a pas encore répondu. */
  pendingInit?: RatchetInitHeader;
  /** Clés de messages sautés (clé `${dhPk}:${n}` -> messageKey base64). */
  skipped: Record<string, string>;
}

/* ───────────── Primitives internes ───────────── */

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function kdfRoot(rootKey: Uint8Array, dhOut: Uint8Array, kemSs?: Uint8Array): { nextRoot: Uint8Array; chainKey: Uint8Array } {
  const ikm = kemSs ? concatBytes(dhOut, kemSs) : dhOut;
  const okm = hkdf(sha256, ikm, rootKey, INFO_RK, 64);
  return { nextRoot: okm.slice(0, 32), chainKey: okm.slice(32, 64) };
}

function kdfChain(chainKey: Uint8Array): { messageKey: Uint8Array; nextChainKey: Uint8Array } {
  const messageKey = hmac(sha256, chainKey, INFO_CK_MSG);
  const nextChainKey = hmac(sha256, chainKey, INFO_CK_NEXT);
  return { messageKey, nextChainKey };
}

function padPlaintext(plain: Uint8Array): Uint8Array {
  // Format : [4 octets longueur big-endian] + [plain] + [zéros jusqu'au multiple de PAD_BLOCK]
  const rawLen = 4 + plain.length;
  const totalLen = Math.ceil(rawLen / PAD_BLOCK) * PAD_BLOCK;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, plain.length, false);
  out.set(plain, 4);
  return out;
}

function unpadPlaintext(padded: Uint8Array): Uint8Array {
  if (padded.length < 4) throw new Error('Message paddé invalide');
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const len = view.getUint32(0, false);
  if (len > padded.length - 4) throw new Error('Longueur de padding invalide');
  return padded.slice(4, 4 + len);
}

function headerAad(header: RatchetHeader): Uint8Array {
  return utf8ToBytes(canonicalJson(header));
}

function pairSalt(idA: string, idB: string): Uint8Array {
  const sorted = idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
  return sha256(utf8ToBytes(`glimium-pair-v1:${sorted}`));
}

/* ───────────── Initialisation PQ-X3DH ───────────── */

/** Initialise une nouvelle session côté expéditeur à partir du KeyBundle vérifié du destinataire. */
export function initSessionSender(myIdentity: GlimiumIdentity, peerBundle: KeyBundle): RatchetSession {
  if (!verifyKeyBundle(peerBundle)) throw new Error('KeyBundle du destinataire invalide (signature hybride refusée)');
  const peerDhPk = base64.decode(peerBundle.dhPk);
  const peerKemPk = base64.decode(peerBundle.kemPk);

  // Handshake hybride PQ-X3DH : DH(static, static) || DH(ephemeral, static) || ML-KEM-768
  const ekSk = x25519.utils.randomPrivateKey();
  const ekPk = x25519.getPublicKey(ekSk);
  const dh1 = x25519.getSharedSecret(myIdentity.dhSk, peerDhPk);
  const dh2 = x25519.getSharedSecret(ekSk, peerDhPk);
  const { cipherText: kemCt, sharedSecret: kemSs } = ml_kem768.encapsulate(peerKemPk);

  const initialMaster = hkdf(
    sha256,
    concatBytes(dh1, dh2, kemSs),
    pairSalt(myIdentity.id, peerBundle.id),
    INFO_PQXDH,
    64,
  );
  const initRootKey = initialMaster.slice(0, 32);

  // Premier pas DH ratchet de l'expéditeur vers peerDhPk
  const dhSendSk = x25519.utils.randomPrivateKey();
  const dhSendPk = x25519.getPublicKey(dhSendSk);
  const { nextRoot, chainKey: sendChainKey } = kdfRoot(initRootKey, x25519.getSharedSecret(dhSendSk, peerDhPk));

  // Paire ML-KEM-768 fraîche pour la future réponse du destinataire
  const kemRecv = ml_kem768.keygen();

  return {
    v: 1,
    peerId: peerBundle.id,
    peerBundle,
    rootKey: base64.encode(nextRoot),
    dhSendSk: base64.encode(dhSendSk),
    dhSendPk: base64.encode(dhSendPk),
    dhRecvPk: peerBundle.dhPk,
    kemRecvSk: base64.encode(kemRecv.secretKey),
    kemRecvPk: base64.encode(kemRecv.publicKey),
    peerNextKemPk: null,
    sendChainKey: base64.encode(sendChainKey),
    recvChainKey: null,
    sendN: 0,
    recvN: 0,
    prevSendN: 0,
    pendingInit: {
      senderBundle: myIdentity.bundle,
      ekPk: base64.encode(ekPk),
      kemCt: base64.encode(kemCt),
    },
    skipped: {},
  };
}

/** Crée la session côté destinataire à la réception d'un paquet contenant `header.init`. */
export function initSessionReceiver(myIdentity: GlimiumIdentity, init: RatchetInitHeader): RatchetSession {
  if (!verifyKeyBundle(init.senderBundle)) throw new Error('KeyBundle expéditeur invalide');
  const senderDhPk = base64.decode(init.senderBundle.dhPk);
  const ekPk = base64.decode(init.ekPk);
  const kemCt = base64.decode(init.kemCt);

  const dh1 = x25519.getSharedSecret(myIdentity.dhSk, senderDhPk);
  const dh2 = x25519.getSharedSecret(myIdentity.dhSk, ekPk);
  const kemSs = ml_kem768.decapsulate(kemCt, myIdentity.kemSk);

  const initialMaster = hkdf(
    sha256,
    concatBytes(dh1, dh2, kemSs),
    pairSalt(myIdentity.id, init.senderBundle.id),
    INFO_PQXDH,
    64,
  );
  const initRootKey = initialMaster.slice(0, 32);
  const kemRecv = ml_kem768.keygen();

  return {
    v: 1,
    peerId: init.senderBundle.id,
    peerBundle: init.senderBundle,
    rootKey: base64.encode(initRootKey),
    // Le destinataire démarre avec sa clé DH statique pour le 1er DH ratchet entrant
    dhSendSk: base64.encode(myIdentity.dhSk),
    dhSendPk: base64.encode(myIdentity.dhPk),
    dhRecvPk: null,
    kemRecvSk: base64.encode(kemRecv.secretKey),
    kemRecvPk: base64.encode(kemRecv.publicKey),
    peerNextKemPk: null,
    sendChainKey: null,
    recvChainKey: null,
    sendN: 0,
    recvN: 0,
    prevSendN: 0,
    skipped: {},
  };
}

/* ───────────── Chiffrement & déchiffrement Double Ratchet ───────────── */

function skipMessageKeys(session: RatchetSession, until: number): void {
  if (!session.recvChainKey || !session.dhRecvPk) return;
  if (until - session.recvN > MAX_SKIP) throw new Error('Trop de messages sautés dans la chaîne');
  let ck: Uint8Array = base64.decode(session.recvChainKey);
  while (session.recvN < until) {
    const { messageKey, nextChainKey } = kdfChain(ck);
    session.skipped[`${session.dhRecvPk}:${session.recvN}`] = base64.encode(messageKey);
    ck = nextChainKey;
    session.recvN += 1;
  }
  session.recvChainKey = base64.encode(ck);
  // Borne la taille de la table skipped
  const keys = Object.keys(session.skipped);
  if (keys.length > MAX_SKIP) {
    for (const k of keys.slice(0, keys.length - MAX_SKIP)) delete session.skipped[k];
  }
}

/** Chiffre un message (Uint8Array) et avance le Double Ratchet d'envoi. */
export function ratchetEncrypt(session: RatchetSession, plaintext: Uint8Array): { session: RatchetSession; packet: RatchetPacket } {
  const next: RatchetSession = { ...session, skipped: { ...session.skipped } };
  let kemCtB64: string | undefined;

  // Si on n'a pas encore de sendChainKey (ex. le destinataire répond pour la 1ère fois), on effectue un pas DH + PQ ratchet
  if (!next.sendChainKey) {
    if (!next.dhRecvPk) throw new Error('Session non initialisée : aucune clé distante');
    const newDhSk = x25519.utils.randomPrivateKey();
    const newDhPk = x25519.getPublicKey(newDhSk);
    const dhOut = x25519.getSharedSecret(newDhSk, base64.decode(next.dhRecvPk));
    let kemSs: Uint8Array | undefined;
    if (next.peerNextKemPk) {
      const enc = ml_kem768.encapsulate(base64.decode(next.peerNextKemPk));
      kemCtB64 = base64.encode(enc.cipherText);
      kemSs = enc.sharedSecret;
      next.peerNextKemPk = null;
    }
    const { nextRoot, chainKey } = kdfRoot(base64.decode(next.rootKey), dhOut, kemSs);
    next.prevSendN = next.sendN;
    next.sendN = 0;
    next.rootKey = base64.encode(nextRoot);
    next.dhSendSk = base64.encode(newDhSk);
    next.dhSendPk = base64.encode(newDhPk);
    next.sendChainKey = base64.encode(chainKey);
  }

  const { messageKey, nextChainKey } = kdfChain(base64.decode(next.sendChainKey));
  const header: RatchetHeader = {
    dhPk: next.dhSendPk,
    nextKemPk: next.kemRecvPk,
    ...(kemCtB64 ? { kemCt: kemCtB64 } : {}),
    n: next.sendN,
    pn: next.prevSendN,
    ...(next.pendingInit ? { init: next.pendingInit } : {}),
  };

  next.sendChainKey = base64.encode(nextChainKey);
  next.sendN += 1;

  const nonce = randomBytes(24);
  const padded = padPlaintext(plaintext);
  const cipher = xchacha20poly1305(messageKey, nonce, headerAad(header));
  const ct = cipher.encrypt(padded);

  return {
    session: next,
    packet: {
      v: 1,
      header,
      nonce: base64.encode(nonce),
      ct: base64.encode(ct),
    },
  };
}

/** Déchiffre un paquet reçu et avance le Double Ratchet de réception (supporte les messages hors-ordre). */
export function ratchetDecrypt(
  session: RatchetSession,
  packet: RatchetPacket,
): { session: RatchetSession; plaintext: Uint8Array } {
  if (packet.v !== 1) throw new Error('Version de paquet non supportée');
  const next: RatchetSession = { ...session, skipped: { ...session.skipped } };
  const { header } = packet;
  const nonce = base64.decode(packet.nonce);
  const ct = base64.decode(packet.ct);
  const aad = headerAad(header);

  // 1. Clé sautée déjà mémorisée (message arrivé en retard)
  const skipKey = `${header.dhPk}:${header.n}`;
  if (next.skipped[skipKey]) {
    const mk = base64.decode(next.skipped[skipKey]);
    delete next.skipped[skipKey];
    const padded = xchacha20poly1305(mk, nonce, aad).decrypt(ct);
    return { session: next, plaintext: unpadPlaintext(padded) };
  }

  // 2. Changement de tour (nouvelle clé DH ratchet du pair)
  if (header.dhPk !== next.dhRecvPk) {
    // Saute les éventuels messages manquants de la chaîne précédente
    if (next.recvChainKey) skipMessageKeys(next, header.pn);

    // Si le pair nous répond enfin, plus besoin d'envoyer `pendingInit`
    next.pendingInit = undefined;

    const peerDhPk = base64.decode(header.dhPk);
    const dhOut = x25519.getSharedSecret(base64.decode(next.dhSendSk), peerDhPk);

    // Si le pair a ré-encapsulé un secret ML-KEM-768 vers notre kemRecvPk, on le décapsule !
    let kemSs: Uint8Array | undefined;
    if (header.kemCt) {
      kemSs = ml_kem768.decapsulate(base64.decode(header.kemCt), base64.decode(next.kemRecvSk));
      // Régénère une nouvelle paire ML-KEM-768 pour le prochain tour (Post-Compromise Security PQ)
      const freshKem = ml_kem768.keygen();
      next.kemRecvSk = base64.encode(freshKem.secretKey);
      next.kemRecvPk = base64.encode(freshKem.publicKey);
    }

    const { nextRoot, chainKey: recvChainKey } = kdfRoot(base64.decode(next.rootKey), dhOut, kemSs);
    next.rootKey = base64.encode(nextRoot);
    next.dhRecvPk = header.dhPk;
    next.peerNextKemPk = header.nextKemPk;
    next.recvChainKey = base64.encode(recvChainKey);
    next.recvN = 0;
    // On réinitialise sendChainKey à null : notre prochaine réponse fera un pas DH + ML-KEM ratchet !
    next.sendChainKey = null;
  }

  // 3. Saute les messages éventuellement en retard dans la chaîne courante
  skipMessageKeys(next, header.n);

  if (!next.recvChainKey) throw new Error('Chaîne de réception absente');
  const { messageKey, nextChainKey } = kdfChain(base64.decode(next.recvChainKey));
  next.recvChainKey = base64.encode(nextChainKey);
  next.recvN += 1;

  const padded = xchacha20poly1305(messageKey, nonce, aad).decrypt(ct);
  return { session: next, plaintext: unpadPlaintext(padded) };
}

/** Raccourci pratique : déchiffre un paquet entrant en initialisant la session si besoin. */
export function decryptIncoming(
  myIdentity: GlimiumIdentity,
  existingSession: RatchetSession | null,
  packet: RatchetPacket,
): { session: RatchetSession; plaintext: Uint8Array } {
  const baseSession =
    existingSession ??
    (packet.header.init
      ? initSessionReceiver(myIdentity, packet.header.init)
      : (() => {
          throw new Error('Aucune session active et en-tête init absent');
        })());
  return ratchetDecrypt(baseSession, packet);
}

/** Empreinte courte de vérification (safety number) commune aux deux pairs. */
export function safetyNumber(idA: string, idB: string): string {
  const hash = bytesToHex(pairSalt(idA, idB));
  // 6 groupes de 5 caractères pour comparaison visuelle ou QR
  return hash.slice(0, 30).toUpperCase().match(/.{1,5}/g)!.join('-');
}
