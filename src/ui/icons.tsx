import { useId } from 'react';

export type IconName =
  | 'fil'
  | 'place'
  | 'salons'
  | 'mail'
  | 'toi'
  | 'plus'
  | 'cam'
  | 'heart'
  | 'liked'
  | 'share'
  | 'search'
  | 'close'
  | 'tune'
  | 'lock'
  | 'check'
  | 'mic'
  | 'play'
  | 'pause'
  | 'image'
  | 'back'
  | 'comment'
  | 'send'
  | 'flame'
  | 'shield'
  | 'key'
  | 'qr'
  | 'network'
  | 'eye-off'
  | 'alert'
  | 'pen'
  | 'trash'
  | 'flag'
  | 'phone'
  | 'video'
  | 'mic-off'
  | 'video-off'
  | 'flip'
  | 'gear'
  | 'palette'
  | 'chevron'
  | 'more'
  | 'user-plus'
  | 'update'
  | 'users'
  | 'copy'
  | 'download'
  | 'zoom-in'
  | 'zoom-out'
  | 'paperclip';

export function Icon({ name, className = 'h-5 w-5' }: { name: IconName; className?: string }) {
  const p = { strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      {name === 'fil' ? <path {...p} d="M4 6.5h16M4 12h11M4 17.5h14" /> : null}
      {name === 'salons' || name === 'place' ? (
        /* une arche : une salle où l’on se réunit */
        <path {...p} d="M4 20V11a8 8 0 0 1 16 0v9M4 20h16M9 20v-5a3 3 0 0 1 6 0v5" />
      ) : null}
      {name === 'mail' ? (
        <path {...p} d="M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-4.5 3.5V17.5H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z" />
      ) : null}
      {name === 'toi' ? (
        <>
          <circle cx="12" cy="8" r="3.6" />
          <path {...p} d="M4.5 20c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5" />
        </>
      ) : null}
      {name === 'plus' ? <path {...p} d="M12 5v14M5 12h14" /> : null}
      {name === 'more' ? (
        <>
          <circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </>
      ) : null}
      {name === 'user-plus' ? (
        <>
          <circle cx="10" cy="8" r="3.4" />
          <path {...p} d="M3.5 20c1.3-3.2 3.7-4.8 6.5-4.8s4.2.8 5.4 2.4M18 9v6M15 12h6" />
        </>
      ) : null}
      {name === 'update' ? (
        <path {...p} d="M4 12a8 8 0 0 1 13.66-5.66M20 12a8 8 0 0 1-13.66 5.66M4 4v5h5M20 20v-5h-5" />
      ) : null}
      {name === 'users' ? (
        <>
          <circle cx="9" cy="8" r="3.2" />
          <path {...p} d="M2.8 19.5c1.2-3 3.4-4.5 6.2-4.5s5 1.5 6.2 4.5" />
          <path {...p} d="M15.5 5.3a3.2 3.2 0 0 1 0 6.1M19 19.5c-.5-2.3-1.6-3.8-3.3-4.6" />
        </>
      ) : null}
      {name === 'pen' ? <path {...p} d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /> : null}
      {name === 'flame' ? (
        <path
          {...p}
          d="M12 21c-3.6 0-6-2.5-6-5.8 0-3.6 2.8-5.6 3.8-9.2.2-.8 1.2-1 1.6-.3 2 3.2 6.6 5.3 6.6 9.6 0 3.2-2.4 5.7-6 5.7zM12 21c-1.5 0-2.6-1.1-2.6-2.6 0-1.8 1.6-2.6 2.6-4.4 1 1.8 2.6 2.6 2.6 4.4 0 1.5-1.1 2.6-2.6 2.6z"
        />
      ) : null}
      {name === 'cam' ? (
        <>
          <path {...p} d="M4 8h3l2-2.5h6L17 8h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z" />
          <circle cx="12" cy="13.5" r="3.4" />
        </>
      ) : null}
      {name === 'heart' ? <path {...p} d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" /> : null}
      {name === 'liked' ? (
        <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" fill="currentColor" stroke="none" />
      ) : null}
      {name === 'share' ? <path {...p} d="M7 7l-3 3 3 3M4 10h10a6 6 0 0 1 6 6v2M17 4l3 3-3 3" /> : null}
      {name === 'search' ? (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path {...p} d="M20 20l-4-4" />
        </>
      ) : null}
      {name === 'close' ? <path {...p} d="M6.5 6.5l11 11M17.5 6.5l-11 11" /> : null}
      {name === 'tune' ? (
        <>
          <path {...p} d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </>
      ) : null}
      {name === 'lock' ? (
        <>
          <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
          <path {...p} d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
        </>
      ) : null}
      {name === 'gear' ? (
        <>
          <circle {...p} cx="12" cy="12" r="3" />
          <path {...p} d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </>
      ) : null}
      {name === 'palette' ? (
        <>
          <path {...p} d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3z" />
          <circle cx="7.5" cy="11" r="1.2" fill="currentColor" />
          <circle cx="10" cy="7" r="1.2" fill="currentColor" />
          <circle cx="14.5" cy="7" r="1.2" fill="currentColor" />
        </>
      ) : null}
      {name === 'chevron' ? <path {...p} d="M9 6l6 6-6 6" /> : null}
      {name === 'phone' ? <path {...p} d="M5.5 3.5h3l1.8 4.6-2.3 1.4a11.5 11.5 0 0 0 6.5 6.5l1.4-2.3 4.6 1.8v3a2 2 0 0 1-2.1 2A16.5 16.5 0 0 1 3.5 5.6a2 2 0 0 1 2-2.1z" /> : null}
      {name === 'video' ? <path {...p} d="M3.5 7.5A2.5 2.5 0 0 1 6 5h7.5A2.5 2.5 0 0 1 16 7.5v9a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5zM16 10.5l4.5-2.7v8.4L16 13.5" /> : null}
      {name === 'video-off' ? <path {...p} d="M3.5 7.5A2.5 2.5 0 0 1 6 5h7.5A2.5 2.5 0 0 1 16 7.5v9a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5zM16 10.5l4.5-2.7v8.4L16 13.5M3 3l18 18" /> : null}
      {name === 'mic-off' ? <path {...p} d="M9 9v2.5a3 3 0 0 0 5.2 2M15 9.4V6a3 3 0 0 0-5.8-1M5.5 11a6.5 6.5 0 0 0 11 4.6M18.5 11a6.4 6.4 0 0 1-.4 2.2M12 17.5V21M3 3l18 18" /> : null}
      {name === 'flip' ? <path {...p} d="M4.5 9.5A8 8 0 0 1 18 6.2L20 8M19.5 14.5A8 8 0 0 1 6 17.8L4 16M20 4v4h-4M4 20v-4h4" /> : null}
      {name === 'flag' ? <path {...p} d="M5 21V4m0 0h11l-1.8 4L16 12H5" /> : null}
      {name === 'shield' ? <path {...p} d="M12 3l7.5 3v5.5c0 4.6-3.2 8-7.5 9.5-4.3-1.5-7.5-4.9-7.5-9.5V6L12 3zM8.8 12l2.2 2.2 4.4-4.4" /> : null}
      {name === 'key' ? (
        <>
          <circle cx="8" cy="14" r="4" />
          <path {...p} d="M11 11.5L20 3M16.5 6.5l2.5 2.5M14 9l2 2" />
        </>
      ) : null}
      {name === 'qr' ? (
        <path {...p} d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2M18 18h2v2" />
      ) : null}
      {name === 'network' ? (
        <>
          <circle cx="12" cy="5" r="2" />
          <circle cx="5" cy="18" r="2" />
          <circle cx="19" cy="18" r="2" />
          <path {...p} d="M11 6.8L6 16.2M13 6.8l5 9.4M7 18h10" />
        </>
      ) : null}
      {name === 'eye-off' ? (
        <path {...p} d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0 1 12 6c5 0 8.5 4.3 9.5 6-.5.9-1.6 2.4-3.2 3.7M6.6 7.6C4.6 8.9 3.2 10.8 2.5 12c1 1.7 4.5 6 9.5 6 1.5 0 2.9-.4 4.1-1M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      ) : null}
      {name === 'alert' ? <path {...p} d="M12 3.5l9.5 16.5h-19L12 3.5zM12 10v4.5M12 17.5v.1" /> : null}
      {name === 'check' ? <path {...p} d="M5.5 12.5l4 4 9-9" /> : null}
      {name === 'mic' ? (
        <>
          <rect x="9" y="3.5" width="6" height="11" rx="3" />
          <path {...p} d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
        </>
      ) : null}
      {name === 'image' ? (
        <>
          <rect x="3" y="4.5" width="18" height="15" rx="3" />
          <circle cx="9" cy="10" r="1.7" />
          <path {...p} d="M3.5 17l5-4.5 4 3.5 3-2.5 5 4" />
        </>
      ) : null}
      {name === 'back' ? <path {...p} d="M15 5l-7 7 7 7" /> : null}
      {name === 'comment' ? (
        <path {...p} d="M20 11.5c0 4-3.6 7-8 7-1.2 0-2.3-.2-3.3-.6L4 19.5l1.3-3.6C4.5 14.7 4 13.2 4 11.5c0-4 3.6-7 8-7s8 3 8 7z" />
      ) : null}
      {name === 'send' ? <path {...p} d="M4 11.5l16-7.5-7.5 16-2-7-6.5-1.5z" /> : null}
      {name === 'play' ? <path d="M8.5 6.5l10 5.5-10 5.5v-11z" fill="currentColor" stroke="none" /> : null}
      {name === 'pause' ? <path d="M7.5 6.5h3.2v11H7.5zM13.3 6.5h3.2v11h-3.2z" fill="currentColor" stroke="none" /> : null}
      {name === 'trash' ? (
        <>
          <path {...p} d="M5 7h14M9.5 7V5h5v2M8 7l.8 13h6.4L16 7" />
          <path {...p} d="M10 11v6M14 11v6" />
        </>
      ) : null}
      {name === 'copy' ? (
        <>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path {...p} d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
        </>
      ) : null}
      {name === 'download' ? (
        <path {...p} d="M12 4v11m0 0l-4-4m4 4l4-4M4 18.5h16" />
      ) : null}
      {name === 'zoom-in' ? (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path {...p} d="M20 20l-4-4M11 8v6M8 11h6" />
        </>
      ) : null}
      {name === 'zoom-out' ? (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path {...p} d="M20 20l-4-4M8 11h6" />
        </>
      ) : null}
      {name === 'paperclip' ? (
        <path {...p} d="M21.44 11.05l-8.49 8.49a5.5 5.5 0 0 1-7.78-7.78l8.49-8.49a3.5 3.5 0 0 1 4.95 4.95l-8.49 8.49a1.5 1.5 0 0 1-2.12-2.12l7.78-7.78" />
      ) : null}
    </svg>
  );
}

/**
 * Le symbole Glimium : une bulle de conversation qui abrite une lueur (« glim »).
 * La bulle suit la couleur du texte (thème clair ou sombre), la lueur reste chaude.
 */
export function Mark({ size = 32, className = '' }: { size?: number; className?: string }) {
  /* identifiants uniques : sinon un logo masqué (barre latérale sur mobile) efface le dégradé des autres */
  const uid = useId().replace(/:/g, '');
  const halo = `mk-halo-${uid}`;
  const glint = `mk-glint-${uid}`;
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={`mark ${className}`} aria-hidden>
      <defs>
        <radialGradient id={halo} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#F2B544" stopOpacity=".55" />
          <stop offset="1" stopColor="#F2B544" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={glint} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFE3A3" />
          <stop offset=".55" stopColor="#F2B544" />
          <stop offset="1" stopColor="#E8742C" />
        </linearGradient>
      </defs>
      <circle className="mark-halo" cx="24" cy="21" r="15" fill={`url(#${halo})`} style={{ transformOrigin: '24px 21px' }} />
      <path
        d="M13 6h22a8 8 0 0 1 8 8v14a8 8 0 0 1-8 8H21l-9 7.5V36h1a8 8 0 0 1-8-8V14a8 8 0 0 1 8-8z"
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        className="mark-flame"
        style={{ transformOrigin: '24px 21px' }}
        d="M24 10.5c.7 5.6 3.4 8.6 9 9.5-5.6.9-8.3 3.9-9 9.5-.7-5.6-3.4-8.6-9-9.5 5.6-.9 8.3-3.9 9-9.5z"
        fill={`url(#${glint})`}
      />
    </svg>
  );
}

/** Perspective d’une galerie souterraine : des arches qui se succèdent jusqu’à la lumière. */
export function Vault({ className = '' }: { className?: string }) {
  const light = `vl-light-${useId().replace(/:/g, '')}`;
  const arches = [0, 1, 2, 3, 4, 5];
  return (
    <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMax slice" className={className} aria-hidden>
      <defs>
        <radialGradient id={light} cx="50%" cy="78%" r="38%">
          <stop offset="0" stopColor="#F2B544" stopOpacity=".55" />
          <stop offset=".5" stopColor="#F2B544" stopOpacity=".12" />
          <stop offset="1" stopColor="#F2B544" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="400" height="300" fill={`url(#${light})`} />
      {arches.map((i) => {
        const s = 1 - i * 0.15;
        const w = 360 * s;
        const h = 290 * s;
        const x = 200 - w / 2;
        const y = 300 - h;
        const r = w / 2;
        return (
          <path
            key={i}
            d={`M${x} 300V${y + r} A${r} ${r} 0 0 1 ${x + w} ${y + r}V300`}
            fill="none"
            stroke="var(--color-ink)"
            strokeOpacity={0.08 + i * 0.05}
            strokeWidth={1.2}
          />
        );
      })}
      <g transform="translate(200 250)">
        <ellipse cx="0" cy="22" rx="46" ry="5" fill="#F2B544" opacity=".18" />
        <path
          className="mark-flame"
          style={{ transformOrigin: '0px 14px' }}
          d="M0 16c-5 0-8.3-3.3-8.3-7.8 0-5.1 4.3-7.6 6.4-13 .4-1 1.5-1.1 2-.2 2.9 4.7 8.2 7.2 8.2 13.2 0 4.5-3.3 7.8-8.3 7.8z"
          fill="#F7C65E"
        />
      </g>
    </svg>
  );
}
