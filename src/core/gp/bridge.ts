/**
 * Glimium Protocol v1 (GPv1) — Pont haut niveau (identité PQ, sessions Double Ratchet, fil, DM aveugles).
 *
 * Persiste les sessions Double Ratchet et les KeyBundles de façon chiffrée dans le coffre local
 * (`getSealedMeta` / `setSealedMeta`), et orchestre `GpClient` sur tous les nœuds configurés.
 */

import { getSealedMeta, setSealedMeta } from '@/core/crypto/data-seal';
import { GpClient, DEFAULT_GP_NODES, type NodeState } from './client';
import { activeMailboxes, decodeDmPayload, deriveMailboxId, encodeDmPayload } from './envelope';
import {
  deriveIdentity,
  signObject,
  type GlimiumIdentity,
  type KeyBundle,
  type SignedObject,
  type SignedObjectKind,
} from './identity';
import {
  decryptIncoming,
  initSessionSender,
  ratchetEncrypt,
  type RatchetSession,
} from './ratchet';

const META_SESSIONS = 'gp_ratchet_sessions_v1';
const META_BUNDLES = 'gp_key_bundles_v1';
const META_FEED_SEQ = 'gp_feed_seq_v1';

export interface IncomingGpDm {
  from: string;
  senderBundle: KeyBundle;
  payload: unknown;
  at: number;
  mailbox: string;
  seq: number;
}

class GpBridge {
  private client: GpClient | null = null;
  private id: GlimiumIdentity | null = null;
  private sessions = new Map<string, RatchetSession>();
  private bundles = new Map<string, KeyBundle>();
  private feedSeq = 0;
  private dmListeners = new Set<(dm: IncomingGpDm) => void>();
  private feedListeners = new Set<(obj: SignedObject, seq: number) => void>();
  private statusListeners = new Set<(states: NodeState[]) => void>();
  private unsubs: Array<() => void> = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private mbRefreshTimer: ReturnType<typeof setInterval> | null = null;

  identity(): GlimiumIdentity | null {
    return this.id;
  }

  glimId(): string | null {
    return this.id?.glimId ?? null;
  }

  idHex(): string | null {
    return this.id?.id ?? null;
  }

  snapshot(): NodeState[] {
    return this.client?.snapshot() ?? [];
  }

  onStatus(fn: (states: NodeState[]) => void): () => void {
    this.statusListeners.add(fn);
    fn(this.snapshot());
    return () => this.statusListeners.delete(fn);
  }

  onFeed(fn: (obj: SignedObject, seq: number) => void): () => void {
    this.feedListeners.add(fn);
    return () => this.feedListeners.delete(fn);
  }

  onDm(fn: (dm: IncomingGpDm) => void): () => void {
    this.dmListeners.add(fn);
    return () => this.dmListeners.delete(fn);
  }

  async start(seed: Uint8Array, nodes: string[] = DEFAULT_GP_NODES): Promise<GlimiumIdentity> {
    const identity = deriveIdentity(seed);
    if (this.id?.id === identity.id && this.client) {
      this.client.setNodes(nodes.length ? nodes : DEFAULT_GP_NODES);
      this.client.announceBundle(identity.bundle);
      return this.id;
    }
    this.stop();
    this.id = identity;

    // Recharge les sessions Double Ratchet & KeyBundles depuis le coffre chiffré local
    try {
      const savedSess = await getSealedMeta<Record<string, RatchetSession>>(META_SESSIONS, {});
      for (const [k, v] of Object.entries(savedSess)) this.sessions.set(k, v);
      const savedBundles = await getSealedMeta<Record<string, KeyBundle>>(META_BUNDLES, {});
      for (const [k, v] of Object.entries(savedBundles)) this.bundles.set(k, v);
      const savedSeq = await getSealedMeta<number>(META_FEED_SEQ, 0);
      if (savedSeq > 0) this.feedSeq = savedSeq;
    } catch {
      /* premier démarrage */
    }

    const client = new GpClient(nodes.length ? nodes : DEFAULT_GP_NODES);
    this.client = client;

    this.unsubs.push(
      client.onStatus((states) => {
        for (const fn of this.statusListeners) fn(states);
      }),
      client.onFeed((obj, seq) => {
        if (seq > this.feedSeq) {
          this.feedSeq = seq;
          this.scheduleSave();
        }
        for (const fn of this.feedListeners) fn(obj, seq);
      }),
      client.onDm((ev) => {
        void this.handleIncomingDm(ev);
      }),
    );

    // Annonce notre KeyBundle hybride PQ à chaque connexion/reconnexion + démarre fil & boîtes aveugles
    client.announceBundle(identity.bundle);
    void client.putBundle(identity.bundle).catch(() => {});
    client.subscribeFeed(this.feedSeq);
    client.subscribeDm(activeMailboxes(identity.id));

    // Rafraîchit les boîtes aveugles toutes les heures (pour le changement de jour UTC)
    this.mbRefreshTimer = setInterval(() => {
      if (this.id && this.client) this.client.subscribeDm(activeMailboxes(this.id.id));
    }, 3600_000);

    return identity;
  }

  setNodes(nodes: string[]): void {
    this.client?.setNodes(nodes.length ? nodes : DEFAULT_GP_NODES);
  }

  reconnect(): void {
    this.client?.reconnectAll();
  }

  stop(): void {
    if (this.mbRefreshTimer) {
      clearInterval(this.mbRefreshTimer);
      this.mbRefreshTimer = null;
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.client?.close();
    this.client = null;
    this.id = null;
    this.sessions.clear();
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flushState();
    }, 400);
  }

  private async flushState(): Promise<void> {
    try {
      await setSealedMeta(META_SESSIONS, Object.fromEntries(this.sessions.entries()));
      await setSealedMeta(META_BUNDLES, Object.fromEntries(this.bundles.entries()));
      await setSealedMeta(META_FEED_SEQ, this.feedSeq);
    } catch {
      /* coffre verrouillé */
    }
  }

  private async handleIncomingDm(ev: { mailbox: string; seq: number; payload: string; at: number; nodeUrl: string }): Promise<void> {
    if (!this.id || !this.client) return;
    try {
      const packet = decodeDmPayload(ev.payload);
      // Trouve la session existante (par dhRecvPk ou par senderBundle.id)
      let existing: RatchetSession | null = null;
      if (packet.header.init?.senderBundle?.id) {
        existing = this.sessions.get(packet.header.init.senderBundle.id) ?? null;
      }
      if (!existing) {
        for (const s of this.sessions.values()) {
          if (s.dhRecvPk === packet.header.dhPk || s.skipped[`${packet.header.dhPk}:${packet.header.n}`]) {
            existing = s;
            break;
          }
        }
      }
      const { session, plaintext } = decryptIncoming(this.id, existing, packet);
      this.sessions.set(session.peerId, session);
      this.bundles.set(session.peerId, session.peerBundle);
      this.scheduleSave();

      // Acquitte le DM sur le nœud (effacé immédiatement du serveur)
      this.client.ackDm(ev.mailbox, ev.seq, ev.nodeUrl);

      const payload = JSON.parse(new TextDecoder().decode(plaintext));
      const dm: IncomingGpDm = {
        from: session.peerId,
        senderBundle: session.peerBundle,
        payload,
        at: ev.at,
        mailbox: ev.mailbox,
        seq: ev.seq,
      };
      for (const fn of this.dmListeners) fn(dm);
    } catch {
      /* enveloppe non destinée à nous ou corrompue */
    }
  }

  async resolveBundle(peerIdHex: string): Promise<KeyBundle | null> {
    const id = peerIdHex.toLowerCase();
    const cached = this.bundles.get(id);
    if (cached) return cached;
    if (!this.client) return null;
    const fetched = await this.client.getBundle(id);
    if (fetched) {
      this.bundles.set(id, fetched);
      this.bundles.set(fetched.id, fetched);
      if (fetched.legacyId) this.bundles.set(fetched.legacyId, fetched);
      this.scheduleSave();
    }
    return fetched;
  }

  /** Envoie un message chiffré PQ-X3DH + Double Ratchet dans la boîte aveugle du destinataire (accepte glim1… ou ancien ID Nostr). */
  async sendDm(peerIdHex: string, payload: unknown, ttlSec?: number): Promise<boolean> {
    if (!this.id || !this.client) throw new Error('GPv1 non démarré');
    const lookupId = peerIdHex.toLowerCase();
    let sess = this.sessions.get(lookupId) ?? null;
    let targetId = sess?.peerId ?? lookupId;
    if (!sess) {
      const bundle = await this.resolveBundle(lookupId);
      if (!bundle) throw new Error('KeyBundle du destinataire introuvable sur les nœuds');
      targetId = bundle.id;
      sess = this.sessions.get(targetId) ?? initSessionSender(this.id, bundle);
    }
    const plain = new TextEncoder().encode(JSON.stringify(payload));
    const { session: nextSess, packet } = ratchetEncrypt(sess, plain);
    const mb = deriveMailboxId(targetId);
    const ok = await this.client.sendDm(mb, encodeDmPayload(packet), ttlSec);
    if (ok) {
      this.sessions.set(targetId, nextSess);
      if (lookupId !== targetId) this.sessions.set(lookupId, nextSess);
      this.scheduleSave();
    }
    return ok;
  }

  async publish<T extends Record<string, unknown>>(
    kind: SignedObjectKind,
    body: T,
    opts?: { expiresAt?: number },
  ): Promise<SignedObject<T>> {
    if (!this.id || !this.client) throw new Error('GPv1 non démarré');
    const obj = signObject(this.id, kind, body, opts);
    const ok = await this.client.publish(obj);
    if (!ok) throw new Error('Aucun nœud GPv1 joignable');
    return obj;
  }

  async syncFeed(since = 0, limit = 150): Promise<SignedObject[]> {
    if (!this.client) return [];
    return this.client.sync('feed', since, limit);
  }

  async uploadEncryptedMedia(bytes: Uint8Array) {
    if (!this.client) throw new Error('GPv1 non démarré');
    return this.client.uploadEncryptedMedia(bytes);
  }

  async downloadEncryptedMedia(url: string, keyB64: string, nonceB64: string): Promise<Uint8Array> {
    if (!this.client) throw new Error('GPv1 non démarré');
    return this.client.downloadEncryptedMedia(url, keyB64, nonceB64);
  }
}

export const gpBridge = new GpBridge();
