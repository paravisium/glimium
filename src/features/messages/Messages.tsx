import { useEffect, useMemo, useRef, useState } from 'react';
import { nip19 } from 'nostr-tools';
import { useApp } from '@/store/app';
import { effectivePrivacy, freshMedia, setVanishAnimator, useChat, type ChatMsg } from '@/store/chat';
import { setScreenCaptureAllowed } from '@/lib/ghost';
import { createInvite, isGroupKey, listInvites, revokeInvite, rosterOf, useGroups, type GroupInfo, type PendingGroupInvite } from '@/store/groups';
import { flushOrphanGroup } from '@/store/chat';
import { decodeInvite } from '@/core/chat/invite';
import type { InviteRow } from '@/core/storage/dexie-db';
import { Materialize, RevealImage } from '@/ui/materialize';
import { disintegrate } from '@/ui/disintegrate';
import { useStatus, statusLine } from '@/store/status';
import { displayName } from '@/lib/display';
import { Avatar } from '@/ui/avatar';
import { Icon } from '@/ui/icons';
import { relativeTime } from '@/lib/time';
import { t, lang } from '@/lib/i18n';
import { RichText } from '@/ui/rich-text';
import { useDiscret } from '@/store/discret';
import { conversationKey, estimateSentences, findHidden, formatStory, hideMessageParts, type HiddenFound } from '@/core/crypto/discret';
import { getSecretKey } from '@/core/crypto/vault';
import { armSounds } from '@/lib/sfx';
import { FX, REACTIONS, type Fx, type Ttl } from '@/core/chat/protocol';
import { FX_EMOJI, WINK_ART } from '@/ui/fx-layer';
import { toast } from '@/ui/toast';
import { SafeMedia } from '@/ui/safe-media';
import { ReportSheet } from '@/ui/report-sheet';
import { useCall } from '@/store/call';
import { formatVoiceTime, MAX_VOICE_MS, useVoiceRec, VoicePlayer } from '@/ui/voice';
import { Lightbox } from '@/ui/lightbox';
import { copyText, downloadMedia, firstUrl, hasActiveSelection } from '@/lib/clipboard';
import { encodeAvatar } from '@/lib/persona';

function parsePubkey(raw: string): string | null {
  const v = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase();
  if (v.startsWith('npub')) {
    try {
      const d = nip19.decode(v);
      if (d.type === 'npub') return d.data;
    } catch {
      return null;
    }
  }
  return null;
}

function preview(m?: ChatMsg): string {
  if (!m) return '';
  if (m.type === 'call') return m.text;
  if (m.type === 'effect' && m.fx) return `${FX_EMOJI[m.fx]} ${t(`fx.${m.fx}`)}`;
  if (m.type === 'media') return m.media?.mime.startsWith('image/') ? '📷 Photo' : m.media?.mime.startsWith('audio/') ? t('chat.voice.preview') : `📎 ${m.media?.name || 'Fichier'}`;
  return m.text;
}

/** Pastille ronde pour un groupe (photo choisie par un admin, ou icône par défaut). */
function GroupAvatar({ size = 36, picture, name }: { size?: number; picture?: string; name?: string }) {
  if (picture) {
    return (
      <img
        src={picture}
        alt={name || 'Groupe'}
        className="group-avatar shrink-0 rounded-full bg-panel object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  const iconClass = size >= 56 ? 'h-8 w-8' : size >= 44 ? 'h-6 w-6' : 'h-5 w-5';
  return (
    <span
      className="group-avatar flex shrink-0 items-center justify-center rounded-full bg-panel"
      style={{ width: size, height: size }}
    >
      <Icon name="users" className={`${iconClass} text-brass`} />
    </span>
  );
}

const VANISH_NEXT: Record<number, Ttl> = { 0: 60, 60: 300, 300: 0 };

type Row =
  | { kind: 'dm'; key: string; pubkey: string; last?: ChatMsg; followed: boolean }
  | { kind: 'group'; key: string; group: GroupInfo; last?: ChatMsg };

export type MessagesScope = 'dm' | 'group';

/** Liste Messages (DM) ou Groupes selon `scope` — même conversation ouverte ensuite. */
export function Messages({ scope = 'dm' }: { scope?: MessagesScope }) {
  const threads = useChat((s) => s.threads);
  const typing = useChat((s) => s.typing);
  const blocked = useChat((s) => s.blocked);
  const profiles = useApp((s) => s.profiles);
  const follows = useApp((s) => s.follows);
  const dmPeer = useApp((s) => s.dmPeer);
  const setDmPeer = useApp((s) => s.setDmPeer);
  const self = useApp((s) => s.pubkey);
  const groups = useGroups((s) => s.groups);
  const pending = useGroups((s) => s.pending);
  const acceptPending = useGroups((s) => s.acceptPending);
  const declinePending = useGroups((s) => s.declinePending);
  const statuses = useStatus((s) => s.byPubkey);
  const fetchStatus = useStatus((s) => s.fetch);
  const [q, setQ] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const isGroups = scope === 'group';
  const pendingList = useMemo(() => (isGroups ? Object.values(pending) : []), [isGroups, pending]);

  const rows = useMemo<Row[]>(() => {
    const query = q.trim().toLowerCase();
    const pasted = parsePubkey(q);
    const followSet = new Set(follows);
    const dmRows: Row[] = [];
    const seen = new Set<string>();
    const push = (pubkey: string, followed: boolean) => {
      if (!pubkey || pubkey === self || seen.has(pubkey) || blocked[pubkey]) return;
      seen.add(pubkey);
      const msgs = threads[pubkey] ?? [];
      dmRows.push({ kind: 'dm', key: pubkey, pubkey, last: msgs[msgs.length - 1], followed });
    };
    if (!isGroups) {
      if (pasted) push(pasted, followSet.has(pasted));
      for (const p of Object.keys(threads)) if (!isGroupKey(p) && threads[p]?.length) push(p, followSet.has(p));
    }
    const groupRows: Row[] = isGroups
      ? Object.values(groups).map((g) => {
          const key = g.key;
          const msgs = threads[key] ?? [];
          return { kind: 'group' as const, key, group: g, last: msgs[msgs.length - 1] };
        })
      : [];
    const all = [...dmRows, ...groupRows];
    const filtered = query
      ? all.filter((r) => {
          if (r.kind === 'dm') {
            if (r.pubkey === pasted) return true;
            const name = displayName(profiles[r.pubkey], r.pubkey).toLowerCase();
            return name.includes(query) || r.pubkey.startsWith(query) || preview(r.last).toLowerCase().includes(query);
          }
          return r.group.name.toLowerCase().includes(query) || preview(r.last).toLowerCase().includes(query);
        })
      : all;
    filtered.sort((a, b) => (b.last?.created_at ?? (b.kind === 'group' ? b.group.created_at : 0)) - (a.last?.created_at ?? (a.kind === 'group' ? a.group.created_at : 0)));
    return filtered.slice(0, 60);
  }, [follows, threads, groups, profiles, q, self, blocked, isGroups]);

  useEffect(() => {
    void fetchStatus(rows.filter((r): r is Row & { kind: 'dm' } => r.kind === 'dm').map((r) => r.pubkey));
  }, [rows, fetchStatus]);

  const activePeer = dmPeer && (isGroups ? isGroupKey(dmPeer) : !isGroupKey(dmPeer)) ? dmPeer : null;
  if (activePeer) return <Conversation peer={activePeer} onBack={() => setDmPeer(null)} />;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line px-5 py-3 max-[700px]:px-4">
        <div className="flex items-center gap-2">
          <div className="search flex-1">
            <Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('chat.search.label')} placeholder={t('chat.search')} />
            {q ? (
              <button type="button" onClick={() => setQ('')} aria-label={t('chat.clear')} className="clear icon-btn">
                <Icon name="close" className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          {isGroups ? (
            <>
              <button type="button" onClick={() => setShowJoin(true)} aria-label={t('group.join.title')} title={t('group.join.title')} className="icon-btn">
                <Icon name="qr" className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => setShowCreate(true)} aria-label={t('group.new')} title={t('group.new')} className="icon-btn">
                <Icon name="user-plus" className="h-5 w-5" />
              </button>
            </>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pendingList.map((inv) => (
          <PendingInviteRow
            key={inv.gid}
            invite={inv}
            name={displayName(profiles[inv.sender], inv.sender)}
            onAccept={() => {
              if (acceptPending(inv.gid)) {
                flushOrphanGroup(`g:${inv.gid}`);
                setDmPeer(`g:${inv.gid}`);
              }
            }}
            onDecline={() => declinePending(inv.gid)}
          />
        ))}
        {rows.length === 0 && pendingList.length === 0 ? (
          <div className="empty">
            <Icon name={isGroups ? 'users' : 'lock'} className="h-12 w-12 text-brass" />
            <h2>{t(isGroups ? 'tab.groups.empty.title' : 'chat.empty.title')}</h2>
            <p>{t(isGroups ? 'tab.groups.empty.body' : 'chat.empty.body')}</p>
            {isGroups ? (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" className="btn btn-light btn-sm" onClick={() => setShowCreate(true)}>
                  {t('group.new')}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowJoin(true)}>
                  {t('group.join.title')}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          rows.map((r) =>
            r.kind === 'group' ? (
              <GroupRow
                key={r.key}
                row={r}
                isTyping={Date.now() - (typing[r.key] ?? 0) < 6000}
                unread={(threads[r.key] ?? []).filter((m) => !m.mine && !m.viewed && m.type !== 'effect').length}
                onOpen={() => setDmPeer(r.key)}
              />
            ) : (
              <DmRow key={r.key} row={r} name={displayName(profiles[r.pubkey], r.pubkey)} profile={profiles[r.pubkey]} mood={statusLine(statuses[r.pubkey])} isTyping={Date.now() - (typing[r.pubkey] ?? 0) < 6000} unread={(threads[r.pubkey] ?? []).filter((m) => !m.mine && !m.viewed && m.type !== 'effect').length} onOpen={() => setDmPeer(r.pubkey)} />
            ),
          )
        )}
      </div>
      {showCreate ? (
        <CreateGroupSheet
          onClose={() => setShowCreate(false)}
          onCreated={(key) => {
            setShowCreate(false);
            setDmPeer(key);
          }}
        />
      ) : null}
      {showJoin ? <JoinGroupSheet onClose={() => setShowJoin(false)} onJoined={() => setShowJoin(false)} /> : null}
    </div>
  );
}

function PendingInviteRow({
  invite,
  name,
  onAccept,
  onDecline,
}: {
  invite: PendingGroupInvite;
  name: string;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="person-row pending-invite" style={{ cursor: 'default' }}>
      <GroupAvatar size={48} picture={invite.picture} name={invite.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-bold">{invite.name}</span>
        <span className="status-line block truncate">{t('group.pending.from', { name })}</span>
        <span className="block text-[12px] text-mute">{t('group.pending.hint')}</span>
        <span className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn btn-light btn-sm" onClick={onAccept}>
            {t('group.pending.accept')}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDecline}>
            {t('group.pending.decline')}
          </button>
        </span>
      </span>
    </div>
  );
}

function DmRow({
  row, name, profile, mood, isTyping, unread, onOpen,
}: {
  row: Row & { kind: 'dm' };
  name: string;
  profile?: { picture?: string; bot?: boolean };
  mood: string;
  isTyping: boolean;
  unread: number;
  onOpen: () => void;
}) {
  return (
    <button type="button" onClick={onOpen} className="person-row">
      <Avatar pubkey={row.pubkey} picture={profile?.picture} name={name} size={48} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[16px] font-bold">{name}</span>
            {profile?.bot ? <span className="bot-badge">🤖</span> : null}
          </span>
          {row.last ? <span className="shrink-0 text-[13px] text-mute">{relativeTime(row.last.created_at)}</span> : null}
        </span>
        {mood ? <span className="status-line block truncate">{mood}</span> : null}
        <span className={`block truncate text-[14px] ${isTyping ? 'text-brass' : 'text-mute'} ${unread ? 'font-bold text-ink' : ''}`}>
          {isTyping ? t('chat.typing') : preview(row.last) || (row.followed ? t('chat.followed') : t('chat.new'))}
        </span>
      </span>
      {unread ? <span className="unread-dot" aria-label={`${unread}`}>{unread}</span> : null}
    </button>
  );
}

function GroupRow({
  row, isTyping, unread, onOpen,
}: {
  row: Row & { kind: 'group' };
  isTyping: boolean;
  unread: number;
  onOpen: () => void;
}) {
  const profiles = useApp((s) => s.profiles);
  const last = row.last;
  const lastName = last && !last.mine ? displayName(profiles[last.from], last.from) : null;
  return (
    <button type="button" onClick={onOpen} className="person-row">
      <GroupAvatar size={48} picture={row.group.picture} name={row.group.name} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[16px] font-bold">{row.group.name}</span>
            <Icon name="users" className="h-3.5 w-3.5 text-mute" />
          </span>
          {last ? <span className="shrink-0 text-[13px] text-mute">{relativeTime(last.created_at)}</span> : null}
        </span>
        <span className={`block truncate text-[14px] ${isTyping ? 'text-brass' : 'text-mute'} ${unread ? 'font-bold text-ink' : ''}`}>
          {isTyping ? t('chat.typing') : last ? `${last.mine ? t('note.you') : lastName}: ${preview(last)}` : t('group.empty.row', { n: rosterOf(row.group, useApp.getState().pubkey ?? '').length })}
        </span>
      </span>
      {unread ? <span className="unread-dot" aria-label={`${unread}`}>{unread}</span> : null}
    </button>
  );
}

function CreateGroupSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (key: string) => void }) {
  const profiles = useApp((s) => s.profiles);
  const follows = useApp((s) => s.follows);
  const threads = useChat((s) => s.threads);
  const self = useApp((s) => s.pubkey);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [picture, setPicture] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const picRef = useRef<HTMLInputElement>(null);

  const candidates = useMemo(() => {
    const set = new Set<string>(follows);
    for (const p of Object.keys(threads)) if (!isGroupKey(p) && threads[p]?.length) set.add(p);
    set.delete(self ?? '');
    const pasted = parsePubkey(q);
    const list = [...set];
    const query = q.trim().toLowerCase();
    const filtered = query
      ? list.filter((p) => p === pasted || displayName(profiles[p], p).toLowerCase().includes(query) || p.startsWith(query))
      : list;
    if (pasted && !filtered.includes(pasted)) filtered.unshift(pasted);
    return filtered.slice(0, 80);
  }, [follows, threads, profiles, q, self]);

  function toggle(pubkey: string) {
    setPicked((cur) => (cur.includes(pubkey) ? cur.filter((p) => p !== pubkey) : [...cur, pubkey]));
  }

  async function create() {
    if (busy || picked.length < 2 || !name.trim()) return;
    setBusy(true);
    try {
      // chat.createGroup = écriture locale + annonce add-member à chaque membre (sinon ils ne voient rien)
      const key = await useChat.getState().createGroup(name, picked, picture);
      toast(t('group.created'));
      onCreated(key);
    } catch {
      toast(t('group.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat-menu" role="dialog" aria-label={t('group.new.title')}>
      <div className="chat-confirm">
        <strong>{t('group.new.title')}</strong>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => picRef.current?.click()}
            className="relative shrink-0 rounded-full"
            aria-label="Choisir une photo de groupe"
            title="Choisir une photo de groupe"
          >
            <GroupAvatar size={56} picture={picture} name={name} />
            <span className="absolute right-0 bottom-0 grid h-6 w-6 place-items-center rounded-full bg-brass text-on-brass ring-2 ring-panel">
              <Icon name="cam" className="h-3.5 w-3.5" />
            </span>
          </button>
          <input
            ref={picRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void encodeAvatar(f, 160)
                .then(setPicture)
                .catch(() => toast('Photo illisible'));
            }}
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('group.name.placeholder')}
            aria-label={t('group.name.placeholder')}
            maxLength={80}
            className="field flex-1"
          />
        </div>
        <p className="status-line">{t('group.members.hint')}</p>
        <div className="search">
          <Icon name="search" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('group.search.placeholder')} aria-label={t('group.search.placeholder')} />
        </div>
        <div className="group-pick-list">
          {candidates.length === 0 ? (
            <p className="status-line">{t('group.empty')}</p>
          ) : (
            candidates.map((p) => {
              const isSelf = p === self;
              const checked = picked.includes(p);
              return (
                <button
                  type="button"
                  key={p}
                  disabled={isSelf}
                  onClick={() => toggle(p)}
                  className={`group-pick-row ${checked ? 'picked' : ''}`}
                  aria-pressed={checked}
                >
                  <Avatar pubkey={p} picture={profiles[p]?.picture} name={displayName(profiles[p], p)} size={32} />
                  <span className="min-w-0 flex-1 truncate text-left text-[15px]">{displayName(profiles[p], p)}</span>
                  {checked ? <Icon name="check" className="h-4 w-4 text-brass" /> : null}
                </button>
              );
            })
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            {t('chat.cancel')}
          </button>
          <button type="button" className="btn btn-light btn-sm" disabled={busy || picked.length < 2 || !name.trim()} onClick={() => void create()}>
            {busy ? t('group.creating') : t('group.create')}
          </button>
        </div>
      </div>
    </div>
  );
}

function GroupInfoSheet({ group, onClose, onLeft }: { group?: GroupInfo; onClose: () => void; onLeft: () => void }) {
  const profiles = useApp((s) => s.profiles);
  const follows = useApp((s) => s.follows);
  const threads = useChat((s) => s.threads);
  const self = useApp((s) => s.pubkey) ?? '';
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addQ, setAddQ] = useState('');
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [newInvite, setNewInvite] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picRef = useRef<HTMLInputElement>(null);
  const amAdmin = group ? useGroups.getState().isAdmin(group.key, self) : false;
  const members = group ? rosterOf(group, self) : [];

  useEffect(() => {
    if (!group || !amAdmin) return;
    void listInvites(group.gid).then(setInvites);
    // Republie le roster : répare le 6a/etc. où le PC créateur avait disparu de la liste.
    void useChat.getState().announceRoster(group.key);
  }, [group?.gid, amAdmin, group?.key]);

  const addCandidates = useMemo(() => {
    if (!group) return [];
    const already = new Set(rosterOf(group, self));
    const set = new Set<string>(follows);
    for (const p of Object.keys(threads)) if (!isGroupKey(p) && threads[p]?.length) set.add(p);
    const pasted = parsePubkey(addQ);
    const list = [...set].filter((p) => !already.has(p));
    const query = addQ.trim().toLowerCase();
    const filtered = query
      ? list.filter((p) => p === pasted || displayName(profiles[p], p).toLowerCase().includes(query) || p.startsWith(query))
      : list;
    if (pasted && !already.has(pasted) && !filtered.includes(pasted)) filtered.unshift(pasted);
    return filtered.slice(0, 40);
  }, [group, follows, threads, profiles, addQ, self]);

  return (
    <div className="chat-menu" role="dialog" aria-label={t('group.info.title')}>
      <div className="chat-confirm group-info-sheet">
        <div className="flex flex-col items-center gap-2">
          {amAdmin && group ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => picRef.current?.click()}
                className="relative rounded-full"
                aria-label="Changer la photo du groupe"
                title="Changer la photo du groupe"
              >
                <GroupAvatar size={72} picture={group.picture} name={group.name} />
                <span className="absolute right-0 bottom-0 grid h-7 w-7 place-items-center rounded-full bg-brass text-on-brass ring-2 ring-panel">
                  <Icon name="cam" className="h-3.5 w-3.5" />
                </span>
              </button>
              <input
                ref={picRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f || !group) return;
                  setBusy(true);
                  void encodeAvatar(f, 160)
                    .then((pic) => useChat.getState().setGroupPicture(group.key, pic))
                    .then(() => toast('Photo du groupe mise à jour'))
                    .catch(() => toast('Impossible de changer la photo'))
                    .finally(() => setBusy(false));
                }}
              />
            </>
          ) : (
            <GroupAvatar size={72} picture={group?.picture} name={group?.name} />
          )}
          <strong>{group?.name || t('group.untitled')}</strong>
          <p className="status-line">{t('group.memberCount', { n: members.length })}</p>
        </div>

        <div className="group-pick-list">
          {members.map((p) => {
            const isAdminP = !!group?.admins.some((a) => a.toLowerCase() === p.toLowerCase());
            return (
              <div key={p} className="group-pick-row">
                <Avatar pubkey={p} picture={profiles[p]?.picture} name={displayName(profiles[p], p)} size={32} />
                <span className="min-w-0 flex-1 truncate text-left text-[15px]">
                  {p === self.toLowerCase() || p === self ? t('note.you') : displayName(profiles[p], p)}
                  {isAdminP ? <span className="admin-badge">{t('group.admin')}</span> : null}
                </span>
                {amAdmin && p.toLowerCase() !== self.toLowerCase() ? (
                  <span className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      className="icon-btn"
                      title={isAdminP ? t('group.demote') : t('group.promote')}
                      aria-label={isAdminP ? t('group.demote') : t('group.promote')}
                      onClick={() => void useChat.getState().setAdmin(group!.key, p, !isAdminP)}
                    >
                      <span aria-hidden>{isAdminP ? '👑' : '🫡'}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('group.remove')}
                      aria-label={t('group.remove')}
                      onClick={() => void useChat.getState().removeMember(group!.key, p)}
                    >
                      <Icon name="close" className="h-4 w-4" />
                    </button>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>

        {amAdmin ? (
          adding ? (
            <div className="group-add-member">
              <div className="search">
                <Icon name="search" />
                <input value={addQ} onChange={(e) => setAddQ(e.target.value)} placeholder={t('group.search.placeholder')} aria-label={t('group.search.placeholder')} autoFocus />
              </div>
              <div className="group-pick-list">
                {addCandidates.length === 0 ? (
                  <p className="status-line">{t('group.empty')}</p>
                ) : (
                  addCandidates.map((p) => (
                    <button
                      type="button"
                      key={p}
                      className="group-pick-row"
                      onClick={() => {
                        void useChat.getState().addMember(group!.key, p);
                        setAdding(false);
                        setAddQ('');
                      }}
                    >
                      <Avatar pubkey={p} picture={profiles[p]?.picture} name={displayName(profiles[p], p)} size={32} />
                      <span className="min-w-0 flex-1 truncate text-left text-[15px]">{displayName(profiles[p], p)}</span>
                    </button>
                  ))
                )}
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setAdding(false); setAddQ(''); }}>
                {t('chat.cancel')}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-light btn-sm" onClick={() => setAdding(true)}>
              {t('group.addMember')}
            </button>
          )
        ) : null}

        {amAdmin ? (
          <div className="group-invites">
            <p className="status-line">{t('group.invite.hint')}</p>
            {invites.map((inv) => (
              <div key={inv.secret} className="group-invite-row">
                <span className="min-w-0 flex-1 truncate text-[13px] text-mute">GLM1-…{inv.secret.slice(-6)}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`GLM1-${inv.secret}`).catch(() => {});
                    toast(t('group.invite.copied'));
                  }}
                >
                  {t('group.invite.copy')}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => void revokeInvite(inv.secret).then(() => group && listInvites(group.gid).then(setInvites))}
                >
                  {t('group.invite.revoke')}
                </button>
              </div>
            ))}
            {newInvite ? (
              <div className="group-invite-row">
                <span className="min-w-0 flex-1 truncate text-[13px]">{newInvite}</span>
                <button
                  type="button"
                  className="btn btn-light btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(newInvite).catch(() => {});
                    toast(t('group.invite.copied'));
                  }}
                >
                  {t('group.invite.copy')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-light btn-sm"
                disabled={busy}
                onClick={async () => {
                  if (!group) return;
                  setBusy(true);
                  const code = await createInvite(group.key);
                  setBusy(false);
                  if (code) {
                    setNewInvite(code);
                    void listInvites(group.gid).then(setInvites);
                  } else toast(t('group.failed'));
                }}
              >
                {t('group.invite.create')}
              </button>
            )}
          </div>
        ) : null}

        {confirmLeave ? (
          <>
            <p>{t('group.leave.body')}</p>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmLeave(false)}>
                {t('chat.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  if (!group) return;
                  void useChat.getState().clearConversation(group.key).then(() => useGroups.getState().forget(group.key)).then(() => toast(t('group.left')));
                  onLeft();
                }}
              >
                {t('chat.confirm')}
              </button>
            </div>
          </>
        ) : (
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              {t('chat.confirm')}
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmLeave(true)}>
              {t('group.leave')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function JoinGroupSheet({ onClose, onJoined }: { onClose: () => void; onJoined: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const payload = useMemo(() => decodeInvite(code), [code]);

  async function join() {
    if (!payload || busy) return;
    setBusy(true);
    try {
      await useChat.getState().joinViaInvite(payload);
      toast(t('group.join.sent'));
      onJoined();
    } catch {
      toast(t('group.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat-menu" role="dialog" aria-label={t('group.join.title')}>
      <div className="chat-confirm">
        <strong>{t('group.join.title')}</strong>
        <p className="status-line">{t('group.join.hint')}</p>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={t('group.join.placeholder')}
          aria-label={t('group.join.placeholder')}
          className="field"
          autoFocus
        />
        {payload ? <p className="status-line">{t('group.join.preview', { name: payload.n })}</p> : null}
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            {t('chat.cancel')}
          </button>
          <button type="button" className="btn btn-light btn-sm" disabled={!payload || busy} onClick={() => void join()}>
            {busy ? t('group.join.sending') : t('group.join.action')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Conversation({ peer, onBack }: { peer: string; onBack: () => void }) {
  const profiles = useApp((s) => s.profiles);
  const openPerson = useApp((s) => s.openPerson);
  const self = useApp((s) => s.pubkey) ?? '';
  const isGroup = isGroupKey(peer);
  const group = useGroups((s) => (isGroup ? s.groups[peer] : undefined));
  const msgs = useChat((s) => s.threads[peer]) ?? [];
  const typingAt = useChat((s) => s.typing[peer] ?? 0);
  const vanish = useChat((s) => s.vanish[peer] ?? 0);
  const privacyEntry = useChat((s) => s.privacy[peer]);
  const chat = useChat.getState();
  const others = useMemo(
    () => (isGroup ? (group ? rosterOf(group, self).filter((p) => p !== self.toLowerCase()) : []) : [peer]),
    [isGroup, group, self, peer],
  );
  const priv = useMemo(() => effectivePrivacy(privacyEntry, others), [privacyEntry, others]);
  useEffect(() => {
    void setScreenCaptureAllowed(priv.screenshots);
    return () => {
      void setScreenCaptureAllowed(false);
    };
  }, [priv.screenshots]);
  const status = useStatus((s) => s.byPubkey[peer]);
  const [text, setText] = useState('');
  const [tray, setTray] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ src: string; video?: boolean; name?: string; noDownload?: boolean } | null>(null);
  const [menu, setMenu] = useState<null | 'open' | 'clear' | 'block' | 'leave'>(null);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [activeTopic, setActiveTopic] = useState<string | null>(null);
  const [newTopic, setNewTopic] = useState<string | null>(null);
  // Mode discret, toujours actif : clé tirée de la clé de conversation (la même des deux côtés).
  // Pas de sens pour un groupe (pas une seule clé partagée à deux) : désactivé.
  const dKey = useMemo<Uint8Array | null>(() => {
    if (isGroup) return null;
    try {
      return conversationKey(getSecretKey(), peer);
    } catch {
      return null;
    }
  }, [peer, isGroup]);
  const dCompose = useDiscret((s) => !!s.compose[peer]) && !!dKey;
  /** Secrets retrouvés : par dernier message du groupe, et groupe de chaque message de couverture. */
  const [hidden, setHidden] = useState<Record<string, HiddenFound>>({});
  const [memberOf, setMemberOf] = useState<Record<string, string>>({});
  const legacyTimers = useRef<Set<string>>(new Set());
  const [reporting, setReporting] = useState(false);
  const follows = useApp((s) => s.follows);
  // Inconnu = je ne le suis pas et je ne lui ai jamais écrit (sans objet pour un groupe).
  const stranger = !isGroup && !follows.includes(peer) && !msgs.some((m) => m.mine);
  const [, tick] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);
  const name = isGroup ? group?.name || t('group.untitled') : displayName(profiles[peer], peer);
  const typing = Date.now() - typingAt < 6000;
  const lastMine = [...msgs].reverse().find((m) => m.mine && m.type !== 'effect' && m.type !== 'call');

  const hasExpiring = msgs.some((m) => Boolean(m.expiresAt));

  useEffect(() => {
    chat.setActive(peer);
    // Messages éphémères : désintégration à l’écran avant l’effacement définitif.
    setVanishAnimator(async (p, ids) => {
      if (p !== peer) return;
      await Promise.all(
        ids.map((id) => {
          const el = document.querySelector<HTMLElement>(`.msg[data-mid="${id}"] .bubble`);
          return el ? disintegrate(el) : Promise.resolve();
        }),
      );
    });
    if (!isGroup) void useStatus.getState().fetch([peer]);
    const onVis = () => !document.hidden && useChat.getState().markViewed(peer);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      setVanishAnimator(null);
      useChat.getState().setActive(null);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [peer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ne re-rendre chaque seconde QUE s'il y a vraiment un message éphémère à décompter à l'écran.
  useEffect(() => {
    if (!hasExpiring) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !document.documentElement.classList.contains('win-hidden')) tick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasExpiring]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
    if (msgs.some((m) => !m.mine && !m.viewed)) useChat.getState().markViewed(peer);
  }, [msgs.length, typing]); // eslint-disable-line react-hooks/exhaustive-deps

  function send() {
    const body = text.trim();
    if (!body) return;
    armSounds();
    if (dCompose) {
      void sendHidden(body);
      return;
    }
    setText('');
    void chat.sendText(peer, body, activeTopic ? { topic: activeTopic } : undefined);
  }

  // Sujets façon forum (§5.2) : un sujet sélectionné filtre l'affichage et étiquette l'envoi.
  const visibleMsgs = activeTopic ? msgs.filter((m) => m.type !== 'text' || m.topic === activeTopic) : msgs;

  /**
   * Mode discret : le secret part caché dans UN seul message banal.
   * Court : quelques phrases de discussion. Long : un extrait de roman (un long texte y paraît naturel).
   */
  async function sendHidden(secret: string) {
    let cover: string;
    try {
      if (!dKey) throw new Error('discret:no-key');
      const L = lang === 'fr' ? 'fr' : 'en';
      const style = estimateSentences(secret, L, 'chat') <= 6 ? 'chat' : 'roman';
      const sentences = await hideMessageParts(secret, dKey, L, style);
      cover = style === 'roman' ? formatStory(sentences) : sentences.join(' ');
    } catch (e) {
      toast(e instanceof Error && e.message === 'discret:too-long' ? t('discret.tooLong') : t('discret.failed'));
      return;
    }
    setText('');
    // Un message caché s'efface tout seul, chez les deux, une minute après avoir été lu.
    void chat.sendText(peer, cover, { ttl: 60 }).catch(() => toast(t('discret.failed')));
  }

  // Secrets retrouvés dans la conversation (seulement si l'affichage est demandé).
  const textSig = msgs.filter((m) => m.type === 'text').map((m) => m.id).join(',');
  useEffect(() => {
    if (!dKey) return;
    let alive = true;
    const texts = msgs.filter((m) => m.type === 'text').map((m) => ({ id: m.id, from: m.from, text: m.text }));
    void findHidden(texts, dKey).then((found) => {
      if (!alive) return;
      const byLast: Record<string, HiddenFound> = {};
      const member: Record<string, string> = {};
      for (const f of found) {
        const last = f.ids[f.ids.length - 1]!;
        byLast[last] = f;
        f.ids.forEach((id) => (member[id] = last));
      }
      setHidden(byLast);
      setMemberOf(member);
      // Anciens secrets envoyés sans durée d'éphémère : effacés localement une minute après affichage.
      for (const f of found) {
        const legacy = f.ids.filter((id) => !(msgs.find((m) => m.id === id)?.ttl ?? 0));
        if (legacy.length && !legacyTimers.current.has(f.ids[0]!)) {
          legacyTimers.current.add(f.ids[0]!);
          window.setTimeout(() => legacy.forEach((id) => useChat.getState().hideMessage(peer, id)), 60_000);
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [dKey, textSig]); // eslint-disable-line react-hooks/exhaustive-deps

  function sendFx(fx: Fx) {
    armSounds();
    setTray(false);
    void chat.sendEffect(peer, fx);
  }

  const rec = useVoiceRec();
  const sendAfterStop = useRef(false);
  const voiceFor = useChat((s) => s.voiceFor);
  useEffect(() => {
    if (voiceFor !== peer) return;
    useChat.setState({ voiceFor: null });
    armSounds();
    void rec.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceFor, peer]);
  useEffect(() => {
    if (rec.phase !== 'done' || !rec.file || !sendAfterStop.current) return;
    sendAfterStop.current = false;
    const blob = rec.file;
    const ms = rec.ms;
    rec.reset();
    void chat.sendVoice(peer, blob, ms).catch((e) => toast(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.phase, rec.file]);
  useEffect(() => {
    if (rec.error) toast(rec.error);
  }, [rec.error]);

  async function sendPhoto(file?: File) {
    if (!file) return;
    try {
      await chat.sendImage(peer, file);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Photo pas partie.');
    }
  }

  async function sendDocument(file?: File) {
    if (!file) return;
    try {
      await chat.sendFile(peer, file);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Fichier pas parti.');
    }
  }

  const statusText = typing ? t('chat.typing') : statusLine(status);
  const vanishLabel = t(vanish === 60 ? 'chat.vanish.60' : vanish === 300 ? 'chat.vanish.300' : 'chat.vanish.off');
  const consentLabel = (allowed: boolean, mineOn: boolean, otherOn: boolean) =>
    allowed ? 'Autorisé' : mineOn ? 'En attente' : otherOn ? 'Demandé' : 'Bloqué';
  const pendingCaptureReq = !priv.mine.screenshots && priv.otherScreenshots;
  const pendingDownloadReq = !priv.mine.ephemeralDownload && priv.otherEphemeralDownload;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-2 py-2">
        <button type="button" onClick={onBack} aria-label={t('chat.back')} className="icon-btn">
          <Icon name="back" className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => (isGroup ? setGroupInfoOpen(true) : void openPerson(peer))} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          {isGroup ? <GroupAvatar size={38} picture={group?.picture} name={name} /> : <Avatar pubkey={peer} picture={profiles[peer]?.picture} name={name} size={38} />}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-[16px] font-bold">{name}</span>
              {!isGroup && profiles[peer]?.bot ? <span className="bot-badge" title={t('chat.bot')}>🤖</span> : null}
              {vanish ? <span className="bot-badge" title={vanishLabel}>⏳ {vanish === 60 ? '1m' : '5m'}</span> : null}
            </span>
            {isGroup ? (
              <span className="status-line block truncate">{t('group.memberCount', { n: group ? rosterOf(group, self).length : 0 })}</span>
            ) : statusText ? (
              <span className={`status-line block truncate ${typing ? 'text-brass' : ''}`}>{statusText}</span>
            ) : null}
          </span>
        </button>
        {isGroup ? null : (
          <>
            <button type="button" onClick={() => void useCall.getState().start(peer, 'audio')} aria-label={t('call.audio')} title={t('call.audio')} className="icon-btn">
              <Icon name="phone" className="h-5 w-5" />
            </button>
            <button type="button" onClick={() => void useCall.getState().start(peer, 'video')} aria-label={t('call.video')} title={t('call.video')} className="icon-btn">
              <Icon name="video" className="h-5 w-5" />
            </button>
          </>
        )}
        <button type="button" onClick={() => setMenu(menu ? null : 'open')} aria-label={t('chat.menu')} aria-expanded={!!menu} className="icon-btn">
          <span aria-hidden className="text-[22px] leading-none">⋯</span>
        </button>
      </div>
      {groupInfoOpen && isGroup ? <GroupInfoSheet group={group} onClose={() => setGroupInfoOpen(false)} onLeft={onBack} /> : null}
      {menu ? (
        <div className="chat-menu" role="dialog" aria-label={t('chat.menu')}>
          {menu === 'open' ? (
            <>
              <button type="button" onClick={() => chat.setVanish(peer, VANISH_NEXT[vanish])}>
                <span aria-hidden className="w-5 text-center text-[18px] leading-none">⏳</span>
                <span className="flex-1 text-left">{t('chat.vanish.menu')}</span>
                <span className="text-[13px] font-bold text-brass">{vanish === 60 ? '1 min' : vanish === 300 ? '5 min' : t('chat.vanish.offShort')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !priv.mine.screenshots;
                  void chat.setPrivacyPref(peer, { screenshots: next });
                  toast(
                    next
                      ? priv.otherScreenshots
                        ? 'Captures d’écran autorisées (accord mutuel)'
                        : 'Demande envoyée — en attente de l’autre côté'
                      : 'Captures d’écran bloquées',
                  );
                }}
              >
                <span aria-hidden className="w-5 text-center text-[18px] leading-none">📸</span>
                <span className="flex-1 text-left">Captures d’écran</span>
                <span className={`text-[13px] font-bold ${priv.screenshots ? 'text-moss' : priv.mine.screenshots || priv.otherScreenshots ? 'text-brass' : 'text-mute'}`}>
                  {consentLabel(priv.screenshots, priv.mine.screenshots, priv.otherScreenshots)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !priv.mine.ephemeralDownload;
                  void chat.setPrivacyPref(peer, { ephemeralDownload: next });
                  toast(
                    next
                      ? priv.otherEphemeralDownload
                        ? 'Téléchargement éphémère autorisé (accord mutuel)'
                        : 'Demande envoyée — en attente de l’autre côté'
                      : 'Téléchargement éphémère bloqué',
                  );
                }}
              >
                <Icon name="download" className="h-5 w-5" />
                <span className="flex-1 text-left">Télécharger (éphémère)</span>
                <span className={`text-[13px] font-bold ${priv.ephemeralDownload ? 'text-moss' : priv.mine.ephemeralDownload || priv.otherEphemeralDownload ? 'text-brass' : 'text-mute'}`}>
                  {consentLabel(priv.ephemeralDownload, priv.mine.ephemeralDownload, priv.otherEphemeralDownload)}
                </span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  setMenu(null);
                  const n = await chat.tidyConversation(peer);
                  toast(n ? t('chat.tidy.done', { n }) : t('chat.tidy.none'));
                }}
              >
                <span aria-hidden className="w-5 text-center text-[18px] leading-none">🧹</span>
                {t('chat.tidy.title')}
              </button>
              <button type="button" onClick={() => setMenu('clear')}>
                <Icon name="trash" className="h-5 w-5" />
                {t('chat.clear.title')}
              </button>
              {isGroup ? (
                <button type="button" className="danger" onClick={() => setMenu('leave')}>
                  <Icon name="shield" className="h-5 w-5" />
                  {t('group.leave')}
                </button>
              ) : (
                <>
                  <button type="button" className="danger" onClick={() => setMenu('block')}>
                    <Icon name="shield" className="h-5 w-5" />
                    {t('chat.block.title', { name })}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      setMenu(null);
                      setReporting(true);
                    }}
                  >
                    <Icon name="flag" className="h-5 w-5" />
                    {t('report.title', { name })}
                  </button>
                </>
              )}
            </>
          ) : (
            <div className="chat-confirm">
              <strong>{menu === 'clear' ? t('chat.clear.title') : menu === 'leave' ? t('group.leave') : t('chat.block.title', { name })}</strong>
              <p>{menu === 'clear' ? t('chat.clear.body', { name }) : menu === 'leave' ? t('group.leave.body') : t('chat.block.body')}</p>
              <div className="flex gap-2">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMenu(null)}>
                  {t('chat.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    const action = menu;
                    setMenu(null);
                    if (action === 'clear') {
                      void chat.clearConversation(peer).then(() => toast(t('chat.clear.done')));
                    } else if (action === 'leave') {
                      void chat.clearConversation(peer).then(() => useGroups.getState().forget(peer)).then(() => toast(t('group.left')));
                    } else {
                      void chat.block(peer).then(() => toast(t('chat.block.done', { name })));
                    }
                    onBack();
                  }}
                >
                  {t('chat.confirm')}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {reporting && !isGroup ? (
        <ReportSheet pubkey={peer} name={name} privateMsg onClose={() => setReporting(false)} onDone={(blocked) => blocked && onBack()} />
      ) : null}

      {isGroup && group ? (
        <div className="topic-bar" role="tablist" aria-label={t('group.topics.title')}>
          <button type="button" role="tab" aria-selected={!activeTopic} className={`topic-chip ${!activeTopic ? 'on' : ''}`} onClick={() => setActiveTopic(null)}>
            {t('group.topics.all')}
          </button>
          {group.topics.map((topic) => (
            <button
              key={topic}
              type="button"
              role="tab"
              aria-selected={activeTopic === topic}
              className={`topic-chip ${activeTopic === topic ? 'on' : ''}`}
              onClick={() => setActiveTopic(topic)}
            >
              #{topic}
            </button>
          ))}
          {newTopic === null ? (
            <button type="button" className="topic-chip topic-add" aria-label={t('group.topics.new')} title={t('group.topics.new')} onClick={() => setNewTopic('')}>
              +
            </button>
          ) : (
            <form
              className="topic-new"
              onSubmit={(e) => {
                e.preventDefault();
                const name = newTopic.trim();
                setNewTopic(null);
                if (name) void chat.createTopic(peer, name).then(() => setActiveTopic(name));
              }}
            >
              <input
                autoFocus
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                onBlur={() => setNewTopic((v) => (v?.trim() ? v : null))}
                placeholder={t('group.topics.placeholder')}
                aria-label={t('group.topics.placeholder')}
                maxLength={40}
              />
            </form>
          )}
        </div>
      ) : null}

      <div className="chat-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4" onClick={() => setPicked(null)}>
        {pendingCaptureReq || pendingDownloadReq ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-[13px]">
            <span className="min-w-0 flex-1 text-ink">
              {pendingCaptureReq && pendingDownloadReq
                ? `${name} demande d’autoriser les captures d’écran et le téléchargement éphémère.`
                : pendingCaptureReq
                  ? `${name} demande d’autoriser les captures d’écran.`
                  : `${name} demande d’autoriser le téléchargement en mode éphémère.`}
            </span>
            <button
              type="button"
              className="btn btn-light btn-sm"
              onClick={() => {
                void chat.setPrivacyPref(peer, {
                  ...(pendingCaptureReq ? { screenshots: true } : {}),
                  ...(pendingDownloadReq ? { ephemeralDownload: true } : {}),
                });
                toast('Accord mutuel activé');
              }}
            >
              Autoriser
            </button>
          </div>
        ) : null}
        <p className="e2e-note">
          <Icon name="lock" className="h-4 w-4" />
          {t('chat.e2e')}
        </p>
        {visibleMsgs.length === 0 ? (
          <div className="empty" style={{ paddingTop: 24 }}>
            {isGroup ? <GroupAvatar size={64} picture={group?.picture} name={name} /> : <Avatar pubkey={peer} picture={profiles[peer]?.picture} name={name} size={64} />}
            <h2>{t('chat.hello.title', { name })}</h2>
            <p>{isGroup ? t('group.hello.body') : t('chat.hello.body')}</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {visibleMsgs.map((m) =>
              m.type === 'call' ? (
                <p key={m.id} className={`fx-line call-line ${m.mine ? '' : 'in'}`}>
                  <Icon name="phone" className="h-4 w-4" /> {m.text.replace(/^📞\s*/u, '')}
                  <span className="call-line-time">{relativeTime(m.created_at)}</span>
                </p>
              ) : m.type === 'effect' ? (
                <p key={m.id} className="fx-line">
                  {m.fx && WINK_ART[m.fx] ? (
                    <img src={WINK_ART[m.fx]} alt="" className="fx-line-art" />
                  ) : m.fx ? (
                    `${FX_EMOJI[m.fx]} `
                  ) : null}
                  {m.mine
                    ? t('chat.effect.you', { label: m.fx ? t(`fx.${m.fx}`) : m.text })
                    : t('chat.effect.them', { name, label: m.fx ? t(`fx.${m.fx}`) : m.text })}
                </p>
              ) : (
                (() => {
                  // Message caché : on n'affiche que le secret, jamais le texte de couverture.
                  const last = memberOf[m.id];
                  if (last && last !== m.id) return null;
                  const secret = last ? hidden[m.id] : undefined;
                  if (secret) {
                    const left = m.expiresAt ? Math.max(0, Math.ceil((m.expiresAt - Date.now()) / 1000)) : 0;
                    const blockDiscret = (e: React.SyntheticEvent) => {
                      e.preventDefault();
                      toast('Copie bloquée (message éphémère)');
                    };
                    return (
                      <div key={m.id} className={`msg ${m.mine ? 'mine' : 'theirs'}`} data-mid={m.id}>
                        <div
                          className={`bubble ${m.mine ? 'mine' : 'theirs'} discret-bubble is-ephemeral`}
                          onCopy={blockDiscret}
                          onCut={blockDiscret}
                          onDragStart={(e) => e.preventDefault()}
                          onContextMenu={blockDiscret}
                        >
                          <span className="bubble-text"><RichText text={secret.secret} ephemeral /></span>
                          <span className="discret-tag">🕵️ {t('discret.vanish')}{left ? ` · ${left}s` : ''}</span>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <Bubble
                      key={m.id}
                      m={m}
                      self={self}
                      stranger={stranger}
                      senderName={isGroup && !m.mine ? displayName(profiles[m.from], m.from) : undefined}
                      allowReport={!isGroup}
                      onReport={() => {
                        setPicked(null);
                        setReporting(true);
                      }}
                      picked={picked === m.id}
                      onPick={() => setPicked(picked === m.id ? null : m.id)}
                      onZoom={(src, video, mediaName, noDownload) => {
                        setPicked(null);
                        setViewer({ src, video, name: mediaName, noDownload });
                      }}
                      onReact={(e) => {
                        setPicked(null);
                        void chat.react(peer, m.id, e);
                      }}
                      onDelete={(all) => {
                        setPicked(null);
                        if (all) void chat.remove(peer, m.id);
                        else chat.hideMessage(peer, m.id);
                      }}
                      showStatus={m.id === lastMine?.id}
                      allowEphemeralDownload={priv.ephemeralDownload}
                    />
                  );
                })()
              ),
            )}
          </div>
        )}
        {typing ? (
          <div className="typing-dots" aria-label={t('chat.typing')}>
            <i />
            <i />
            <i />
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {tray ? (
        <div className="fx-tray" role="dialog" aria-label={t('chat.effects')}>
          {FX.map((fx) => (
            <button key={fx} type="button" onClick={() => sendFx(fx)} className="fx-pick">
              {WINK_ART[fx] ? <img src={WINK_ART[fx]} alt="" /> : <span className="fx-emoji">{FX_EMOJI[fx]}</span>}
              <span>{t(`fx.${fx}`)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <form
        className="dock"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {rec.phase !== 'idle' ? (
          <div className="dock-row voice-rec" role="group" aria-label={t('chat.voice')}>
            <button type="button" className="icon-btn" aria-label={t('chat.voice.cancel')} onClick={() => { sendAfterStop.current = false; rec.reset(); }}>
              <Icon name="trash" className="h-5 w-5" />
            </button>
            {rec.phase === 'rec' ? (
              <span className="voice-live">
                <i aria-hidden />
                {t('chat.voice.rec')} <b>{formatVoiceTime(rec.ms)}</b>
                <span className="voice-max">/ {formatVoiceTime(MAX_VOICE_MS)}</span>
              </span>
            ) : (
              <span className="voice-live done">🎤 <b>{formatVoiceTime(rec.ms)}</b></span>
            )}
            <button
              type="button"
              className="send-btn"
              aria-label={t('chat.voice.send')}
              onClick={() => {
                sendAfterStop.current = true;
                if (rec.phase === 'rec') rec.stop();
                else if (rec.file) {
                  const blob = rec.file;
                  const ms = rec.ms;
                  sendAfterStop.current = false;
                  rec.reset();
                  void chat.sendVoice(peer, blob, ms).catch((e) => toast(e instanceof Error ? e.message : String(e)));
                }
              }}
            >
              <Icon name="send" className="h-5 w-5" />
            </button>
          </div>
        ) : (
        <>
        {dCompose ? <div className="discret-bar">🕵️ {t('discret.bar')}</div> : null}
        <div className="dock-row">
          <button
            type="button"
            onClick={() => {
              armSounds();
              setTray((v) => !v);
            }}
            aria-label={tray ? t('chat.effects.close') : t('chat.effects')}
            aria-expanded={tray}
            className={`icon-btn fx-btn ${tray ? 'on' : ''}`}
          >
            <span aria-hidden>⚡</span>
          </button>
          {dKey ? (
            <button
              type="button"
              onClick={() => useDiscret.getState().setCompose(peer, !dCompose)}
              aria-label={t('discret.toggle')}
              aria-pressed={dCompose}
              title={t('discret.toggle')}
              className={`icon-btn fx-btn ${dCompose ? 'on' : ''}`}
            >
              <span aria-hidden>🕵️</span>
            </button>
          ) : null}
          {isGroup ? null : (
            <>
              <button type="button" onClick={() => fileRef.current?.click()} aria-label="Photo" title="Photo ou vidéo" className="icon-btn">
                <Icon name="image" className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => docRef.current?.click()} aria-label="Fichier" title="Envoyer un fichier chiffré" className="icon-btn">
                <Icon name="paperclip" className="h-5 w-5" />
              </button>
            </>
          )}
          {isGroup && activeTopic ? <span className="topic-compose-tag">#{activeTopic}</span> : null}
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            hidden
            onChange={(e) => {
              void sendPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={docRef}
            type="file"
            hidden
            onChange={(e) => {
              void sendDocument(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim()) chat.typingPulse(peer);
            }}
            onFocus={() => setTray(false)}
            aria-label={t('chat.input')}
            placeholder={dCompose ? t('discret.placeholder') : vanish ? `${t('chat.input')} · ⏳` : t('chat.input')}
            maxLength={dCompose ? 280 : undefined}
          />
          {text.trim() || isGroup ? (
            <button type="submit" aria-label={t('chat.send')} className="send-btn" disabled={isGroup && !text.trim()}>
              <Icon name="send" className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="button"
              aria-label={t('chat.voice')}
              title={t('chat.voice')}
              className="send-btn mic"
              onClick={() => {
                armSounds();
                void rec.start();
              }}
            >
              <Icon name="mic" className="h-5 w-5" />
            </button>
          )}
        </div>
        </>
        )}
      </form>
      {viewer ? (
        <Lightbox
          src={viewer.src}
          video={viewer.video}
          name={viewer.name}
          noDownload={viewer.noDownload}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </div>
  );
}

function Bubble({
  m, self, picked, onPick, onZoom, onReact, onDelete, showStatus, stranger, onReport, senderName, allowReport = true, allowEphemeralDownload = false,
}: {
  m: ChatMsg;
  self: string;
  stranger: boolean;
  onReport: () => void;
  picked: boolean;
  onPick: () => void;
  onZoom: (src: string, video: boolean, name?: string, noDownload?: boolean) => void;
  onReact: (emoji: string) => void;
  onDelete: (forEveryone: boolean) => void;
  showStatus: boolean;
  /** Nom de l'expéditeur, affiché au-dessus de la bulle (messages de groupe reçus uniquement). */
  senderName?: string;
  /** Un message de groupe n'a pas un seul « correspondant » à signaler : on masque l'action. */
  allowReport?: boolean;
  /** Accord mutuel des 2 côtés pour autoriser le téléchargement des médias éphémères. */
  allowEphemeralDownload?: boolean;
}) {
  const ephemeral = Boolean(m.ttl || m.expiresAt);
  const blockDownload = ephemeral && !allowEphemeralDownload;
  const link = !ephemeral && m.type === 'text' ? firstUrl(m.text) : null;
  const canCopyText = !ephemeral && m.type === 'text' && Boolean(m.text.trim());
  const canDownloadMedia = !blockDownload && m.type === 'media' && Boolean(m.media?.url);
  const reacts = Object.entries(m.reacts).filter(([, e]) => e);
  const left = m.expiresAt ? Math.max(0, Math.ceil((m.expiresAt - Date.now()) / 1000)) : 0;
  const status =
    m.status === 'seen' ? t('chat.seen') : m.status === 'sent' ? t('chat.sent') : m.status === 'sending' ? t('chat.sending') : m.status === 'failed' ? t('chat.failed') : '';
  const blockEphemeralCopy = (e: React.SyntheticEvent) => {
    if (!ephemeral) return;
    e.preventDefault();
    toast('Copie bloquée (message éphémère)');
  };
  return (
    <div className={`msg ${m.mine ? 'mine' : 'theirs'}`} data-mid={m.id}>
      {senderName ? <span className="group-sender">{senderName}</span> : null}
      <div
        role="button"
        tabIndex={0}
        onKeyDown={(e: React.KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPick();
          }
        }}
        className={`bubble ${m.mine ? 'mine' : 'theirs'} ${m.type === 'media' ? 'media' : ''} ${picked ? 'picked' : ''} ${ephemeral ? 'is-ephemeral' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          // Si l'utilisateur vient de surligner du texte pour le copier, on ne bascule pas le menu.
          if (!ephemeral && hasActiveSelection()) return;
          onPick();
        }}
        onContextMenu={(e) => {
          if (ephemeral) {
            e.preventDefault();
            toast('Copie bloquée (message éphémère)');
            onPick();
          }
          // Hors éphémère : on laisse le menu natif (Copier / Copier le lien) fonctionner.
        }}
        onCopy={blockEphemeralCopy}
        onCut={blockEphemeralCopy}
        onDragStart={ephemeral ? (e) => e.preventDefault() : undefined}
        aria-label={t('chat.react')}
        aria-expanded={picked}
      >
        {m.type === 'media' && m.media ? (
          <Media
            id={m.id}
            peer={m.peer}
            media={m.media}
            stranger={stranger && !m.mine}
            mine={m.mine}
            blockDownload={blockDownload}
            onZoom={(src, video, mediaName) => onZoom(src, video, mediaName, blockDownload)}
          />
        ) : (
          <span className="bubble-text"><RichText text={m.text} ephemeral={ephemeral} /></span>
        )}
        {m.ttl ? (
          <span className="vanish-badge" title={t('chat.vanish.badge')}>
            ⏳{left ? ` ${left}s` : ''}
          </span>
        ) : null}
      </div>
      {reacts.length ? (
        <span className="reacts">
          {reacts.map(([who, e]) => (
            <span key={who} className={who === self ? 'own' : ''}>
              {e}
            </span>
          ))}
        </span>
      ) : null}
      {picked ? (
        <div className="msg-actions" onClick={(e) => e.stopPropagation()}>
          {REACTIONS.map((e) => (
            <button key={e} type="button" onClick={() => onReact(e)} aria-label={`${t('chat.react')} ${e}`}>
              {e}
            </button>
          ))}
        </div>
      ) : null}
      {picked ? (
        <div className="msg-deletes" onClick={(e) => e.stopPropagation()}>
          {canCopyText ? (
            <button
              type="button"
              onClick={() => {
                void copyText(m.text).then((ok) => {
                  toast(ok ? 'Copié' : 'Copie impossible');
                  onPick();
                });
              }}
            >
              <Icon name="copy" className="h-4 w-4" />
              Copier
            </button>
          ) : null}
          {link ? (
            <button
              type="button"
              onClick={() => {
                void copyText(link).then((ok) => {
                  toast(ok ? 'Lien copié' : 'Copie impossible');
                  onPick();
                });
              }}
            >
              <Icon name="copy" className="h-4 w-4" />
              Copier le lien
            </button>
          ) : null}
          {canDownloadMedia && m.media?.url ? (
            <button
              type="button"
              onClick={() => {
                void downloadMedia(m.media!.url!, m.media!.name).then((ok) => {
                  toast(ok ? 'Téléchargé' : 'Téléchargement impossible');
                  onPick();
                });
              }}
            >
              <Icon name="download" className="h-4 w-4" />
              Télécharger
            </button>
          ) : null}
          <button type="button" onClick={() => onDelete(false)}>
            <Icon name="trash" className="h-4 w-4" />
            {t('chat.delete.me')}
          </button>
          {m.mine ? (
            <button type="button" onClick={() => onDelete(true)} className="del">
              <Icon name="trash" className="h-4 w-4" />
              {t('chat.delete.all')}
            </button>
          ) : allowReport ? (
            <button type="button" onClick={onReport} className="del">
              <Icon name="flag" className="h-4 w-4" />
              {t('report.action')}
            </button>
          ) : null}
        </div>
      ) : null}
      {showStatus && status ? <span className={`msg-status ${m.status}`}>{status}</span> : null}
    </div>
  );
}

function fracOf(media: NonNullable<ChatMsg['media']>): number {
  if (typeof media.frac === 'number') return media.frac;
  const [a, b] = (media.progress ?? '').split('/').map(Number);
  return a >= 0 && b > 0 ? Math.min(1, a / b) : 0;
}

function Media({
  id,
  peer,
  media,
  stranger,
  mine,
  blockDownload,
  onZoom,
}: {
  id: string;
  peer: string;
  media: NonNullable<ChatMsg['media']>;
  stranger: boolean;
  mine: boolean;
  blockDownload: boolean;
  onZoom: (src: string, video: boolean, name?: string) => void;
}) {
  const shown = () => useChat.getState().mediaDisplayed(peer, id);
  // Joue l’apparition une seule fois, pour une photo arrivée pendant cette session.
  const fresh = freshMedia.has(id);
  const isImage = media.mime.startsWith('image/');
  const blockSave = blockDownload
    ? (e: React.SyntheticEvent) => {
        e.preventDefault();
        toast('Téléchargement bloqué (accord mutuel requis)');
      }
    : undefined;
  const triggerSave = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (blockDownload) {
      toast('Téléchargement bloqué (accord mutuel requis)');
      return;
    }
    if (!media.url) return;
    void downloadMedia(media.url, media.name).then((ok) => {
      toast(ok ? 'Téléchargé' : 'Téléchargement impossible');
    });
  };
  if (!media.url && media.needsTap && !media.progress) {
    return (
      <span className="file-progress">
        <span aria-hidden>🔒</span>
        <span className="min-w-0 flex-1 truncate">{t('media.tap')}</span>
        <span role="button" tabIndex={0} className="btn btn-light btn-sm" onClick={(e) => { e.stopPropagation(); void useChat.getState().downloadMedia(peer, id); }}>
          {t('media.tap.btn')}
        </span>
      </span>
    );
  }
  if (!media.url && media.error) {
    return (
      <span className="file-progress">
        <span aria-hidden>⚠️</span>
        <span className="min-w-0 flex-1 truncate">{t('media.error')}</span>
        <span role="button" tabIndex={0} className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); void useChat.getState().downloadMedia(peer, id); }}>
          {t('media.retry')}
        </span>
      </span>
    );
  }
  if (media.mime.startsWith('audio/')) {
    const secs = Number(media.name?.match(/vocal-(\d+)s/)?.[1]) || 0;
    return (
      <span className="block" onClick={(e) => e.stopPropagation()}>
        <VoicePlayer src={media.url ?? null} duration={secs} seed={id} loading={!media.url} />
      </span>
    );
  }
  if (media.progress && !media.url) {
    const frac = fracOf(media);
    if (isImage) return <Materialize partial={stranger ? undefined : media.partial} frac={frac} />;
    return (
      <span className="file-progress">
        <span aria-hidden>📎</span>
        <span className="min-w-0 flex-1 truncate">{media.name || 'Fichier'}</span>
        <span className="file-bar" style={{ ['--p' as string]: `${Math.round(frac * 100)}%` }} />
      </span>
    );
  }
  if (!media.url) return <span className="bubble-text">📎 {media.name || 'Fichier'}</span>;
  if (mine && media.mime.startsWith('image/')) {
    return (
      <span
        className="send-wrap"
        onClick={(e) => {
          e.stopPropagation();
          onZoom(media.url!, false, media.name);
        }}
      >
        <img
          src={media.url}
          alt={media.name || 'Photo'}
          className="bubble-img"
          draggable={!blockDownload}
          onContextMenu={blockSave}
          onDragStart={blockDownload ? (e) => e.preventDefault() : undefined}
        />
        {media.progress ? <span className="send-beam" style={{ ['--p' as string]: `${Math.round(fracOf(media) * 100)}%` }} aria-hidden /> : null}
      </span>
    );
  }
  if (mine && media.mime.startsWith('video/')) {
    return (
      <div className="flex flex-col gap-1.5">
        <video
          src={media.url}
          controls
          playsInline
          controlsList="nodownload"
          disablePictureInPicture={blockDownload}
          onContextMenu={blockSave}
          onClick={(e) => e.stopPropagation()}
          className="bubble-img"
        />
        {!blockDownload ? (
          <button
            type="button"
            onClick={triggerSave}
            className="inline-flex items-center justify-center gap-1.5 self-end rounded-lg bg-black/25 px-2.5 py-1 text-xs font-medium text-inherit hover:bg-black/40"
          >
            <Icon name="download" className="h-3.5 w-3.5" />
            Télécharger
          </button>
        ) : null}
      </div>
    );
  }
  if (media.mime.startsWith('image/')) {
    return (
      <SafeMedia
        src={media.url}
        cacheKey={media.cacheKey}
        stranger={stranger}
        compact
        onShown={shown}
        pendingView={<Materialize partial={stranger ? undefined : media.url} frac={1} label={t('safety.checking')} />}
      >
        <span
          className="block"
          onClick={(e) => {
            e.stopPropagation();
            onZoom(media.url!, false, media.name);
          }}
          onContextMenu={blockSave}
        >
          <RevealImage
            src={media.url}
            alt={media.name || 'Photo'}
            className="bubble-img"
            animate={fresh}
            noSave={blockDownload}
            onDone={() => freshMedia.delete(id)}
          />
        </span>
      </SafeMedia>
    );
  }
  if (media.mime.startsWith('video/')) {
    return (
      <SafeMedia src={media.url} video cacheKey={media.cacheKey} stranger={stranger} compact onShown={shown}>
        <div className="flex flex-col gap-1.5">
          <video
            src={media.url}
            controls
            playsInline
            controlsList="nodownload"
            disablePictureInPicture={blockDownload}
            onContextMenu={blockSave}
            onClick={(e) => e.stopPropagation()}
            className="bubble-img"
          />
          {!blockDownload ? (
            <button
              type="button"
              onClick={triggerSave}
              className="inline-flex items-center justify-center gap-1.5 self-end rounded-lg bg-black/25 px-2.5 py-1 text-xs font-medium text-inherit hover:bg-black/40"
            >
              <Icon name="download" className="h-3.5 w-3.5" />
              Télécharger
            </button>
          ) : null}
        </div>
      </SafeMedia>
    );
  }
  if (media.mime.startsWith('audio/')) {
    return (
      <audio
        src={media.url}
        controls
        onContextMenu={blockSave}
        onClick={(e) => e.stopPropagation()}
        className="bubble-audio"
      />
    );
  }
  const bytes = media.blob?.size ?? media.remote?.size ?? 0;
  const sizeLabel = bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
    : bytes >= 1024
      ? `${Math.round(bytes / 1024)} Ko`
      : bytes > 0
        ? `${bytes} o`
        : '';
  if (blockDownload) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl bg-black/15 px-3 py-2 text-sm" onContextMenu={blockSave}>
        <Icon name="paperclip" className="h-4 w-4 shrink-0 opacity-75" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{media.name || 'Fichier'}</div>
          <div className="text-xs opacity-70">⏳ Téléchargement bloqué{sizeLabel ? ` · ${sizeLabel}` : ''}</div>
        </div>
      </div>
    );
  }
  return (
    <div
      className="flex items-center gap-2.5 rounded-xl bg-black/15 px-3 py-2 text-sm"
      onClick={(e) => e.stopPropagation()}
    >
      <Icon name="paperclip" className="h-4 w-4 shrink-0 opacity-80" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{media.name || 'Fichier'}</div>
        <div className="text-xs opacity-70">
          {media.progress ? `Envoi ${Math.round(fracOf(media) * 100)} %` : `🔒 Chiffré${sizeLabel ? ` · ${sizeLabel}` : ''}`}
        </div>
      </div>
      {!media.progress ? (
        <button
          type="button"
          onClick={triggerSave}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-black/25 px-2.5 py-1 text-xs font-medium text-inherit hover:bg-black/40"
        >
          <Icon name="download" className="h-3.5 w-3.5" />
          Télécharger
        </button>
      ) : null}
    </div>
  );
}
