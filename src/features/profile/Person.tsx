import { useApp } from '@/store/app';
import { NoteCard } from '@/features/feed/NoteCard';
import { Avatar } from '@/ui/avatar';
import { Icon } from '@/ui/icons';
import { Screen } from '@/ui/screen';
import { displayName } from '@/lib/display';
import { useState } from 'react';
import { ReportSheet } from '@/ui/report-sheet';
import { t } from '@/lib/i18n';
import { MoreMenu, type MenuItem } from '@/ui/menu';
import { useStatus } from '@/store/status';

/** Teinte propre à chaque personne, tirée de sa clé : chaque profil a sa couleur sans rien régler. */
function hueOf(pubkey: string): number {
  return parseInt(pubkey.slice(0, 4), 16) % 360;
}

export function Person() {
  const pubkey = useApp((s) => s.viewingPubkey);
  const close = useApp((s) => s.closePerson);
  const notes = useApp((s) => s.personNotes);
  const profiles = useApp((s) => s.profiles);
  const self = useApp((s) => s.pubkey);
  const follows = useApp((s) => s.follows);
  const follow = useApp((s) => s.follow);
  const unfollow = useApp((s) => s.unfollow);
  const mutePerson = useApp((s) => s.mutePerson);
  const openMessages = useApp((s) => s.openMessages);
  const toggleProfile = useApp((s) => s.toggleProfile);

  const threadId = useApp((s) => s.threadId);
  const [reporting, setReporting] = useState(false);
  const status = useStatus((s) => (pubkey ? s.byPubkey[pubkey] : undefined));

  if (!pubkey) return null;

  const profile = profiles[pubkey];
  const name = displayName(profile, pubkey);
  const mine = pubkey === self;
  const following = follows.includes(pubkey);

  const mood = status?.music ? `🎵 ${status.music}` : status?.mood;
  const menu: MenuItem[] = mine
    ? []
    : [
        ...(following ? [{ label: t('note.unfollow'), icon: 'close' as const, onSelect: () => void unfollow(pubkey) }] : []),
        { label: t('note.mute'), icon: 'eye-off', onSelect: () => void mutePerson(pubkey).then(close) },
        { label: t('report.action'), icon: 'flag', danger: true, onSelect: () => setReporting(true) },
      ];

  return (
    <Screen className={threadId ? 'z-[60]' : 'z-40'} label={`Profil de ${name}`}>
      <header className="sheet-head person-bar">
        <button type="button" onClick={close} aria-label="Retour" className="icon-btn">
          <Icon name="back" className="h-5 w-5" />
        </button>
        <h2>{name}</h2>
        <MoreMenu items={menu} label={t('note.more')} />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="person-cover" style={{ ['--hue' as string]: hueOf(pubkey) }} aria-hidden />
        <div className="person-card">
          <div className="person-avatar">
            <Avatar pubkey={pubkey} picture={profile?.picture} name={name} size={92} />
          </div>
          <div className="person-actions">
            {mine ? (
              <button type="button" onClick={() => toggleProfile(true)} className="btn btn-ghost btn-sm">
                <Icon name="pen" className="h-4 w-4" />
                {t('person.edit')}
              </button>
            ) : (
              <>
                <button type="button" onClick={() => openMessages(pubkey)} className="btn btn-ghost btn-sm">
                  <Icon name="mail" className="h-4 w-4" />
                  {t('person.write')}
                </button>
                {following ? null : (
                  <button type="button" onClick={() => void follow(pubkey)} className="btn btn-light btn-sm">
                    <Icon name="user-plus" className="h-4 w-4" />
                    {t('note.follow')}
                  </button>
                )}
              </>
            )}
          </div>
          <p className="person-name">{name}</p>
          {following && !mine ? (
            <p className="person-sub">
              <Icon name="check" className="h-3.5 w-3.5" /> {t('note.followed')}
            </p>
          ) : null}
          {mood ? <p className="person-mood">{mood}</p> : null}
          {profile?.about ? <p className="person-about">{profile.about}</p> : null}
        </div>

        {reporting ? (
          <ReportSheet pubkey={pubkey} name={name} onClose={() => setReporting(false)} onDone={(blocked) => blocked && close()} />
        ) : null}
        <p className="person-section">
          {t('person.posts')}
          {notes.length ? <span>{notes.length}</span> : null}
        </p>
        {notes.length === 0 ? (
          <div className="empty" style={{ paddingTop: 24 }}>
            <p>Aucune publication pour l’instant.</p>
          </div>
        ) : (
          notes.map((n) => <NoteCard key={n.event.id} note={n} />)
        )}
      </div>
    </Screen>
  );
}
