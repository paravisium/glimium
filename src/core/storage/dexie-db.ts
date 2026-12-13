import Dexie, { type Table } from 'dexie';
import type { Event as NostrEvent } from 'nostr-tools';

export type TrustDistance = 0 | 1 | 2 | 3;

export interface StoredEvent extends NostrEvent {
  score: number;
  seen_at: number;
}

export interface ProfileRow {
  pubkey: string;
  name: string;
  display_name: string;
  about: string;
  picture: string;
  nip05: string;
  ghost_avatar: string;
  trust_distance: TrustDistance;
  updated_at: number;
  lud16?: string;
  /** Compte automatisé (profil `"bot": true`, GLIMIUM-PROTOCOLE.md §7). */
  bot?: boolean;
}

export interface MediaChunkRow {
  id: string;
  hash: string;
  index: number;
  bytes: ArrayBuffer;
  last_accessed: number;
  byte_size: number;
  owned: number;
}

export interface OutboxRow {
  id: string;
  event: NostrEvent;
  created_at: number;
  retry_count: number;
  /** Secondes Unix : ne pas publier avant (alerte panique retardée). */
  not_before?: number;
  /** 1 = champ `event` scellé (blob + iv via data-seal). */
  sealed?: number;
  blob?: ArrayBuffer;
  iv?: ArrayBuffer;
}

export interface RelayRouteRow {
  pubkey: string;
  read_relays: string[];
  write_relays: string[];
  updated_at: number;
}

export interface MuteRuleRow {
  target_id: string;
  type: 'pubkey' | 'word' | 'hash' | 'label';
  reason: string;
  source_list: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface VaultBlobRow {
  id: string;
  data: ArrayBuffer;
  iv: ArrayBuffer;
  created_at: number;
}

export interface DirectMessageRow {
  id: string;
  peer: string;
  from: string;
  to: string;
  text: string;
  created_at: number;
  mine: number;
}

export interface MediaManifestRow {
  hash: string;
  total: number;
  byteSize: number;
  created_at: number;
}

export interface GroupRow {
  /** Clé de fil stable (`g:` + gid) — §5.2 de GLIMIUM-PROTOCOLE.md. */
  id: string;
  gid: string;
  name: string;
  picture?: string;
  /** Membres actuels, hors moi-même. */
  members: string[];
  admins: string[];
  creator: string;
  topics: string[];
  created_at: number;
  name_at: number;
  /** Dernier contrôle appliqué (dédupe / anti-rewind au resync). */
  control_at?: number;
}

export interface InviteRow {
  /** Code secret de l'invitation (clé de cette table). */
  secret: string;
  gid: string;
  name: string;
  createdBy: string;
  createdAt: number;
  revoked: number;
}

class AgoraDB extends Dexie {
  events!: Table<StoredEvent, string>;
  profiles!: Table<ProfileRow, string>;
  media_chunks!: Table<MediaChunkRow, string>;
  outbox_queue!: Table<OutboxRow, string>;
  relay_routes!: Table<RelayRouteRow, string>;
  mute_rules!: Table<MuteRuleRow, string>;
  meta!: Table<MetaRow, string>;
  vault!: Table<VaultBlobRow, string>;
  keys!: Table<{ id: string; key: CryptoKey }, string>;
  direct_messages!: Table<DirectMessageRow, string>;
  media_manifests!: Table<MediaManifestRow, string>;
  groups!: Table<GroupRow, string>;
  invites!: Table<InviteRow, string>;

  constructor() {
    // Glimium est une nouvelle appli (identifiant app.glimium) : base neuve.
    // Un compte Catacombium s'y retrouve avec ses 12 mots (« J'ai déjà un compte »).
    super('glimium');
    this.version(1).stores({
      events: 'id, pubkey, created_at, kind, score, seen_at',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
    });
    this.version(2).stores({
      events: 'id, pubkey, created_at, kind, score, seen_at, *tags',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, reason, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
    });
    this.version(3).stores({
      events: 'id, pubkey, created_at, kind, score, seen_at, *tags',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, reason, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
      direct_messages: 'id, peer, created_at',
      media_manifests: 'hash',
    });
    this.version(4).stores({
      events: 'id, pubkey, created_at, kind, [kind+created_at], score, seen_at, *tags',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, reason, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
      direct_messages: 'id, peer, created_at',
      media_manifests: 'hash',
    });
    this.version(5).stores({
      events: 'id, pubkey, created_at, kind, [kind+created_at], score, seen_at, *tags',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, reason, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
      direct_messages: 'id, peer, created_at',
      media_manifests: 'hash',
      groups: 'id, created_at, *members',
    });
    this.version(6).stores({
      events: 'id, pubkey, created_at, kind, [kind+created_at], score, seen_at, *tags',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, reason, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
      direct_messages: 'id, peer, created_at',
      media_manifests: 'hash',
      groups: 'id, gid, created_at, *members, *admins',
      invites: 'secret, gid, createdAt, revoked',
    });
    this.version(7).stores({
      events: 'id, pubkey, created_at, kind, [kind+created_at], score, seen_at, *tags',
      profiles: 'pubkey, nip05, trust_distance, updated_at',
      media_chunks: 'id, hash, last_accessed, byte_size, owned, [hash+index]',
      outbox_queue: 'id, created_at, retry_count, not_before',
      relay_routes: 'pubkey, *read_relays, *write_relays',
      mute_rules: 'target_id, type, reason, source_list',
      meta: 'key',
      vault: 'id',
      keys: 'id',
      direct_messages: 'id, peer, created_at',
      media_manifests: 'hash',
      groups: 'id, gid, created_at, *members, *admins',
      invites: 'secret, gid, createdAt, revoked',
    });
  }
}

export const db = new AgoraDB();

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export async function wipeLocalState(): Promise<void> {
  await Promise.all([
    db.events.clear(),
    db.profiles.clear(),
    db.media_chunks.clear(),
    db.outbox_queue.clear(),
    db.relay_routes.clear(),
    db.mute_rules.clear(),
    db.meta.clear(),
    db.vault.clear(),
    db.keys.clear(),
    db.direct_messages.clear(),
    db.media_manifests.clear(),
    db.groups.clear(),
    db.invites.clear(),
  ]);
}
