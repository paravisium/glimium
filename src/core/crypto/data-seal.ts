/**
 * Chiffrement au repos des données « métier » (messages, groupes, meta sensible).
 * La clé est celle du PIN (`wrapKeyRam` / dataKey) — absente coffre verrouillé = pas de clair en RAM.
 */
import { db, getMeta, setMeta } from '@/core/storage/dexie-db';
import { bytesToHex, randomBytes } from '@/lib/bytes';
import { safeMime } from '@/lib/safe-mime';

const FLAG = 'data.sealed';
const FLAG_V2 = 'data.sealed.v2';
const SENSITIVE_META = new Set([
  'chat.blocked',
  'chat.cleared',
  'chat.hidden',
  'chat.glimium',
  'chat.vanish',
  'group.pending',
  'follows',
]);

let dataKey: CryptoKey | null = null;

function toBuffer(u: Uint8Array): ArrayBuffer {
  return Uint8Array.from(u).buffer;
}

export function setDataKey(key: CryptoKey | null): void {
  dataKey = key;
}

export function hasDataKey(): boolean {
  return !!dataKey;
}

export async function sealJson(value: unknown): Promise<{ data: ArrayBuffer; iv: ArrayBuffer }> {
  if (!dataKey) throw new Error('coffre verrouillé');
  const iv = randomBytes(12);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toBuffer(iv) }, dataKey, toBuffer(plain));
  return { data, iv: toBuffer(iv) };
}

export async function openJson<T>(data: ArrayBuffer, iv: ArrayBuffer): Promise<T> {
  if (!dataKey) throw new Error('coffre verrouillé');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, dataKey, data);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

/** Meta sensible : stocke `{ s:1, data, iv }` au lieu de la valeur claire. Jamais en clair si verrouillé (L5). */
export async function setSealedMeta(key: string, value: unknown): Promise<void> {
  if (!SENSITIVE_META.has(key)) {
    await setMeta(key, value);
    return;
  }
  if (!dataKey) return;
  const sealed = await sealJson(value);
  await setMeta(key, { s: 1, data: sealed.data, iv: sealed.iv });
}

export async function getSealedMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await getMeta<unknown>(key, fallback);
  if (row && typeof row === 'object' && (row as { s?: number }).s === 1) {
    const sealed = row as { data: ArrayBuffer; iv: ArrayBuffer };
    try {
      return await openJson<T>(sealed.data, sealed.iv);
    } catch {
      return fallback;
    }
  }
  return (row as T) ?? fallback;
}

export function isSensitiveMeta(key: string): boolean {
  return SENSITIVE_META.has(key);
}

export async function sealBytes(plain: Uint8Array): Promise<{ data: ArrayBuffer; iv: ArrayBuffer }> {
  if (!dataKey) throw new Error('coffre verrouillé');
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toBuffer(iv) }, dataKey, toBuffer(plain));
  return { data, iv: toBuffer(iv) };
}

export async function openBytes(data: ArrayBuffer, iv: ArrayBuffer): Promise<Uint8Array> {
  if (!dataKey) throw new Error('coffre verrouillé');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, dataKey, data);
  return new Uint8Array(plain);
}

/** Clé de stockage indexée (non réversible) pour une invitation de groupe scellée. */
export async function inviteStorageKey(secret: string): Promise<string> {
  if (secret.startsWith('h:')) return secret;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`glimium-invite:${secret}`));
  return `h:${bytesToHex(new Uint8Array(digest))}`;
}

type SealableMedia = {
  mime?: string;
  name?: string;
  blob?: Blob;
  progress?: string;
  cacheKey?: string;
  remote?: unknown;
  needsTap?: boolean;
  [k: string]: unknown;
};

type SealableMsg = {
  id: string;
  peer: string;
  from: string;
  to?: string;
  text?: string;
  created_at: number;
  mine: number;
  sealed?: number;
  blob?: ArrayBuffer;
  iv?: ArrayBuffer;
  media?: SealableMedia;
  mediaBlob?: ArrayBuffer;
  mediaIv?: ArrayBuffer;
  [k: string]: unknown;
};

/**
 * Chiffre le texte, `to`, et l'ensemble des pièces jointes (métadonnées + clés Blossom + binaire Blob).
 * Seuls les champs de statut/indexation (viewed, type, ttl, reacts, peer, from, created_at) restent en clair.
 */
export async function sealMessageRow(row: SealableMsg): Promise<SealableMsg> {
  if (!dataKey) return row;
  if (row.sealed === 1 && !row.media) return row;
  let baseText = row.text ?? '';
  let baseTo = row.to ?? '';
  let existingMediaMeta: Record<string, unknown> | undefined;
  if (row.sealed === 1 && row.blob && row.iv) {
    try {
      const opened = await openJson<{ text?: string; to?: string; mediaMeta?: Record<string, unknown> }>(row.blob, row.iv);
      baseText = opened.text ?? baseText;
      baseTo = opened.to ?? baseTo;
      existingMediaMeta = opened.mediaMeta;
    } catch {
      /* conserve les champs courants */
    }
  }
  let mediaMeta = existingMediaMeta;
  let mediaBlob = row.mediaBlob;
  let mediaIv = row.mediaIv;
  if (row.media) {
    const { blob: rawBlob, ...restMedia } = row.media;
    mediaMeta = restMedia;
    if (rawBlob && typeof rawBlob.arrayBuffer === 'function') {
      const bytes = new Uint8Array(await rawBlob.arrayBuffer());
      const enc = await sealBytes(bytes);
      mediaBlob = enc.data;
      mediaIv = enc.iv;
      mediaMeta = { ...restMedia, blobType: rawBlob.type || restMedia.mime || 'application/octet-stream' };
    }
  }
  const payload = mediaMeta ? { text: baseText, to: baseTo, mediaMeta } : { text: baseText, to: baseTo };
  const { data, iv } = await sealJson(payload);
  const {
    text: _text,
    to: _to,
    blob: _blob,
    iv: _oldIv,
    sealed: _sealed,
    media: _media,
    mediaBlob: _oldMediaBlob,
    mediaIv: _oldMediaIv,
    ...meta
  } = row;
  return {
    ...meta,
    id: row.id,
    peer: row.peer,
    from: row.from,
    created_at: row.created_at,
    mine: row.mine,
    sealed: 1,
    blob: data,
    iv,
    ...(mediaBlob && mediaIv ? { mediaBlob, mediaIv } : {}),
    text: '',
    to: '',
  };
}

export async function openMessageRow<T extends SealableMsg>(row: T): Promise<T> {
  if (!row.sealed || !row.blob || !row.iv || !dataKey) return row;
  try {
    const payload = await openJson<{ text: string; to: string; mediaMeta?: SealableMedia & { blobType?: string } }>(row.blob, row.iv);
    let media = row.media;
    if (payload.mediaMeta) {
      const { blobType, ...restMeta } = payload.mediaMeta;
      let blob: Blob | undefined;
      if (row.mediaBlob && row.mediaIv) {
        try {
          const plain = await openBytes(row.mediaBlob, row.mediaIv);
          blob = new Blob([toBuffer(plain)], { type: safeMime(blobType || restMeta.mime) });
        } catch {
          /* média illisible */
        }
      }
      media = { ...restMeta, ...(blob ? { blob } : {}) };
    }
    return {
      ...row,
      text: payload.text,
      to: payload.to,
      ...(media ? { media } : {}),
      sealed: 0,
      blob: undefined,
      iv: undefined,
      mediaBlob: undefined,
      mediaIv: undefined,
    };
  } catch {
    return { ...row, text: '🔒', sealed: 1 };
  }
}

type SealableGroup = {
  id: string;
  gid: string;
  name: string;
  picture?: string;
  members: string[];
  admins: string[];
  creator: string;
  topics: string[];
  created_at: number;
  name_at: number;
  control_at?: number;
  sealed?: number;
  blob?: ArrayBuffer;
  iv?: ArrayBuffer;
};

export async function sealGroupRow(row: SealableGroup): Promise<SealableGroup> {
  if (!dataKey || row.sealed === 1) return row;
  const payload = {
    name: row.name,
    picture: row.picture,
    members: row.members,
    admins: row.admins,
    creator: row.creator,
    topics: row.topics,
    name_at: row.name_at,
    control_at: row.control_at,
  };
  const { data, iv } = await sealJson(payload);
  return {
    id: row.id,
    gid: row.gid,
    created_at: row.created_at,
    name: '',
    picture: undefined,
    members: [],
    admins: [],
    creator: '',
    topics: [],
    name_at: row.name_at,
    control_at: row.control_at,
    sealed: 1,
    blob: data,
    iv,
  };
}

export async function openGroupRow(row: SealableGroup): Promise<SealableGroup> {
  if (!row.sealed || !row.blob || !row.iv || !dataKey) return row;
  try {
    const p = await openJson<{
      name: string;
      picture?: string;
      members: string[];
      admins: string[];
      creator: string;
      topics: string[];
      name_at: number;
      control_at?: number;
    }>(row.blob, row.iv);
    return {
      ...row,
      name: p.name,
      picture: p.picture,
      members: p.members,
      admins: p.admins,
      creator: p.creator,
      topics: p.topics,
      name_at: p.name_at,
      control_at: p.control_at,
      sealed: 0,
      blob: undefined,
      iv: undefined,
    };
  } catch {
    return row;
  }
}

/** Première ouverture après maj : chiffre l’existant encore en clair (dont médias + invitations v2). */
export async function migratePlainDataToSealed(): Promise<void> {
  if (!dataKey) return;
  const v1Done = await getMeta(FLAG, false);
  const v2Done = await getMeta(FLAG_V2, false);
  if (v1Done && v2Done) return;

  const msgs = await db.direct_messages.toArray().catch(() => []);
  for (const m of msgs as SealableMsg[]) {
    if (m.sealed === 1 && !m.media) continue;
    await db.direct_messages.put((await sealMessageRow(m)) as never);
  }

  if (!v1Done) {
    const groups = await db.groups.toArray().catch(() => []);
    for (const g of groups as SealableGroup[]) {
      if (g.sealed === 1) continue;
      await db.groups.put((await sealGroupRow(g)) as never);
    }

    for (const key of SENSITIVE_META) {
      const cur = await getMeta<unknown>(key, null);
      if (cur == null) continue;
      if (typeof cur === 'object' && cur && (cur as { s?: number }).s === 1) continue;
      await setSealedMeta(key, cur);
    }

    // Migrer l’ancien pin.duress-hash exposé → paire de gardes indistincte (bruit aléatoire).
    const legacy = await getMeta<string | null>('pin.duress-hash', null);
    if (legacy) {
      const noise = bytesToHex(randomBytes(32));
      await setMeta('pin.guards', Math.random() < 0.5 ? [legacy, noise] : [noise, legacy]);
      await setMeta('pin.duress-hash', null);
    }
  }

  // Invitations : remplacer les anciennes lignes (en clair ou clé tronquée « … ») par clé hachée h:<sha256>.
  const invites = await db.invites.toArray().catch(() => []);
  for (const inv of invites) {
    const raw = inv as {
      secret: string;
      gid: string;
      name: string;
      createdBy: string;
      createdAt: number;
      revoked: number;
      sealed?: number;
      blob?: ArrayBuffer;
      iv?: ArrayBuffer;
    };
    if (raw.sealed === 1 && raw.secret.startsWith('h:')) continue;
    const oldKey = raw.secret;
    const plain = raw.sealed === 1 ? await openInviteRow(raw) : raw;
    if (!plain.secret || plain.secret.endsWith('…')) continue;
    const sealed = await sealInviteRow(plain);
    await db.invites.put(sealed as never);
    if (oldKey !== sealed.secret) await db.invites.delete(oldKey).catch(() => {});
  }

  await setMeta(FLAG, true);
  await setMeta(FLAG_V2, true);
}

export async function sealInviteRow(row: {
  secret: string;
  gid: string;
  name: string;
  createdBy: string;
  createdAt: number;
  revoked: number;
  sealed?: number;
  blob?: ArrayBuffer;
  iv?: ArrayBuffer;
}): Promise<typeof row> {
  if (!dataKey || (row.sealed === 1 && row.secret.startsWith('h:'))) return row;
  const key = await inviteStorageKey(row.secret);
  const { data, iv } = await sealJson({ name: row.name, createdBy: row.createdBy, secret: row.secret });
  return {
    ...row,
    name: '',
    createdBy: '',
    secret: key,
    sealed: 1,
    blob: data,
    iv,
  };
}

export async function openInviteRow<T extends {
  secret: string;
  name: string;
  createdBy: string;
  sealed?: number;
  blob?: ArrayBuffer;
  iv?: ArrayBuffer;
}>(row: T): Promise<T> {
  if (row.sealed !== 1 || !row.blob || !row.iv || !dataKey) return row;
  try {
    const p = await openJson<{ name: string; createdBy: string; secret: string }>(row.blob, row.iv);
    return { ...row, name: p.name, createdBy: p.createdBy, secret: p.secret, sealed: 0, blob: undefined, iv: undefined };
  } catch {
    return row;
  }
}
