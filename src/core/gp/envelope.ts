/**
 * Glimium Protocol v1 (GPv1) — Boîtes aux lettres aveugles (Blinded Mailboxes) & médias chiffrés.
 *
 * Les nœuds ne connaissent ni l'expéditeur ni le destinataire réel d'un DM :
 * ils routent uniquement des enveloppes opaques vers des identifiants de boîte rotatifs quotidiens.
 */

import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { sha256 } from '@noble/hashes/sha2';
import { randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import { base64, base64urlnopad } from '@scure/base';
import type { RatchetPacket } from './ratchet';

const MB_DOMAIN = 'glimium-mailbox-v1';

/** Jour UTC courant (nombre entier). */
export function utcEpochDay(ms = Date.now()): number {
  return Math.floor(ms / 86_400_000);
}

/**
 * Dérive l'identifiant de boîte aux lettres aveugle d'un utilisateur pour un jour UTC donné.
 * Le nœud ne voit qu'un jeton opaque de 32 caractères base64url.
 */
export function deriveMailboxId(recipientIdHex: string, epochDay = utcEpochDay()): string {
  const digest = sha256(utf8ToBytes(`${MB_DOMAIN}:${recipientIdHex.toLowerCase()}:${epochDay}`));
  return base64urlnopad.encode(digest.slice(0, 24));
}

/**
 * Liste des boîtes à écouter par un client (hier + aujourd'hui + demain si proche de minuit UTC)
 * pour ne rater aucun message à cheval sur un changement de jour.
 */
export function activeMailboxes(myIdHex: string, ms = Date.now()): string[] {
  const day = utcEpochDay(ms);
  const hourUtc = new Date(ms).getUTCHours();
  const days = [day - 1, day];
  if (hourUtc >= 23) days.push(day + 1);
  return days.map((d) => deriveMailboxId(myIdHex, d));
}

/** Encode un paquet Double Ratchet en charge utile base64 opaque pour `SEND_DM`. */
export function encodeDmPayload(packet: RatchetPacket): string {
  return base64.encode(utf8ToBytes(JSON.stringify(packet)));
}

/** Décode une charge utile base64 reçue via `DM_EVENT`. */
export function decodeDmPayload(payloadB64: string): RatchetPacket {
  const json = new TextDecoder().decode(base64.decode(payloadB64));
  const parsed = JSON.parse(json) as RatchetPacket;
  if (!parsed || parsed.v !== 1 || !parsed.header || !parsed.nonce || !parsed.ct) {
    throw new Error('Enveloppe DM GPv1 mal formée');
  }
  return parsed;
}

/** Chiffre un média (photo, audio, fichier) avec une clé XChaCha20-Poly1305 aléatoire 256 bits. */
export function sealBlob(bytes: Uint8Array): { ciphertext: Uint8Array; keyB64: string; nonceB64: string; sha256Hex: string } {
  const key = randomBytes(32);
  const nonce = randomBytes(24);
  const ciphertext = xchacha20poly1305(key, nonce).encrypt(bytes);
  const hash = sha256(ciphertext);
  let hex = '';
  for (const b of hash) hex += b.toString(16).padStart(2, '0');
  return {
    ciphertext,
    keyB64: base64.encode(key),
    nonceB64: base64.encode(nonce),
    sha256Hex: hex,
  };
}

/** Déchiffre un média téléchargé depuis R2 / nœud Glimium. */
export function openBlob(ciphertext: Uint8Array, keyB64: string, nonceB64: string): Uint8Array {
  const key = base64.decode(keyB64);
  const nonce = base64.decode(nonceB64);
  return xchacha20poly1305(key, nonce).decrypt(ciphertext);
}
