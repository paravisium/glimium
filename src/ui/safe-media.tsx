import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMediaVerdict } from '@/core/safety/classifier';
import { useSafety } from '@/store/safety';
import { t } from '@/lib/i18n';

/**
 * Enveloppe un média (image, vidéo) :
 *  - contenu adulte (déclaré, signalé ou détecté sur l’appareil) → masqué ou flouté selon le réglage ;
 *  - gore → toujours derrière un avertissement (ou masqué) ;
 *  - image d’un inconnu → floue jusqu’au tap.
 */
export function SafeMedia({
  src,
  video = false,
  sensitive = null,
  stranger = false,
  compact = false,
  cacheKey,
  onShown,
  pendingView,
  children,
}: {
  src: string | null | undefined;
  video?: boolean;
  sensitive?: 'nsfw' | 'gore' | null;
  stranger?: boolean;
  compact?: boolean;
  /** Clé stable (hash média, id note…) — évite de rescanner à chaque blob: URL. */
  cacheKey?: string;
  /** Appelé une fois quand le média est réellement visible (ou masqué pour de bon). */
  onShown?: () => void;
  /** Affiché pendant l’analyse à la place du flou (ex. la mosaïque de réception). */
  pendingView?: ReactNode;
  children: ReactNode;
}) {
  const nsfw = useSafety((s) => s.nsfw);
  const scan = useSafety((s) => s.scan);
  const blurStrangers = useSafety((s) => s.blurStrangers);
  const [revealed, setRevealed] = useState(false);
  const needScan = scan && nsfw !== 'show' && !sensitive;
  const verdict = useMediaVerdict(src, needScan, video, cacheKey);

  const gore = sensitive === 'gore';
  const adult = sensitive === 'nsfw' || verdict === 'nsfw';
  const hideAll = (adult || gore) && nsfw === 'hide';
  const cover = !revealed && ((gore && nsfw !== 'hide') || (adult && nsfw === 'blur'));
  const pending = !revealed && verdict === 'pending' && !hideAll;
  const strangerBlur = !revealed && stranger && blurStrangers;
  const settled = hideAll || (!cover && !pending && !strangerBlur);
  const told = useRef(false);
  useEffect(() => {
    if (settled && !told.current) {
      told.current = true;
      onShown?.();
    }
  }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps

  if (hideAll) {
    return (
      <span className={`safe-gone ${compact ? 'compact' : ''}`} role="note">
        <span aria-hidden>🚫</span> {t(gore ? 'safety.hidden.gore' : 'safety.hidden')}
      </span>
    );
  }
  if (!cover && !pending && !strangerBlur) return <>{children}</>;
  if (pending && !cover && pendingView) return <>{pendingView}</>;

  const stop = (e: { stopPropagation: () => void; preventDefault: () => void }) => {
    e.stopPropagation();
    e.preventDefault();
  };
  return (
    <span className={`safe-wrap ${compact ? 'compact' : ''}`} onClick={stop}>
      <span className="safe-blur" aria-hidden>
        {children}
      </span>
      <span className="safe-over">
        {pending ? (
          <span className="safe-msg">{t('safety.checking')}</span>
        ) : cover ? (
          <>
            <span className="safe-msg">
              <span aria-hidden>⚠️</span> {t(gore ? 'safety.hidden.gore' : 'safety.hidden')}
            </span>
            <Reveal onReveal={() => setRevealed(true)}>{t('safety.reveal')}</Reveal>
          </>
        ) : (
          <>
            <span className="safe-msg">{t('safety.stranger')}</span>
            <Reveal onReveal={() => setRevealed(true)}>{t('safety.stranger.show')}</Reveal>
          </>
        )}
      </span>
    </span>
  );
}

/** Bouton sans <button> : le média vit souvent déjà dans un bouton (bulle, carte). */
function Reveal({ onReveal, children }: { onReveal: () => void; children: ReactNode }) {
  return (
    <span
      role="button"
      tabIndex={0}
      className="btn btn-light btn-sm"
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onReveal();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.stopPropagation();
          e.preventDefault();
          onReveal();
        }
      }}
    >
      {children}
    </span>
  );
}
