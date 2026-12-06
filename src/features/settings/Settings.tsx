/**
 * Réglages, rangés par catégories (comme Telegram) :
 *  - téléphone : la liste des catégories, puis la catégorie en plein écran avec un retour ;
 *  - écran large : la liste à gauche, la catégorie à droite.
 */
import { create } from 'zustand';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from '@/ui/icons';
import { t } from '@/lib/i18n';
import { ResilienceHub, type HubSection } from '@/features/resilience-hub/ResilienceHub';
import { ErrorBoundary } from '@/ui/error-boundary';

export type SettingsCat = 'look' | 'privacy' | 'security' | 'media' | 'calls' | 'network';

export const CATS: { id: SettingsCat; icon: IconName; tint: string; sections: HubSection[] }[] = [
  { id: 'look', icon: 'palette', tint: '#a78bfa', sections: ['look'] },
  { id: 'privacy', icon: 'eye-off', tint: '#60a5fa', sections: ['safety', 'blocked', 'mutes', 'ghost', 'discret'] },
  { id: 'security', icon: 'key', tint: '#34d399', sections: ['security', 'update'] },
  { id: 'media', icon: 'image', tint: '#fbbf24', sections: ['media'] },
  { id: 'calls', icon: 'phone', tint: '#4ade80', sections: ['turn', 'relayhost'] },
  { id: 'network', icon: 'network', tint: '#f472b6', sections: ['network'] },
];

/** Catégorie ouverte (null = la liste, sur téléphone). Accessible depuis le reste de l'appli. */
export const useSettingsNav = create<{ cat: SettingsCat | null; open: (c: SettingsCat | null) => void }>((set) => ({
  cat: null,
  open: (cat) => set({ cat }),
}));

function useWide(): boolean {
  const q = '(min-width: 1000px)';
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function CatList({ current, onPick }: { current: SettingsCat | null; onPick: (c: SettingsCat) => void }) {
  return (
    <nav className="set-list" aria-label={t('tab.settings')}>
      {CATS.map((c) => (
        <button key={c.id} type="button" className="set-item" aria-current={current === c.id ? 'page' : undefined} onClick={() => onPick(c.id)}>
          <span className="set-ico" style={{ ['--tint' as string]: c.tint }}>
            <Icon name={c.icon} className="h-[18px] w-[18px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="set-name">{t(`set.${c.id}`)}</span>
            <span className="set-sub">{t(`set.${c.id}.sub`)}</span>
          </span>
          <Icon name="chevron" className="set-chev h-4 w-4" />
        </button>
      ))}
      <p className="set-foot">
        <a href={t('set.footer.href')} target="_blank" rel="noopener noreferrer">
          {t('set.footer')}
        </a>
      </p>
    </nav>
  );
}

export function Settings() {
  const { cat, open } = useSettingsNav();
  const wide = useWide();
  const shown: SettingsCat | null = cat ?? (wide ? 'look' : null);
  const def = CATS.find((c) => c.id === shown);

  if (!wide && !def) {
    return (
      <div className="scroll">
        <div className="set-page">
          <CatList current={null} onPick={open} />
        </div>
      </div>
    );
  }

  return (
    <div className={`set-split ${wide ? 'wide' : ''}`}>
      {wide ? (
        <div className="set-side scroll">
          <CatList current={shown} onPick={open} />
        </div>
      ) : null}
      <div className="set-body">
        {!wide ? (
          <div className="set-head">
            <button type="button" className="icon-btn" onClick={() => open(null)} aria-label={t('set.back')}>
              <Icon name="back" className="h-5 w-5" />
            </button>
            <h2>{def ? t(`set.${def.id}`) : ''}</h2>
          </div>
        ) : null}
        {def ? (
          <ErrorBoundary key={def.id} onBack={() => open(null)}>
            <ResilienceHub only={def.sections} />
          </ErrorBoundary>
        ) : null}
      </div>
    </div>
  );
}
