/**
 * Glimium Protocol v1 (GPv1) — Messages filaires WebSocket (Client <-> Nœud Glimium).
 *
 * Conçu pour :
 *  - Sync différentielle par curseur `seq` (0 doublon, 0 re-téléchargement)
 *  - Boîtes aux lettres aveugles pour les DM (0 fuite d'identité côté serveur)
 *  - WebSockets hibernés sur Cloudflare Workers Free (0 écriture SQLite par abonnement)
 */

import type { KeyBundle, SignedObject } from './identity';

export type ClientFrame =
  | { t: 'HELLO'; v: 1; client?: string }
  | { t: 'PUT_BUNDLE'; reqId: string; bundle: KeyBundle }
  | { t: 'GET_BUNDLE'; reqId: string; id: string }
  | { t: 'PUBLISH'; reqId: string; obj: SignedObject }
  | { t: 'SYNC'; reqId: string; stream: 'feed' | 'profiles'; since: number; limit?: number }
  | { t: 'SUB_FEED'; since?: number }
  | { t: 'SEND_DM'; reqId: string; mailbox: string; payload: string; ttlSec?: number }
  | { t: 'SUB_DM'; mailboxes: string[]; since?: Record<string, number> }
  | { t: 'ACK_DM'; mailbox: string; seq: number }
  | { t: 'PING'; ts: number };

export type ServerFrame =
  | { t: 'WELCOME'; v: 1; nodeName: string; feedSeq: number; serverTime: number }
  | { t: 'OK'; reqId: string; ok: boolean; seq?: number; id?: string; error?: string }
  | { t: 'BUNDLE'; reqId: string; bundle: KeyBundle | null }
  | {
      t: 'SYNC_RES';
      reqId: string;
      stream: 'feed' | 'profiles';
      items: Array<{ seq: number; obj: SignedObject }>;
      nextSeq: number;
      hasMore: boolean;
    }
  | { t: 'FEED_EVENT'; seq: number; obj: SignedObject }
  | { t: 'DM_EVENT'; mailbox: string; seq: number; payload: string; at: number }
  | { t: 'PONG'; ts: number }
  | { t: 'ERROR'; error: string };
