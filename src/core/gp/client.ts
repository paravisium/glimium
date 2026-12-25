/**
 * Glimium Protocol v1 (GPv1) — Client multi-nœuds WebSocket (navigateur, Tauri, Capacitor, Node.js).
 *
 * Gère :
 *  - Connexions simultanées à plusieurs nœuds GPv1 avec reconnexion exponentielle + heartbeat PING/PONG
 *  - Déduplication des événements (`obj.id`) et curseurs `seq` par nœud
 *  - Publication / récupération de KeyBundles signés hybrides
 *  - Envoi / réception de DM aveugles (blinded mailboxes) avec ACK automatique
 *  - Upload / téléchargement de médias chiffrés XChaCha20-Poly1305 (/media/:sha256)
 */

import { isRetiredEndpoint } from '../../lib/local-net';
import { verifyKeyBundle, verifyObject, type KeyBundle, type SignedObject } from './identity';
import { openBlob, sealBlob } from './envelope';
import type { ClientFrame, ServerFrame } from './wire';

export const DEFAULT_GP_NODES = [
  'wss://gp1.paravisium.com',
];

export type NodeStatus = 'connecting' | 'open' | 'closed';

export interface NodeState {
  url: string;
  status: NodeStatus;
  feedSeq: number;
}

type PendingReq = {
  resolve: (frame: ServerFrame) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class NodeConn {
  ws: WebSocket | null = null;
  status: NodeStatus = 'connecting';
  feedSeq = 0;
  private closed = false;
  private backoff = 1500;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pending = new Map<string, PendingReq>();
  private feedSub = false;
  private feedSince = 0;
  private dmMailboxes: string[] = [];
  private dmSince: Record<string, number> = {};
  private bundleToAnnounce: KeyBundle | null = null;

  readonly url: string;
  private onFrame: (frame: ServerFrame, url: string) => void;
  private onStatusChange: () => void;

  constructor(
    url: string,
    onFrame: (frame: ServerFrame, url: string) => void,
    onStatusChange: () => void,
  ) {
    this.url = url;
    this.onFrame = onFrame;
    this.onStatusChange = onStatusChange;
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.status = 'connecting';
    this.onStatusChange();
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.status = 'open';
      this.backoff = 1500;
      this.onStatusChange();
      this.sendRaw({ t: 'HELLO', v: 1, client: 'glimium' });
      if (this.bundleToAnnounce) {
        this.sendRaw({ t: 'PUT_BUNDLE', reqId: `auto_${Date.now().toString(36)}`, bundle: this.bundleToAnnounce });
      }
      if (this.feedSub) this.sendRaw({ t: 'SUB_FEED', since: this.feedSince });
      if (this.dmMailboxes.length) this.sendRaw({ t: 'SUB_DM', mailboxes: this.dmMailboxes, since: this.dmSince });
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.ws?.readyState === 1) this.sendRaw({ t: 'PING', ts: Date.now() });
      }, 25_000);
      (this.pingTimer as unknown as { unref?: () => void }).unref?.();
    };

    ws.onmessage = (ev) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(ev.data)) as ServerFrame;
      } catch {
        return;
      }
      if (frame.t === 'WELCOME') {
        this.feedSeq = frame.feedSeq;
        this.onStatusChange();
      }
      if (frame.t === 'FEED_EVENT' && frame.seq > this.feedSince) {
        this.feedSince = frame.seq;
      }
      if (frame.t === 'DM_EVENT') {
        this.dmSince[frame.mailbox] = Math.max(this.dmSince[frame.mailbox] ?? 0, frame.seq);
      }
      if ('reqId' in frame && frame.reqId && this.pending.has(frame.reqId)) {
        const p = this.pending.get(frame.reqId)!;
        this.pending.delete(frame.reqId);
        clearTimeout(p.timer);
        p.resolve(frame);
      }
      this.onFrame(frame, this.url);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.cleanupSocket();
      this.scheduleRetry();
    };
    ws.onerror = () => {
      /* onclose suit */
    };
  }

  private cleanupSocket(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.ws = null;
    this.status = 'closed';
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Connexion fermée'));
    }
    this.pending.clear();
    this.onStatusChange();
  }

  private scheduleRetry(): void {
    if (this.closed) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, this.backoff);
    (this.retryTimer as unknown as { unref?: () => void }).unref?.();
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }

  forceReconnect(): void {
    if (this.closed) return;
    const old = this.ws;
    this.cleanupSocket();
    try {
      old?.close();
    } catch {
      /* ignore */
    }
    this.backoff = 1500;
    this.connect();
  }

  sendRaw(frame: ClientFrame): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try {
      this.ws.send(JSON.stringify(frame));
      return true;
    } catch {
      this.forceReconnect();
      return false;
    }
  }

  async request(frame: ClientFrame & { reqId: string }, timeoutMs = 8000): Promise<ServerFrame> {
    for (let i = 0; i < 20 && this.ws?.readyState !== 1 && !this.closed; i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!this.ws || this.ws.readyState !== 1) throw new Error(`Nœud ${this.url} non connecté`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(frame.reqId);
        reject(new Error(`Timeout sur ${this.url}`));
      }, timeoutMs);
      this.pending.set(frame.reqId, { resolve, reject, timer });
      if (!this.sendRaw(frame)) {
        clearTimeout(timer);
        this.pending.delete(frame.reqId);
        reject(new Error(`Envoi impossible sur ${this.url}`));
      }
    });
  }

  subscribeFeed(since = 0): void {
    this.feedSub = true;
    this.feedSince = Math.max(this.feedSince, since);
    this.sendRaw({ t: 'SUB_FEED', since: this.feedSince });
  }

  subscribeDm(mailboxes: string[], since?: Record<string, number>): void {
    this.dmMailboxes = [...mailboxes];
    if (since) this.dmSince = { ...this.dmSince, ...since };
    this.sendRaw({ t: 'SUB_DM', mailboxes: this.dmMailboxes, since: this.dmSince });
  }

  announceBundle(bundle: KeyBundle): void {
    this.bundleToAnnounce = bundle;
    if (this.ws?.readyState === 1) {
      this.sendRaw({ t: 'PUT_BUNDLE', reqId: `auto_${Date.now().toString(36)}`, bundle });
    }
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    const old = this.ws;
    this.ws = null;
    try {
      old?.close();
    } catch {
      /* ignore */
    }
  }
}

export class GpClient {
  private conns = new Map<string, NodeConn>();
  private seenObjIds = new Set<string>();
  private seenDmKeys = new Set<string>();
  private feedListeners = new Set<(obj: SignedObject, seq: number, nodeUrl: string) => void>();
  private dmListeners = new Set<(ev: { mailbox: string; seq: number; payload: string; at: number; nodeUrl: string }) => void>();
  private statusListeners = new Set<(states: NodeState[]) => void>();
  private reqCounter = 0;

  constructor(urls: string[] = DEFAULT_GP_NODES) {
    this.setNodes(urls);
  }

  private nextReqId(): string {
    this.reqCounter = (this.reqCounter + 1) % 1_000_000;
    return `r${Date.now().toString(36)}_${this.reqCounter}`;
  }

  setNodes(urls: string[]): void {
    const requested = [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
    const clean = requested.filter((url) => !isRetiredEndpoint(url));
    if (requested.length && !clean.length) clean.push(...DEFAULT_GP_NODES);
    for (const [u, c] of this.conns) {
      if (!clean.includes(u)) {
        c.close();
        this.conns.delete(u);
      }
    }
    for (const u of clean) {
      if (!this.conns.has(u)) {
        this.conns.set(
          u,
          new NodeConn(
            u,
            (frame, url) => this.handleFrame(frame, url),
            () => this.emitStatus(),
          ),
        );
      }
    }
    this.emitStatus();
  }

  snapshot(): NodeState[] {
    return [...this.conns.values()].map((c) => ({ url: c.url, status: c.status, feedSeq: c.feedSeq }));
  }

  onStatus(fn: (states: NodeState[]) => void): () => void {
    this.statusListeners.add(fn);
    fn(this.snapshot());
    return () => this.statusListeners.delete(fn);
  }

  private emitStatus(): void {
    const snap = this.snapshot();
    for (const fn of this.statusListeners) fn(snap);
  }

  private handleFrame(frame: ServerFrame, url: string): void {
    if (frame.t === 'FEED_EVENT') {
      if (this.seenObjIds.has(frame.obj.id)) return;
      if (!verifyObject(frame.obj)) return;
      this.seenObjIds.add(frame.obj.id);
      if (this.seenObjIds.size > 10_000) this.seenObjIds = new Set([...this.seenObjIds].slice(-5000));
      for (const fn of this.feedListeners) fn(frame.obj, frame.seq, url);
    } else if (frame.t === 'DM_EVENT') {
      const key = `${frame.mailbox}:${frame.payload.slice(0, 48)}`;
      if (this.seenDmKeys.has(key)) return;
      this.seenDmKeys.add(key);
      if (this.seenDmKeys.size > 5000) this.seenDmKeys = new Set([...this.seenDmKeys].slice(-2500));
      for (const fn of this.dmListeners) fn({ ...frame, nodeUrl: url });
    }
  }

  onFeed(fn: (obj: SignedObject, seq: number, nodeUrl: string) => void): () => void {
    this.feedListeners.add(fn);
    return () => this.feedListeners.delete(fn);
  }

  onDm(fn: (ev: { mailbox: string; seq: number; payload: string; at: number; nodeUrl: string }) => void): () => void {
    this.dmListeners.add(fn);
    return () => this.dmListeners.delete(fn);
  }

  subscribeFeed(since = 0): void {
    for (const c of this.conns.values()) c.subscribeFeed(since);
  }

  subscribeDm(mailboxes: string[], since?: Record<string, number>): void {
    for (const c of this.conns.values()) c.subscribeDm(mailboxes, since);
  }

  ackDm(mailbox: string, seq: number, nodeUrl?: string): void {
    if (nodeUrl) {
      this.conns.get(nodeUrl)?.sendRaw({ t: 'ACK_DM', mailbox, seq });
    } else {
      for (const c of this.conns.values()) c.sendRaw({ t: 'ACK_DM', mailbox, seq });
    }
  }

  announceBundle(bundle: KeyBundle): void {
    for (const c of this.conns.values()) c.announceBundle(bundle);
  }

  async putBundle(bundle: KeyBundle): Promise<boolean> {
    this.announceBundle(bundle);
    const reqId = this.nextReqId();
    try {
      await Promise.any(
        [...this.conns.values()].map(async (c) => {
          const r = await c.request({ t: 'PUT_BUNDLE', reqId, bundle });
          if (r.t === 'OK' && r.ok) return true;
          throw new Error('refused');
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async getBundle(idHex: string): Promise<KeyBundle | null> {
    const reqId = this.nextReqId();
    try {
      return await Promise.any(
        [...this.conns.values()].map(async (c) => {
          const r = await c.request({ t: 'GET_BUNDLE', reqId, id: idHex });
          if (r.t === 'BUNDLE' && r.bundle && verifyKeyBundle(r.bundle)) return r.bundle;
          throw new Error('not found');
        }),
      );
    } catch {
      return null;
    }
  }

  async publish(obj: SignedObject): Promise<boolean> {
    const reqId = this.nextReqId();
    try {
      await Promise.any(
        [...this.conns.values()].map(async (c) => {
          const r = await c.request({ t: 'PUBLISH', reqId, obj });
          if (r.t === 'OK' && r.ok) return true;
          throw new Error('refused');
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async sendDm(mailbox: string, payload: string, ttlSec?: number): Promise<boolean> {
    const reqId = this.nextReqId();
    try {
      await Promise.any(
        [...this.conns.values()].map(async (c) => {
          const r = await c.request({ t: 'SEND_DM', reqId, mailbox, payload, ttlSec });
          if (r.t === 'OK' && r.ok) return true;
          throw new Error('refused');
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async sync(stream: 'feed' | 'profiles', since = 0, limit = 100): Promise<SignedObject[]> {
    const reqId = this.nextReqId();
    const res = await Promise.allSettled([...this.conns.values()].map((c) => c.request({ t: 'SYNC', reqId, stream, since, limit })));
    const out: SignedObject[] = [];
    const seen = new Set<string>();
    for (const r of res) {
      if (r.status !== 'fulfilled' || r.value.t !== 'SYNC_RES') continue;
      for (const item of r.value.items) {
        if (seen.has(item.obj.id) || !verifyObject(item.obj)) continue;
        seen.add(item.obj.id);
        out.push(item.obj);
      }
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Chiffre un média en XChaCha20-Poly1305 et le dépose sur les nœuds GPv1 disponibles. */
  async uploadEncryptedMedia(bytes: Uint8Array): Promise<{ url: string; sha256: string; keyB64: string; nonceB64: string }> {
    const sealed = sealBlob(bytes);
    const httpBases = [...this.conns.keys()].map((u) => u.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/$/, ''));
    for (const base of httpBases) {
      try {
        const res = await fetch(`${base}/media/${sealed.sha256Hex}`, {
          method: 'PUT',
          body: new Uint8Array(sealed.ciphertext),
        });
        if (res.ok) {
          return {
            url: `${base}/media/${sealed.sha256Hex}`,
            sha256: sealed.sha256Hex,
            keyB64: sealed.keyB64,
            nonceB64: sealed.nonceB64,
          };
        }
      } catch {
        /* essaye le nœud suivant */
      }
    }
    throw new Error('Aucun nœud média disponible');
  }

  async downloadEncryptedMedia(url: string, keyB64: string, nonceB64: string): Promise<Uint8Array> {
    if (isRetiredEndpoint(url)) throw new Error('Media host retired');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = new Uint8Array(await res.arrayBuffer());
    return openBlob(ct, keyB64, nonceB64);
  }

  reconnectAll(): void {
    for (const c of this.conns.values()) c.forceReconnect();
  }

  close(): void {
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
  }
}
