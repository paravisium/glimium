import { illuminate, useSideSwipe } from './flow';
import { useEffect, useRef, useState } from 'react';
import type { NoteView } from '@/store/app';
import { useApp } from '@/store/app';
import { displayName, extractMedia, splitFeedMedia, stripUrls } from '@/lib/display';
import { RichText, splitLinks } from '@/ui/rich-text';
import { safeMime } from '@/lib/safe-mime';
import { relativeTime } from '@/lib/time';
import { Avatar } from '@/ui/avatar';
import { Icon } from '@/ui/icons';
import { fetchPreview } from '@/core/media-swarm/webrtc-swarm';
import { Lightbox } from '@/ui/lightbox';
import { isVoiceNote, VoicePlayer } from '@/ui/voice';
import { isSwarmNote } from '@/core/swarm';
import { verifyProofOfCapture } from '@/core/crypto/proof-of-capture';
import { isDeleted } from '@/engine/ingest';
import { originalIdOfRepost } from '@/lib/nostr-repost';
import { sensitiveOf } from '@/core/safety/labels';
import { useSafety } from '@/store/safety';
import { SafeMedia } from '@/ui/safe-media';
import { ReportSheet } from '@/ui/report-sheet';
import { t } from '@/lib/i18n';
import { MoreMenu, type MenuItem } from '@/ui/menu';
import { copyText, downloadMedia, firstUrl, hasActiveSelection } from '@/lib/clipboard';
import { toast } from '@/ui/toast';

/** D’où vient cette publication, en mots simples. */
function trustLabel(trust: NoteView['trust'], swarm: boolean): string {
  // « Toi » et « Tu suis » vont de soi : on n'affiche que ce qui explique une présence inattendue.
  if (trust === 0 || trust === 1) return '';
  if (trust === 2) return t('note.fof');
  if (swarm) return t('note.near');
  return '';
}

export function NoteCard({
  note,
  mode = 'feed',
  onRead,
}: {
  note: NoteView;
  onRead?: (item: HTMLElement | null) => void;
  mode?: 'feed' | 'thread' | 'reply' | 'embedded' | 'preview';
}) {
  const setSearch = useApp((s) => s.setSearch);
  const react = useApp((s) => s.react);
  const repost = useApp((s) => s.repost);
  const openQuote = useApp((s) => s.openQuote);
  const deleteNote = useApp((s) => s.deleteNote);
  const follow = useApp((s) => s.follow);
  const unfollow = useApp((s) => s.unfollow);
  const mutePerson = useApp((s) => s.mutePerson);
  const openPerson = useApp((s) => s.openPerson);
  const openThread = useApp((s) => s.openThread);
  const setThreadParent = useApp((s) => s.setThreadParent);
  const viewing = useApp((s) => s.viewingPubkey);
  const follows = useApp((s) => s.follows);
  const self = useApp((s) => s.pubkey);
  const { event, profile, trust, original, quoted, topReply } = note;
  const target = original ?? note;
  const name = displayName(profile, event.pubkey);
  const { ghost, urls } = extractMedia(event.content, event.tags);
  const text = stripUrls(event.content, urls);
  const { imageUrl: posterSrc, videoUrl: playbackSrc } = splitFeedMedia(urls);
  const pocTag = event.tags.find((t) => t[0] === 'poc');
  const hash = event.tags.find((t) => t[0] === 'x')?.[1];
  const hdHash = event.tags.find((t) => t[0] === 'hd')?.[1];
  const mime = event.tags.find((t) => t[0] === 'm')?.[1] ?? '';
  const voice = isVoiceNote(event.tags, mime);
  const voiceDur = Number(event.tags.find((t) => t[0] === 'dur')?.[1] || 0);
  const following = follows.includes(event.pubkey);
  const mine = event.pubkey === self;
  const isRepost = event.kind === 6;
  const origId = originalIdOfRepost(event.tags);
  const origAuthor = original?.event.pubkey ?? event.tags.find((t) => t[0] === 'p')?.[1];
  const originalGone = Boolean(isRepost && origId && isDeleted(origId, origAuthor));
  const swarm = isSwarmNote(event.tags);
  const ref = useRef<HTMLElement>(null);
  const [showMedia, setShowMedia] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hdUrl, setHdUrl] = useState<string | null>(null);
  const [loadingHd, setLoadingHd] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [confirmDrop, setConfirmDrop] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [unveiled, setUnveiled] = useState(false);
  const [justFollowed, setJustFollowed] = useState(false);
  const [videoBroken, setVideoBroken] = useState(false);
  const [playingInline, setPlayingInline] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const inlineVideoRef = useRef<HTMLVideoElement>(null);
  const nsfwMode = useSafety((s) => s.nsfw);
  const hiddenByReport = useSafety((s) => Boolean(s.hiddenEvents[event.id]));
  const flagged = useSafety((s) => Boolean(s.sensitiveEvents[event.id] || s.sensitivePeople[event.pubkey]));
  const banned = useSafety((s) => Boolean(s.bans[event.pubkey]));
  const checkPeople = useSafety((s) => s.checkPeople);
  const preview = mode === 'preview';
  const compact = mode === 'reply' || mode === 'embedded' || preview;
  const inThread = mode === 'thread' || mode === 'reply';
  const nested = mode === 'embedded';

  useEffect(() => {
    if (voice) setShowMedia(true);
  }, [voice]);

  useEffect(() => {
    if (!mine && trust >= 2) void checkPeople([event.pubkey]);
  }, [event.pubkey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setVideoBroken(false);
    setPlayingInline(false);
    setExpanded(false);
  }, [playbackSrc, posterSrc, event.id]);

  // Met automatiquement la vidéo en pause si la carte sort de l'écran pendant le scroll.
  useEffect(() => {
    if (!playingInline) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) inlineVideoRef.current?.pause();
      },
      { threshold: 0.1 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [playingInline, Boolean(onRead)]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShowMedia(true);
          io.disconnect();
        }
      },
      { rootMargin: '260px 0px', threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [Boolean(onRead)]);

  useEffect(() => {
    if (!showMedia || !hash) return;
    let url: string | undefined;
    let cancelled = false;
    void fetchPreview(hash).then((blob) => {
      if (cancelled || !blob) return;
      // Type sûr : un fichier piégé ne doit jamais pouvoir s'ouvrir comme une page dans l'appli.
      const typed = new Blob([blob], { type: safeMime(blob.type || mime) });
      url = URL.createObjectURL(typed);
      setPreviewUrl(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [showMedia, hash, mime]);

  async function loadHd() {
    if (!hdHash || hdUrl || loadingHd) return;
    setLoadingHd(true);
    try {
      const blob = await fetchPreview(hdHash);
      if (blob) setHdUrl(URL.createObjectURL(new Blob([blob], { type: safeMime(blob.type || mime) })));
    } finally {
      setLoadingHd(false);
    }
  }

  const pocOk = pocTag ? verifyProofOfCapture(event.pubkey, pocTag, mime) : false;
  const isVideo = Boolean(!voice && (playbackSrc || (mime.startsWith('video/') && urls[0])));
  const mediaSrc = hdUrl || previewUrl || (isVideo ? playbackSrc : posterSrc ?? urls[0]) || ghost;
  const safeScanSrc = isVideo && posterSrc ? posterSrc : mediaSrc === ghost ? null : mediaSrc;
  const safeScanVideo = isVideo && !posterSrc;
  const mediaScanKey = hash ? `m:${hash}` : hdHash ? `m:${hdHash}` : safeScanSrc ? `u:${safeScanSrc}` : `e:${event.id}`;
  const viewerSrc = isVideo ? hdUrl || playbackSrc || mediaSrc : mediaSrc;

  const where = trustLabel(trust, swarm);
  const sensitive = mine ? null : sensitiveOf(event.tags, event.content) ?? (flagged ? 'nsfw' : null);
  const stranger = !mine && trust >= 2;

  function openViewer() {
    setViewer(true);
    void loadHd();
  }

  function goThread(intent: 'read' | 'reply' = 'read') {
    const dest = quoted ?? original ?? note;
    if (inThread && !nested) {
      if (intent === 'reply') setThreadParent({ id: event.id, pubkey: event.pubkey });
      return;
    }
    void openThread(dest.event.id, intent, { id: dest.event.id, pubkey: dest.event.pubkey });
  }

  const swipe = useSideSwipe('left', () => {
    const dest = original ?? note;
    void openThread(dest.event.id, 'read', { id: dest.event.id, pubkey: dest.event.pubkey });
  });

  // Publication retirée par signalement, auteur bloqué, ou sensible en mode « Masquer ».
  if (hiddenByReport || banned || (sensitive && nsfwMode === 'hide')) return null;
  const veiled = Boolean(sensitive) && !unveiled && (sensitive === 'gore' || nsfwMode === 'blur');

  if (onRead) {
    const summary = veiled ? 'Contenu sensible' : originalGone ? 'Publication retirée' :
      isRepost ? t('note.shared') : text || (voice ? 'Message vocal' : 'Média');
    return (
      <button type="button" className="flow-summary" onClick={e => onRead(e.currentTarget.closest('.flow-item'))}>
        <Avatar pubkey={event.pubkey} picture={profile?.picture} name={name} size={34} />
        <span><small>{name} · {relativeTime(event.created_at)}</small><strong>{summary}</strong></span>
        <span aria-hidden>›</span>
      </button>
    );
  }

  const menu: MenuItem[] = [];
  const sources = mode === 'thread' && !veiled && !originalGone && !original
    ? [...new Set(splitLinks(text).flatMap(part => 'url' in part ? [part.url] : []))] : [];
  const noteLink = text ? firstUrl(text) : null;
  if (!veiled && text) {
    menu.push({
      label: 'Copier le texte',
      icon: 'copy',
      onSelect: () => void copyText(text).then((ok) => toast(ok ? 'Copié' : 'Copie impossible')),
    });
  }
  if (!veiled && noteLink) {
    menu.push({
      label: 'Copier le lien',
      icon: 'copy',
      onSelect: () => void copyText(noteLink).then((ok) => toast(ok ? 'Lien copié' : 'Copie impossible')),
    });
  }
  if (!veiled && !original && !originalGone && !voice && mediaSrc) {
    menu.push({
      label: 'Télécharger',
      icon: 'download',
      onSelect: () =>
        void downloadMedia(hdUrl || mediaSrc, `glimium-${event.id.slice(0, 8)}`).then((ok) =>
          toast(ok ? 'Téléchargé' : 'Téléchargement impossible'),
        ),
    });
  }
  if (!nested) {
    if (mine) menu.push({ label: t('note.delete'), icon: 'trash', danger: true, onSelect: () => setConfirmDrop(true) });
    else {
      if (following) menu.push({ label: t('note.unfollow'), icon: 'close', onSelect: () => void unfollow(event.pubkey) });
      menu.push({ label: t('note.mute'), icon: 'eye-off', onSelect: () => void mutePerson(event.pubkey) });
      menu.push({ label: t('report.action'), icon: 'flag', danger: true, onSelect: () => setReporting(true) });
    }
  }
  // Le bouton « Suivre » disparaît une fois la personne suivie (un « ✓ » le remplace un court instant).
  const showFollow = !mine && !compact && viewing !== event.pubkey && (!following || justFollowed);

  const needsClamp = !inThread && !expanded && (text.length > 320 || text.split('\n').length > 6);
  const displayText = needsClamp
    ? (() => {
        const lines = text.split('\n');
        let slice = lines.length > 6 ? lines.slice(0, 6).join('\n') : text;
        if (slice.length > 320) {
          const cut = slice.slice(0, 320);
          const sp = cut.lastIndexOf(' ');
          slice = (sp > 220 ? cut.slice(0, sp) : cut).trimEnd();
        }
        return `${slice.trimEnd()}…`;
      })()
    : text;

  const showTopReply = mode === 'feed' && Boolean(topReply) && !veiled;

  const card = (
    <article
      ref={ref}
      {...(mode === 'feed' && !veiled ? swipe : {})}
      className={`note ${nested ? 'note-embed' : ''} ${preview ? 'note-preview' : compact && !nested ? 'note-compact' : ''} ${showTopReply ? 'note-has-reply' : ''}`}
    >
      <div className="note-av-col">
        <button type="button" onClick={() => void openPerson(event.pubkey)} className="note-av" aria-label={name}>
          <Avatar pubkey={event.pubkey} picture={profile?.picture} name={name} size={nested ? 28 : preview ? 38 : compact ? 34 : 42} />
        </button>
        {showTopReply ? <span className="note-thread-line" aria-hidden /> : null}
      </div>
      <div className="note-main">
        <header className="note-head">
          <button type="button" onClick={() => void openPerson(event.pubkey)} className="note-who">
            <span className="note-name">{name}</span>
            <span className="note-meta">
              {relativeTime(event.created_at)}
              {isRepost ? ` · ${t('note.shared')}` : ''}
              {where ? ` · ${where}` : ''}
            </span>
          </button>
          {showFollow ? (
            <button
              type="button"
              data-on={following}
              disabled={following}
              onClick={() => {
                setJustFollowed(true);
                window.setTimeout(() => setJustFollowed(false), 1400);
                void follow(event.pubkey);
              }}
              className="follow-pill"
            >
              <Icon name={following ? 'check' : 'plus'} className="h-3.5 w-3.5" />
              {following ? t('note.followed') : t('note.follow')}
            </button>
          ) : null}
          <MoreMenu items={menu} label={t('note.more')} />
        </header>
        {pocOk ? (
          <span className="tag-chip warm mt-1">
            <Icon name="check" className="h-3 w-3" />
            Photo authentique
          </span>
        ) : null}

        {veiled ? (
          <div className="note-veil">
            <span>
              <span aria-hidden>⚠️ </span>
              {t(sensitive === 'gore' ? 'safety.note.gore' : 'safety.note.sensitive')}
            </span>
            <button type="button" className="btn btn-light btn-sm" onClick={() => setUnveiled(true)}>
              {t('safety.reveal')}
            </button>
          </div>
        ) : original && !originalGone ? (
          <div className="note-share">
            {quoted ? <NoteCard note={quoted} mode="embedded" /> : null}
            <NoteCard note={original} mode="embedded" />
          </div>
        ) : originalGone ? (
          <p className="note-body text-mute">Cette publication a été retirée</p>
        ) : text ? (
          // Une <div> plutôt qu'un <button> : un lien ne peut pas être placé dans un bouton, et la sélection texte marche.
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (hasActiveSelection()) return;
              goThread('read');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                goThread('read');
              }
            }}
            className="note-body"
          >
            <RichText text={displayText} onTag={(tag) => setSearch(tag)} />
            {needsClamp ? (
              <button
                type="button"
                className="note-read-more"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded(true);
                }}
              >
                Voir plus
              </button>
            ) : null}
          </div>
        ) : isRepost ? (
          <p className="note-body text-mute">La publication arrive…</p>
        ) : null}

        {veiled ? null : !original && !originalGone && voice ? (
          <div className="mt-3">
            <VoicePlayer
              src={previewUrl || urls[0] || null}
              duration={voiceDur}
              seed={event.id}
              loading={Boolean(hash) && !previewUrl && !urls[0]}
            />
          </div>
        ) : !original && !originalGone && playingInline && isVideo && viewerSrc ? (
          <div className="note-media note-media-video">
            <video
              ref={inlineVideoRef}
              src={viewerSrc}
              poster={posterSrc}
              controls
              autoPlay
              playsInline
              preload="auto"
              className="max-h-[24rem] w-full bg-black object-contain sm:max-h-[30rem]"
              onError={() => {
                setPlayingInline(false);
                setVideoBroken(true);
              }}
            />
            <button
              type="button"
              className="note-video-expand"
              aria-label={t('note.expand')}
              title="Ouvrir en grand"
              onClick={() => {
                inlineVideoRef.current?.pause();
                openViewer();
              }}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              </svg>
            </button>
          </div>
        ) : !original && !originalGone && (ghost || mediaSrc) ? (
          <button
            type="button"
            onClick={() => {
              if (isVideo && viewerSrc) {
                void loadHd();
                setPlayingInline(true);
                return;
              }
              return mediaSrc ? openViewer() : goThread('read');
            }}
            aria-label={isVideo ? 'Lire la vidéo' : mediaSrc ? t('note.expand') : t('note.open')}
            className="note-media"
            style={{ background: ghost && !stranger ? `url(${ghost}) center/cover` : undefined, minHeight: compact ? 120 : 180 }}
          >
            {showMedia && mediaSrc && !isVideo ? (
              <SafeMedia src={mediaSrc === ghost ? null : mediaSrc} cacheKey={mediaScanKey} sensitive={unveiled ? null : sensitive} stranger={stranger} compact={compact}>
                <img onLoad={e => illuminate(e.currentTarget)} src={mediaSrc} alt="" loading="lazy" decoding="async" className="max-h-[24rem] w-full object-cover sm:max-h-[30rem]" />
              </SafeMedia>
            ) : showMedia && mediaSrc && isVideo && posterSrc ? (
              <SafeMedia src={posterSrc} cacheKey={`${mediaScanKey}:poster`} sensitive={unveiled ? null : sensitive} stranger={stranger} compact={compact}>
                <img onLoad={e => illuminate(e.currentTarget)} src={posterSrc} alt="" loading="lazy" decoding="async" className="max-h-[24rem] w-full object-cover sm:max-h-[30rem]" />
                <span className="note-video-play" aria-hidden>
                  <svg viewBox="0 0 24 24" className="h-7 w-7 translate-x-[1.5px]" fill="currentColor">
                    <path d="M8 5.14v14l11-7-11-7z" />
                  </svg>
                </span>
              </SafeMedia>
            ) : showMedia && mediaSrc && isVideo && !videoBroken ? (
              <SafeMedia
                src={safeScanSrc}
                video={safeScanVideo}
                cacheKey={mediaScanKey}
                sensitive={unveiled ? null : sensitive}
                stranger={stranger}
                compact={compact}
              >
                <video
                  src={playbackSrc ?? mediaSrc}
                  muted
                  playsInline
                  preload="metadata"
                  className="max-h-[32rem] w-full object-cover"
                  onError={() => setVideoBroken(true)}
                />
                <span className="note-video-play" aria-hidden>
                  <svg viewBox="0 0 24 24" className="h-7 w-7 translate-x-[1.5px]" fill="currentColor">
                    <path d="M8 5.14v14l11-7-11-7z" />
                  </svg>
                </span>
              </SafeMedia>
            ) : ghost && stranger ? (
              <div className="flex h-44 items-center justify-center text-[14px] text-mute">{t('safety.checking')}</div>
            ) : ghost ? (
              <img src={ghost} alt="" className="w-full scale-110 object-cover opacity-80 blur-[6px]" />
            ) : (
              <div className="flex h-44 items-center justify-center text-[14px] text-mute">La photo arrive…</div>
            )}
          </button>
        ) : null}

        {!veiled && !original && !originalGone && quoted ? (
          <div className="note-share">
            <NoteCard note={quoted} mode="embedded" />
          </div>
        ) : null}

        {reporting ? (
          <ReportSheet pubkey={event.pubkey} name={name} eventId={event.id} onClose={() => setReporting(false)} />
        ) : null}

        {viewer && viewerSrc ? (
          <Lightbox src={viewerSrc} video={isVideo} name={`glimium-${event.id.slice(0, 8)}`} onClose={() => setViewer(false)} />
        ) : null}

        {confirmDrop ? (
          <div className="note-confirm">
            <span>{t('note.dropAsk')}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDrop(false)}>
              {t('note.cancel')}
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void deleteNote(event.id).then(() => setConfirmDrop(false))}>
              <Icon name="trash" className="h-4 w-4" />
              {t('note.delete')}
            </button>
          </div>
        ) : null}

        {sources.length > 0 && (
          <details className="flow-details">
            <summary>Liens de la publication</summary>
            {sources.map(url => <div key={url}><RichText text={url} /></div>)}
          </details>
        )}
        {nested ? null : (
          <footer className="note-actions">
            <button
              type="button"
              aria-pressed={target.liked}
              aria-label={t('note.like')}
              onClick={() => void react(target.event.id, target.event.pubkey)}
              className={target.liked ? 'is-liked' : ''}
            >
              <Icon key={target.liked ? 'on' : 'off'} name={target.liked ? 'liked' : 'heart'} className="h-[19px] w-[19px]" />
              <span>{target.likes || ''}</span>
            </button>
            <button type="button" aria-label={t('note.reply')} onClick={() => goThread('reply')}>
              <Icon name="comment" className="h-[19px] w-[19px]" />
              <span>{target.replies || ''}</span>
            </button>
            <MoreMenu
              label={t('note.repost')}
              triggerClassName={target.reposted ? 'is-reposted' : ''}
              pressed={target.reposted}
              items={[
                {
                  label: target.reposted ? 'Republier encore' : 'Republier',
                  icon: 'share',
                  onSelect: () => void repost(target.event.id, target.event.pubkey),
                },
                {
                  label: 'Citer',
                  icon: 'comment',
                  onSelect: () => openQuote(target),
                },
              ]}
            >
              <Icon key={target.reposted ? 'on' : 'off'} name="share" className="h-[19px] w-[19px]" />
              <span>{target.reposts || ''}</span>
            </MoreMenu>
          </footer>
        )}
      </div>
    </article>
  );

  if (!showTopReply || !topReply) return card;

  return (
    <div className="note-thread">
      {card}
      <NoteCard note={topReply} mode="preview" />
      {target.replies > 1 ? (
        <button type="button" onClick={() => goThread('read')} className="note-more-replies">
          Voir les {target.replies} réponses
        </button>
      ) : null}
    </div>
  );
}
