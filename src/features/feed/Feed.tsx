import { useFlow } from './flow';
import './flow.css';
import { t } from '@/lib/i18n';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '@/store/app';
import { useChat } from '@/store/chat';
import { useStatus } from '@/store/status';
import { NoteCard } from '@/features/feed/NoteCard';
import { Avatar } from '@/ui/avatar';
import { Icon, Mark } from '@/ui/icons';
import { displayName } from '@/lib/display';

/** Moment de la visite précédente : tout ce qui est plus ancien a déjà été vu. Lu une fois par ouverture. */
const SEEN_KEY = 'glimium.feed.seen';
let previousVisit: number | null = null;
function lastVisit(): number {
  if (previousVisit === null) {
    try {
      previousVisit = Number(localStorage.getItem(SEEN_KEY)) || 0;
    } catch {
      previousVisit = 0;
    }
  }
  return previousVisit;
}
function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, String(Math.floor(Date.now() / 1000)));
  } catch {
    /* stockage indisponible : pas de repère, rien de grave */
  }
}

/** « Tes proches », façon MSN : les gens suivis ou avec qui on parle, avec leur humeur du moment. */
function CloseRow() {
  const follows = useApp((s) => s.follows);
  const profiles = useApp((s) => s.profiles);
  const self = useApp((s) => s.pubkey);
  const openMessages = useApp((s) => s.openMessages);
  const threads = useChat((s) => s.threads);
  const blocked = useChat((s) => s.blocked);
  const status = useStatus((s) => s.byPubkey);
  const fetch = useStatus((s) => s.fetch);

  const people = useMemo(() => {
    const last = (p: string) => threads[p]?.[threads[p]!.length - 1]?.created_at ?? 0;
    const all = new Set([...Object.keys(threads), ...follows]);
    return [...all]
      .filter((p) => p !== self && !blocked[p] && /^[0-9a-f]{64}$/.test(p))
      .map((p) => ({ p, score: Math.max(last(p), status[p]?.mood || status[p]?.music ? status[p]!.at : 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 16)
      .map((x) => x.p);
  }, [follows, threads, status, self, blocked]);

  useEffect(() => {
    if (people.length) void fetch(people);
  }, [people, fetch]);

  if (people.length === 0) return null;
  return (
    <section className="close-row" aria-label={t('feed.close')}>
      <div className="close-track" data-noswipe>
        {people.map((p) => {
          const st = status[p];
          const mood = st?.music ? `🎵 ${st.music}` : st?.mood;
          const name = displayName(profiles[p], p);
          return (
            <button key={p} type="button" className="close-item" onClick={() => openMessages(p)} title={mood || name}>
              <span className={`close-ring ${mood ? 'has-mood' : ''}`}>
                <Avatar pubkey={p} picture={profiles[p]?.picture} name={name} size={54} />
              </span>
              <span className="close-name">{name.split(' ')[0]}</span>
              {mood ? <span className="close-mood">{mood}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function Feed() {
  const toggleCompose = useApp((s) => s.toggleCompose);
  const toggleStudio = useApp((s) => s.toggleStudio);
  const notes = useApp((s) => s.notes);
  const sort = useApp((s) => s.sort);
  const setSort = useApp((s) => s.setSort);
  const search = useApp((s) => s.search);
  const setSearch = useApp((s) => s.setSearch);
  const hits = useApp((s) => s.hits);
  const weights = useApp((s) => s.weights);
  const setWeights = useApp((s) => s.setWeights);
  const pubkey = useApp((s) => s.pubkey);
  const me = useApp((s) => (s.pubkey ? s.profiles[s.pubkey] : undefined));
  const [showTuner, setShowTuner] = useState(false);
  const [searching, setSearching] = useState(Boolean(search));
  const [hidden, setHidden] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { quick, switchView } = useFlow(scrollRef, notes);
  const lastY = useRef(0);
  const seen = lastVisit();

  useEffect(() => {
    if (search) {
      setSearching(true);
      setHidden(false);
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [search]);

  function scrollToTop() {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // On retient la visite au départ (changement d'onglet, appli en arrière-plan).
  useEffect(() => {
    const onHide = () => document.hidden && markSeen();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      markSeen();
    };
  }, []);

  // Repère « Tu es à jour » : seulement en ordre chronologique, avec du neuf au-dessus et du vu en dessous.
  const cut = useMemo(() => {
    if (sort !== 'chrono' || !seen) return -1;
    const i = notes.findIndex((n) => n.event.created_at <= seen);
    return i > 0 ? i : -1;
  }, [notes, seen, sort]);

  return (
    <div
      ref={scrollRef}
      className={quick ? "scroll flow quick" : "scroll flow"}
      onScroll={(e) => {
        const y = e.currentTarget.scrollTop;
        setShowTop(y > 520);
        if (Math.abs(y - lastY.current) < 6) return;
        // La barre du haut se range quand on descend et revient dès qu'on remonte.
        setHidden(y > lastY.current && y > 120 && !showTuner && !searching);
        lastY.current = y;
      }}
    >
      <div className={`feed-top ${hidden ? 'is-hidden' : ''}`}>
        <div className="feed-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={sort === 'edge'}
            onClick={() => (sort === 'edge' ? scrollToTop() : setSort('edge'))}
          >
            {t('feed.forYou')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sort === 'chrono'}
            onClick={() => (sort === 'chrono' ? scrollToTop() : setSort('chrono'))}
          >
            {t('feed.recent')}
          </button>
          <span className="feed-tabs-end">
            <button type="button" className="icon-btn flow-toggle" aria-pressed={quick}
              title={quick ? 'Lecture' : 'Vue rapide'} aria-label="Vue rapide" onClick={() => switchView()}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d={quick ? 'M4 5h16M4 12h16M4 19h16' : 'M3 10v4M8 7v10M13 3v18M18 7v10M23 10v4'} />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('feed.searchOpen')}
              aria-pressed={searching}
              onClick={() => {
                if (searching) setSearch('');
                setSearching((v) => !v);
              }}
            >
              <Icon name={searching ? 'close' : 'search'} className="h-5 w-5" />
            </button>
            {sort === 'edge' ? (
              <button type="button" className="icon-btn" aria-label={t('feed.tuneLabel')} aria-pressed={showTuner} onClick={() => setShowTuner((v) => !v)}>
                <Icon name="tune" className="h-5 w-5" />
              </button>
            ) : null}
          </span>
        </div>

        {searching ? (
          <div className="search feed-search">
            <Icon name="search" />
            <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('feed.search')} placeholder={t('feed.searchPh')} />
          </div>
        ) : null}

        {sort === 'edge' && showTuner ? (
          <div className="tuner">
            <p className="text-[13px]">{t('feed.tune')}</p>
            <label>
              <span className="text-ink">{t('feed.news')}</span>
              <input type="range" min={0.4} max={2} step={0.1} value={weights.recentBoost} onChange={(e) => void setWeights({ recentBoost: Number(e.target.value) })} />
            </label>
            <label>
              <span className="text-ink">{t('feed.debates')}</span>
              <input type="range" min={0.3} max={2} step={0.1} value={weights.debateDamp} onChange={(e) => void setWeights({ debateDamp: Number(e.target.value) })} />
            </label>
            <label>
              <span className="text-ink">{t('feed.photos')}</span>
              <input type="range" min={0.3} max={2} step={0.1} value={weights.mediaBoost} onChange={(e) => void setWeights({ mediaBoost: Number(e.target.value) })} />
            </label>
            <label style={{ gridTemplateColumns: 'auto 1fr' }}>
              <input type="checkbox" checked={weights.hidePolitics} onChange={(e) => void setWeights({ hidePolitics: e.target.checked })} />
              <span className="text-ink">{t('feed.lessPolitics')}</span>
            </label>
          </div>
        ) : null}
      </div>

      {searching && hits.length > 0 ? (
        <ul className="feed-hits">
          {hits.map((h) => (
            <li key={h.id}>
              {h.kind === 'profile' ? (
                <button type="button" onClick={() => void useApp.getState().openPerson(h.id)} className="feed-hit">
                  <p className="font-bold">{h.title}</p>
                  <p className="text-[14px] text-mute">{h.snippet}</p>
                </button>
              ) : (
                <div className="feed-hit">
                  <p className="font-bold">{h.title}</p>
                  <p className="text-[14px] text-mute">{h.snippet}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {searching ? null : (
        <>
          <div className="composer-row">
            {pubkey ? <Avatar pubkey={pubkey} picture={me?.picture} name={displayName(me, pubkey)} size={40} /> : null}
            <button type="button" className="composer-pill" onClick={() => toggleCompose(true)}>
              {t('feed.prompt')}
            </button>
            <button type="button" className="icon-btn" aria-label="Publier une photo" onClick={() => toggleStudio(true)}>
              <Icon name="image" className="h-[22px] w-[22px] text-brass" />
            </button>
          </div>
          <CloseRow />
        </>
      )}

      {notes.length === 0 ? (
        <div className="empty">
          <Mark size={64} className="empty-candle" />
          <h2>{t('feed.empty.title')}</h2>
          <p>{t('feed.empty.body')}</p>
          <button type="button" className="btn btn-light" onClick={() => toggleCompose(true)}>
            Écrire ma première publication
          </button>
        </div>
      ) : (
        <>
          {notes.map((n, i) => (
            <Fragment key={n.event.id}>
              {i === cut ? (
                <div className="caught-up" role="separator">
                  <span className="caught-up-ico">
                    <Icon name="check" className="h-4 w-4" />
                  </span>
                  <span>
                    <strong>{t('feed.caughtUp')}</strong>
                    {t('feed.caughtUpSub')}
                  </span>
                </div>
              ) : null}
              <div className="flow-item">
                <NoteCard note={n} onRead={quick ? switchView : undefined} />
              </div>
            </Fragment>
          ))}
          <div className="feed-end" aria-hidden>
            <Mark size={28} />
          </div>
        </>
      )}
      {showTop ? (
        <button type="button" className="feed-top-btn" onClick={scrollToTop} aria-label="Remonter en haut" title="Remonter en haut">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
