/**
 * Groupes (discussions à plusieurs) — §5.2 du protocole (extension locale au-dessus du NIP-17
 * pur décrit en §5.1) : chaque groupe créé par l'appli garde un identifiant logique stable
 * (`gid`), indépendant de l'ensemble de ses membres. Changer les membres change, en coulisses,
 * l'ensemble de clés NIP-17 utilisé pour le chiffrement — mais le fil affiché à l'écran
 * (`GROUP_PREFIX + gid`) ne change jamais : ni recréation visible, ni perte d'historique pour
 * les membres qui restent. Rien de tout cela n'est négocié par un serveur : c'est une
 * convention suivie par les appareils des membres, toujours chiffrée de bout en bout.
 *
 * Les admins sont une confiance *locale* : rien n'empêche cryptographiquement un membre non
 * admin d'émettre un message de contrôle, mais chaque appareil ignore les changements de
 * membres/admins qui ne viennent pas d'un admin déjà connu.
 *
 * Premier contact (add-member alors qu'on ne connaît pas encore le gid) :
 *  - contact suivi → accepté d'office ;
 *  - sinon → invitation en attente (accepter / refuser), pour éviter qu'un inconnu
 *    forge un faux groupe avec de vraies clés comme « membres ».
 */
import { create } from 'zustand';
import { getPublicKey } from 'nostr-tools/pure';
import { getSecretKey } from '@/core/crypto/vault';
import { db } from '@/core/storage/dexie-db';
import { GROUP_PREFIX } from '@/core/chat/protocol';
import { encodeInvite, randomInviteSecret } from '@/core/chat/invite';
import type { InviteRow } from '@/core/storage/dexie-db';

const MAX_MEMBERS = 64;
const PUBKEY_RE = /^[0-9a-f]{64}$/i;
const PENDING_KEY = 'group.pending';

export interface GroupInfo {
  /** Clé de fil stable (aussi la clé de ce Record) : `g:` + gid. */
  key: string;
  gid: string;
  name: string;
  /** Photo de profil du groupe (data URL compressée ou URL https). */
  picture?: string;
  /** Membres actuels, hors moi-même. */
  members: string[];
  /** Admins actuels (pubkeys), moi compris si j'en suis un. */
  admins: string[];
  creator: string;
  /** Sujets connus (fils façon forum) — simple liste de noms. */
  topics: string[];
  created_at: number;
  name_at: number;
  /** Horodatage du dernier contrôle appliqué (ignore les plus anciens au resync). */
  control_at: number;
}

/** Invitation reçue (premier add-member d'un non-suivi) — pas encore un groupe actif. */
export interface PendingGroupInvite {
  gid: string;
  name: string;
  picture?: string;
  members: string[];
  sender: string;
  at: number;
}

interface GroupsState {
  groups: Record<string, GroupInfo>;
  pending: Record<string, PendingGroupInvite>;
  hydrate: () => Promise<void>;
  reset: () => void;
  /** Crée un groupe localement (écriture locale uniquement, rien n'est envoyé ici). */
  createGroup: (name: string, members: string[], picture?: string) => string;
  /** Met à jour la photo de profil du groupe localement. */
  setPicture: (key: string, picture: string) => void;
  /** Un tag `subject` vu sur une rumeur de ce groupe : le dernier vu gagne, peu importe le type. */
  noteSubject: (key: string, subject: string, at: number) => void;
  /**
   * Message de contrôle reçu. `trusted` = l'expéditeur est suivi (ou moi) → premier contact auto.
   * Sinon le premier contact devient une invitation `pending`.
   */
  applyControl: (sender: string, control: IncomingControl, at: number, trusted: boolean) => boolean;
  acceptPending: (gid: string) => boolean;
  declinePending: (gid: string) => void;
  isAdmin: (key: string, pubkey?: string) => boolean;
  /** Expéditeur autorisé à poster dans ce fil (membre ou admin). */
  isMember: (key: string, pubkey: string) => boolean;
  addTopic: (key: string, topic: string) => void;
  /** Quitte le groupe sur cet appareil (purement local : personne n'en est notifié). */
  forget: (key: string) => Promise<void>;
}

const me = () => getPublicKey(getSecretKey());
export const isGroupKey = (key: string): boolean => key.startsWith(GROUP_PREFIX);
export const keyOfGid = (gid: string): string => GROUP_PREFIX + gid;

/** Liste affichée / réseau : moi + membres + admins + créateur (dédupe, minuscules). */
export function rosterOf(group: Pick<GroupInfo, 'members' | 'admins' | 'creator'>, self: string): string[] {
  const selfLc = self.toLowerCase();
  return [
    ...new Set(
      [selfLc, ...group.members, ...group.admins, group.creator]
        .map((m) => String(m).toLowerCase())
        .filter((m) => PUBKEY_RE.test(m)),
    ),
  ];
}

/** Destinataires d’un contrôle = roster sans moi. */
export function othersOf(group: Pick<GroupInfo, 'members' | 'admins' | 'creator'>, self?: string): string[] {
  const selfLc = (self ?? me()).toLowerCase();
  return rosterOf(group, selfLc).filter((m) => m !== selfLc);
}

/** Répare une entrée locale où le créateur/admin avait disparu de `members`. */
export function healRoster(group: GroupInfo, self: string): GroupInfo {
  const selfLc = self.toLowerCase();
  const members = rosterOf(group, selfLc).filter((m) => m !== selfLc);
  const same =
    members.length === group.members.length && members.every((m, i) => m === group.members[i]?.toLowerCase());
  if (same) return group;
  return { ...group, members };
}

function randomGid(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface IncomingControl {
  action: string;
  gid: string;
  members?: string[];
  name?: string;
  picture?: string;
  pubkey?: string;
  topic?: string;
}

const GROUP_PIC_RE = /^data:image\/(jpeg|jpg|png|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/;

function cleanGroupPicture(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return '';
  if (s.length > 96_000) return undefined;
  // Uniquement data URL raster chiffrée E2E : interdit svg+xml (XSS) et https:// (pixel de tracking IP).
  if (GROUP_PIC_RE.test(s)) return s;
  return undefined;
}

/**
 * Logique pure (sans vault ni Dexie, donc testable hors ligne) : que devient le groupe `cur`
 * (ou rien, si on ne le connaît pas encore) après ce message de contrôle reçu de `sender` ?
 * `self` est ma propre pubkey, pour exclure « moi » de la liste de membres stockée.
 * Renvoie `null` si le message est ignoré (pas admin, trop ancien, action inconnue, etc.).
 * Renvoie `{ kind: 'pending', invite }` pour un premier contact non de confiance.
 */
export type ControlResult =
  | { kind: 'group'; info: GroupInfo }
  | { kind: 'pending'; invite: PendingGroupInvite }
  | { kind: 'left'; key: string }
  | null;

export function computeControlUpdate(
  cur: GroupInfo | undefined,
  self: string,
  sender: string,
  control: IncomingControl,
  at: number,
  trusted: boolean,
  nowS = Math.floor(Date.now() / 1000),
): ControlResult {
  // Audit L3 : refuser un horodatage futur (> 10 min) pour empêcher de figer control_at.
  if (!Number.isFinite(at) || at > nowS + 600) return null;
  if (control.action === 'add-member' || control.action === 'remove-member') {
    if (!control.members || !Array.isArray(control.members)) return null;
    const raw = [...new Set(control.members.map((m) => String(m).toLowerCase()))].filter((m) => PUBKEY_RE.test(m));
    if (!raw.length || raw.length > MAX_MEMBERS) return null;
    const senderLc = sender.toLowerCase();
    if (cur && at < cur.control_at) return null;
    if (cur && !cur.admins.some((a) => a.toLowerCase() === senderLc)) return null;

    const name = control.name?.trim().slice(0, 80);
    const picture = cleanGroupPicture(control.picture);
    const selfLc = self.toLowerCase();

    // On m'a retiré : le contrôle ne me liste plus → on quitte localement.
    if (control.action === 'remove-member' && cur && !raw.includes(selfLc)) {
      return { kind: 'left', key: cur.key };
    }

    // add-member / remove-member où je reste : je dois figurer dans la liste.
    if (!raw.includes(selfLc)) return null;

    if (!cur) {
      if (control.action !== 'add-member') return null;
      if (!trusted) {
        return {
          kind: 'pending',
          invite: { gid: control.gid, name: name || '?', ...(picture ? { picture } : {}), members: raw, sender: senderLc, at },
        };
      }
      return {
        kind: 'group',
        info: {
          key: keyOfGid(control.gid),
          gid: control.gid,
          name: name || '?',
          ...(picture ? { picture } : {}),
          members: raw.filter((m) => m !== selfLc),
          admins: [senderLc],
          creator: senderLc,
          topics: [],
          created_at: at,
          name_at: at,
          control_at: at,
        },
      };
    }

    // add-member = union (un roster incomplet ne doit plus effacer le créateur / un membre).
    // remove-member = la liste fait foi (retrait explicite).
    let members: string[];
    if (control.action === 'add-member') {
      members = [...new Set([...cur.members.map((m) => m.toLowerCase()), ...raw])].filter((m) => m !== selfLc);
    } else {
      members = raw.filter((m) => m !== selfLc);
    }

    const removed = cur.members.filter((m) => !members.includes(m.toLowerCase()));
    // Ne retirer un admin que s'il a vraiment disparu du roster (remove-member).
    const admins = cur.admins
      .map((a) => a.toLowerCase())
      .filter((a) => !removed.some((r) => r.toLowerCase() === a));
    const nextAdmins = admins.length ? admins : [senderLc];
    // Sur add-member : garder créateur + admins visibles même si un roster est incomplet.
    // Sur remove-member (audit L3) : ne pas réinjecter un créateur explicitement retiré.
    const keepCreator = control.action === 'add-member' ? [cur.creator.toLowerCase()] : [];
    const withAdmins = [...new Set([...members, ...nextAdmins, ...keepCreator])].filter((m) => m !== selfLc);
    return {
      kind: 'group',
      info: {
        ...cur,
        members: withAdmins,
        admins: nextAdmins,
        name: name || cur.name,
        picture: picture !== undefined ? (picture || undefined) : cur.picture,
        name_at: name ? at : cur.name_at,
        control_at: at,
      },
    };
  }

  if (control.action === 'set-admin' || control.action === 'unset-admin') {
    const pk = control.pubkey?.toLowerCase() ?? '';
    if (!cur || !PUBKEY_RE.test(pk)) return null;
    if (at < cur.control_at) return null;
    const senderLc = sender.toLowerCase();
    if (!cur.admins.some((a) => a.toLowerCase() === senderLc)) return null;
    const admins =
      control.action === 'set-admin'
        ? [...new Set([...cur.admins.map((a) => a.toLowerCase()), pk])]
        : cur.admins.map((a) => a.toLowerCase()).filter((a) => a !== pk);
    if (!admins.length) return null;
    return { kind: 'group', info: { ...cur, admins, control_at: at } };
  }

  if (control.action === 'create-topic') {
    if (!cur || !control.topic) return null;
    if (at < cur.control_at) return null;
    if (!cur.admins.some((a) => a.toLowerCase() === sender.toLowerCase())) return null;
    const topic = control.topic.trim().slice(0, 40);
    if (!topic || cur.topics.includes(topic)) return null;
    return { kind: 'group', info: { ...cur, topics: [...cur.topics, topic], control_at: at } };
  }

  if (control.action === 'set-picture') {
    if (!cur) return null;
    if (at < cur.control_at) return null;
    if (!cur.admins.some((a) => a.toLowerCase() === sender.toLowerCase())) return null;
    const picture = cleanGroupPicture(control.picture);
    if (picture === undefined) return null;
    return { kind: 'group', info: { ...cur, picture: picture || undefined, control_at: at } };
  }

  return null;
}

function put(info: GroupInfo): void {
  void import('@/core/crypto/data-seal')
    .then(async ({ sealGroupRow, hasDataKey }) => {
      const row = {
        id: info.key,
        gid: info.gid,
        name: info.name,
        picture: info.picture,
        members: info.members,
        admins: info.admins,
        creator: info.creator,
        topics: info.topics,
        created_at: info.created_at,
        name_at: info.name_at,
        control_at: info.control_at,
      };
      const out = hasDataKey() ? await sealGroupRow(row) : row;
      await db.groups.put(out as never);
    })
    .catch(() => {});
}

function persistPending(pending: Record<string, PendingGroupInvite>): void {
  void import('@/core/crypto/data-seal').then(({ setSealedMeta }) => setSealedMeta(PENDING_KEY, pending));
}

export const useGroups = create<GroupsState>((set, get) => ({
  groups: {},
  pending: {},

  hydrate: async () => {
    const { getSealedMeta, openGroupRow } = await import('@/core/crypto/data-seal');
    const [rows, pending] = await Promise.all([
      db.groups.toArray().catch(() => []),
      getSealedMeta<Record<string, PendingGroupInvite>>(PENDING_KEY, {}),
    ]);
    const groups: Record<string, GroupInfo> = {};
    const self = me().toLowerCase();
    for (const raw of rows) {
      const r = await openGroupRow(raw as never);
      const gid = r.gid || r.id.slice(GROUP_PREFIX.length);
      const base: GroupInfo = {
        key: r.id,
        gid,
        name: r.name,
        picture: r.picture,
        members: (r.members ?? []).map((m) => m.toLowerCase()),
        admins: (r.admins?.length ? r.admins : [r.creator || self]).map((a) => a.toLowerCase()),
        creator: (r.creator || self).toLowerCase(),
        topics: r.topics ?? [],
        created_at: r.created_at,
        name_at: r.name_at ?? r.created_at,
        control_at: r.control_at ?? r.created_at,
      };
      const healed = healRoster(base, self);
      groups[r.id] = healed;
      if (healed.members.join(',') !== base.members.join(',')) put(healed);
    }
    set({ groups, pending });
  },

  reset: () => set({ groups: {}, pending: {} }),

  createGroup: (name, members, picture) => {
    const self = me().toLowerCase();
    const clean = [...new Set(members.map((m) => String(m).toLowerCase()))]
      .filter((m) => m && m !== self && PUBKEY_RE.test(m))
      .slice(0, MAX_MEMBERS);
    const gid = randomGid();
    const key = keyOfGid(gid);
    const at = Math.floor(Date.now() / 1000);
    const pic = cleanGroupPicture(picture);
    const info: GroupInfo = {
      key,
      gid,
      name: name.trim().slice(0, 80) || '?',
      ...(pic ? { picture: pic } : {}),
      members: clean,
      admins: [self],
      creator: self,
      topics: [],
      created_at: at,
      name_at: at,
      control_at: at,
    };
    set((s) => ({ groups: { ...s.groups, [key]: info } }));
    put(info);
    return key;
  },

  setPicture: (key, picture) => {
    const cur = get().groups[key];
    const pic = cleanGroupPicture(picture);
    if (!cur || pic === undefined) return;
    const info: GroupInfo = { ...cur, picture: pic || undefined };
    set((s) => ({ groups: { ...s.groups, [key]: info } }));
    put(info);
  },

  noteSubject: (key, subject, at) => {
    const name = subject.trim().slice(0, 80);
    if (!name || !isGroupKey(key)) return;
    const cur = get().groups[key];
    if (cur) {
      if (cur.name_at > at) return;
      const info: GroupInfo = { ...cur, name, name_at: at };
      set((s) => ({ groups: { ...s.groups, [key]: info } }));
      put(info);
    }
  },

  isAdmin: (key, pubkey = me()) => {
    const g = get().groups[key];
    const pk = pubkey.toLowerCase();
    return !!g && g.admins.some((a) => a.toLowerCase() === pk);
  },

  isMember: (key, pubkey) => {
    const g = get().groups[key];
    if (!g) return false;
    const pk = pubkey.toLowerCase();
    return g.members.some((m) => m.toLowerCase() === pk) || g.admins.some((a) => a.toLowerCase() === pk);
  },

  applyControl: (sender, control, at, trusted) => {
    const key = keyOfGid(control.gid);
    const result = computeControlUpdate(get().groups[key], me(), sender, control, at, trusted);
    if (!result) return false;
    if (result.kind === 'pending') {
      // Audit L2 : ne jamais écraser une invitation déjà en attente pour ce gid (anti-hijack).
      if (get().pending[control.gid]) return false;
      const pending = { ...get().pending, [control.gid]: result.invite };
      set({ pending });
      persistPending(pending);
      return true;
    }
    if (result.kind === 'left') {
      void get().forget(result.key);
      return true;
    }
    const pending = { ...get().pending };
    if (pending[control.gid]) {
      delete pending[control.gid];
      persistPending(pending);
    }
    set((s) => ({ groups: { ...s.groups, [key]: result.info }, pending }));
    put(result.info);
    return true;
  },

  acceptPending: (gid) => {
    const inv = get().pending[gid];
    if (!inv) return false;
    const self = me().toLowerCase();
    const sender = inv.sender.toLowerCase();
    const raw = inv.members.map((m) => m.toLowerCase());
    // Toujours garder l’expéditeur (souvent le PC créateur) même si la liste pending était incomplète.
    const members = [...new Set([...raw, sender])].filter((m) => m !== self);
    const info: GroupInfo = {
      key: keyOfGid(gid),
      gid,
      name: inv.name,
      ...(inv.picture ? { picture: inv.picture } : {}),
      members,
      admins: [sender],
      creator: sender,
      topics: [],
      created_at: inv.at,
      name_at: inv.at,
      control_at: inv.at,
    };
    const pending = { ...get().pending };
    delete pending[gid];
    set((s) => ({ groups: { ...s.groups, [info.key]: info }, pending }));
    put(info);
    persistPending(pending);
    return true;
  },

  declinePending: (gid) => {
    const pending = { ...get().pending };
    if (!pending[gid]) return;
    delete pending[gid];
    set({ pending });
    persistPending(pending);
  },

  addTopic: (key, topic) => {
    const cur = get().groups[key];
    const name = topic.trim().slice(0, 40);
    if (!cur || !name || cur.topics.includes(name)) return;
    const info: GroupInfo = { ...cur, topics: [...cur.topics, name] };
    set((s) => ({ groups: { ...s.groups, [key]: info } }));
    put(info);
  },

  forget: async (key) => {
    const gid = get().groups[key]?.gid ?? key.slice(GROUP_PREFIX.length);
    set((s) => {
      const groups = { ...s.groups };
      delete groups[key];
      const pending = { ...s.pending };
      delete pending[gid];
      return { groups, pending };
    });
    await db.groups.delete(key).catch(() => {});
    const pending = { ...get().pending };
    delete pending[gid];
    persistPending(pending);
  },
}));

/** Crée un code d'invitation pour ce groupe (admin uniquement) et le retourne, prêt à partager. */
export async function createInvite(key: string): Promise<string | null> {
  const g = useGroups.getState().groups[key];
  if (!g || !useGroups.getState().isAdmin(key)) return null;
  const secret = randomInviteSecret();
  const plain: InviteRow = { secret, gid: g.gid, name: g.name, createdBy: me(), createdAt: Math.floor(Date.now() / 1000), revoked: 0 };
  const { sealInviteRow } = await import('@/core/crypto/data-seal');
  await db.invites.put((await sealInviteRow(plain)) as InviteRow).catch(() => {});
  return encodeInvite({ c: me(), gid: g.gid, n: g.name, s: secret });
}

export async function listInvites(gid: string): Promise<InviteRow[]> {
  const { openInviteRow } = await import('@/core/crypto/data-seal');
  const rows = await db.invites.where('gid').equals(gid).and((r) => !r.revoked).toArray().catch(() => []);
  const out: InviteRow[] = [];
  for (const r of rows) out.push(await openInviteRow(r as never));
  return out;
}

export async function revokeInvite(secret: string): Promise<void> {
  const { inviteStorageKey } = await import('@/core/crypto/data-seal');
  const hashed = await inviteStorageKey(secret);
  await Promise.all([
    db.invites.update(secret, { revoked: 1 }).catch(() => {}),
    hashed !== secret ? db.invites.update(hashed, { revoked: 1 }).catch(() => {}) : Promise.resolve(),
  ]);
}
