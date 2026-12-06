/**
 * Fenêtre de notification des mises à jour intégrée à l'appli.
 *
 * - Vérifie automatiquement en arrière-plan (hors mode fantôme et sauf désactivation dans Réglages).
 * - Affiche un résumé condensé catégorisé (Sécurité / Nouveauté / Correctif) dès qu'une version
 *   plus récente est publiée, avec installation en un clic ou report (« Plus tard »).
 * - Affiche aussi une seule fois le résumé « Quoi de neuf » juste après une mise à jour installée.
 */
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/ui/icons';
import { ghostOn } from '@/lib/ghost';
import { useBackLayer } from '@/lib/back';
import {
  APP_VERSION,
  applyTauriUpdate,
  applyWebUpdate,
  autoCheckEnabled,
  checkForUpdate,
  currentPlatform,
  dismissVersion,
  getEmbeddedReleaseInfo,
  isVersionDismissed,
  markVersionSeen,
  openReleasePage,
  shouldShowWhatsNew,
  type ReleaseInfo,
  type ReleaseItemKind,
} from '@/lib/updater';

const KIND_META: Record<ReleaseItemKind, { label: string; headerLabel: string }> = {
  security: { label: 'Sécurité', headerLabel: 'Mise à jour de sécurité' },
  feature: { label: 'Nouveauté', headerLabel: 'Nouvelles fonctionnalités' },
  fix: { label: 'Correctif', headerLabel: 'Correctifs & stabilité' },
};

/** Liste condensée des changements, réutilisée par la fenêtre de notif et Réglages → Mises à jour. */
export function ReleaseSummaryList({ info }: { info: ReleaseInfo }) {
  const tags = [...new Set(info.items.map((i) => i.type))];
  return (
    <div className="update-summary">
      {info.title ? <p className="update-title-line">{info.title}</p> : null}
      {tags.length > 0 ? (
        <div className="update-tags" aria-label="Catégories">
          {tags.map((k) => (
            <span key={k} className={`update-badge is-${k}`}>
              {KIND_META[k].label}
            </span>
          ))}
        </div>
      ) : null}
      {info.items.length > 0 ? (
        <ul className="update-items">
          {info.items.slice(0, 5).map((item, idx) => (
            <li key={`${item.type}-${idx}`} className="update-item">
              <span className={`update-dot is-${item.type}`} aria-hidden />
              <span className="update-item-text">
                <strong className={`update-item-kind is-${item.type}`}>{KIND_META[item.type].label} :</strong> {item.text}
              </span>
            </li>
          ))}
        </ul>
      ) : info.notes ? (
        <p className="mt-2 whitespace-pre-wrap text-[13px] text-mute">{info.notes.slice(0, 320)}</p>
      ) : null}
    </div>
  );
}

type NoticeState =
  | { mode: 'available'; info: ReleaseInfo }
  | { mode: 'whatsnew'; info: ReleaseInfo }
  | null;

const RECHECK_MS = 3 * 3600_000;

export function UpdateNotice() {
  const platform = currentPlatform();
  const [notice, setNotice] = useState<NoticeState>(null);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => {
    if (installing) return;
    if (notice?.mode === 'available') dismissVersion(notice.info.version);
    if (notice?.mode === 'whatsnew') markVersionSeen(APP_VERSION);
    setNotice(null);
    setError(null);
  }, [installing, notice]);

  useBackLayer(Boolean(notice), close);

  useEffect(() => {
    let alive = true;
    const runCheck = async () => {
      if (ghostOn() || !autoCheckEnabled() || platform === 'ios') return;
      try {
        const res = await checkForUpdate();
        if (!alive) return;
        if (res.available && !isVersionDismissed(res.available.version)) {
          setNotice({ mode: 'available', info: res.available });
          return;
        }
      } catch {
        /* silencieux : la vérification auto ne doit jamais déranger hors ligne */
      }
      if (alive && shouldShowWhatsNew(APP_VERSION)) {
        const current = getEmbeddedReleaseInfo(APP_VERSION);
        if (current) setNotice({ mode: 'whatsnew', info: current });
      }
    };

    const initial = window.setTimeout(() => void runCheck(), 3500);
    const periodic = window.setInterval(() => void runCheck(), RECHECK_MS);
    return () => {
      alive = false;
      window.clearTimeout(initial);
      window.clearInterval(periodic);
    };
  }, [platform]);

  if (!notice) return null;

  const { mode, info } = notice;
  const isSec = info.kind === 'security';

  async function onPrimary() {
    if (mode === 'whatsnew') {
      markVersionSeen(APP_VERSION);
      setNotice(null);
      return;
    }
    if (platform === 'tauri') {
      setInstalling(true);
      setError(null);
      try {
        await applyTauriUpdate(setProgress);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'L’installation a échoué.');
        setInstalling(false);
      }
      return;
    }
    if (platform === 'web') {
      setInstalling(true);
      await applyWebUpdate();
      return;
    }
    openReleasePage(info.url);
    dismissVersion(info.version);
    setNotice(null);
  }

  return (
    <aside
      className={`update-notice ${isSec ? 'is-security' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-label={mode === 'available' ? `Mise à jour ${info.version} disponible` : `Nouveautés version ${info.version}`}
    >
      <div className="update-notice-head">
        <span className={`update-notice-ico ${isSec ? 'is-security' : ''}`} aria-hidden>
          <Icon name={isSec ? 'shield' : 'update'} className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="update-notice-kicker">
            {mode === 'available' ? KIND_META[info.kind].headerLabel : 'Glimium est à jour'}
          </p>
          <h3 className="update-notice-title">
            {mode === 'available' ? `Version ${info.version} disponible` : `Nouveautés · v${info.version}`}
          </h3>
          {mode === 'available' ? (
            <p className="update-notice-ver">
              v{APP_VERSION} → <strong>v{info.version}</strong>
            </p>
          ) : null}
        </div>
        {!installing ? (
          <button type="button" className="icon-btn update-notice-close" aria-label="Fermer" onClick={close}>
            <Icon name="close" className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <ReleaseSummaryList info={info} />

      {error ? <p className="mt-2 text-[13px] text-ember">{error}</p> : null}

      {installing && platform === 'tauri' ? (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <div className="h-full rounded-full bg-brass transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1.5 text-[12.5px] text-mute">
            Téléchargement et vérification de la signature… {progress}%
          </p>
        </div>
      ) : (
        <div className="update-notice-actions">
          <button type="button" className="btn btn-light btn-sm flex-1" disabled={installing} onClick={() => void onPrimary()}>
            {mode === 'whatsnew'
              ? 'Compris'
              : platform === 'tauri'
                ? 'Installer et relancer'
                : platform === 'web'
                  ? 'Mettre à jour maintenant'
                  : 'Télécharger l’APK'}
          </button>
          {mode === 'available' ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={installing} onClick={close}>
              Plus tard
            </button>
          ) : null}
        </div>
      )}
    </aside>
  );
}
