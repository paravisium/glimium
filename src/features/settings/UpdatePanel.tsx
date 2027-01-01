/**
 * Réglages → Sécurité → « Mises à jour ».
 * Jamais d'installation silencieuse : l'utilisateur confirme toujours avant d'installer.
 */
import { useEffect, useState } from 'react';
import { Icon } from '@/ui/icons';
import { ReleaseSummaryList } from '@/ui/update-notice';
import {
  APP_VERSION,
  applyTauriUpdate,
  applyWebUpdate,
  autoCheckEnabled,
  checkForUpdate,
  currentPlatform,
  getEmbeddedReleaseInfo,
  openReleasePage,
  setAutoCheckEnabled,
  type UpdateCheckResult,
} from '@/lib/updater';
import { ghostOn, ghostStatus } from '@/lib/ghost';

export function UpdatePanel() {
  const platform = currentPlatform();
  const [auto, setAuto] = useState(autoCheckEnabled);
  const [ghost, setGhost] = useState(ghostOn);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currentNotes = getEmbeddedReleaseInfo(APP_VERSION);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await checkForUpdate());
    } catch (e) {
      const msg = e instanceof Error ? e.message : typeof e === 'string' && e.trim() ? e : 'Vérification impossible.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  // Synchronise l'état natif du mode fantôme à l'ouverture, puis lance un contrôle si autorisé.
  useEffect(() => {
    let alive = true;
    void ghostStatus()
      .then((s) => {
        if (!alive) return;
        const on = s.enabled || s.active;
        setGhost(on);
        if (auto && !on) void run();
      })
      .catch(() => {
        if (alive && auto && !ghostOn()) void run();
      });
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function install() {
    setInstalling(true);
    setError(null);
    try {
      await applyTauriUpdate(setProgress);
      // applyTauriUpdate relance l'appli elle-même ; si on arrive ici, c'est qu'elle ne l'a pas fait.
    } catch (e) {
      const msg = e instanceof Error ? e.message : typeof e === 'string' && e.trim() ? e : 'L’installation a échoué.';
      setError(msg);
      setInstalling(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="update" className="h-5 w-5" />
        </span>
        <h2>Mises à jour</h2>
      </div>

      <dl className="kv mt-1">
        <div>
          <dt>Version installée</dt>
          <dd>{APP_VERSION}</dd>
        </div>
      </dl>

      {platform === 'ios' ? (
        <p className="lead mt-3">
          Sur iPhone, les mises à jour passent uniquement par l’App Store ou TestFlight — Apple
          n’autorise aucun autre moyen. Regarde là-bas si une nouvelle version est proposée.
        </p>
      ) : ghost ? (
        <p className="lead mt-3">
          Vérification désactivée en mode fantôme : elle contacterait un serveur hors de Tor et
          révélerait ton adresse réelle. Désactive le mode fantôme pour vérifier une mise à jour.
        </p>
      ) : (
        <>
          <p className="lead mt-3">
            {platform === 'tauri'
              ? 'Chaque mise à jour est signée : si elle ne porte pas la bonne signature, elle est refusée et rien n’est installé.'
              : platform === 'web'
                ? 'Sur le navigateur ou en PWA : une nouvelle version recharge l’app (service worker). Tu peux aussi ouvrir la page des téléchargements.'
                : 'On ouvre la page de la publication ; ton téléphone te demandera de confirmer avant d’installer quoi que ce soit.'}
          </p>

          <button type="button" className="btn btn-light btn-block mt-3" disabled={busy || installing} onClick={() => void run()}>
            {busy ? 'Vérification…' : 'Vérifier les mises à jour'}
          </button>

          {error ? <p className="mt-2 text-[14px] text-ember">{error}</p> : null}

          {result && !result.available && !error ? (
            <p className="mt-3 text-[14px]">
              <span className="status-ok">
                <Icon name="check" className="h-4 w-4" />
                Tu as déjà la dernière version
              </span>
            </p>
          ) : null}

          {result?.available ? (
            <div className="mt-3 rounded-xl border border-line bg-panel p-3.5">
              <p className="text-[15px] font-bold">Version {result.available.version} disponible</p>
              <ReleaseSummaryList info={result.available} />

              {platform === 'tauri' ? (
                installing ? (
                  <div className="mt-3">
                    <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                      <div className="h-full rounded-full bg-brass transition-all" style={{ width: `${progress}%` }} />
                    </div>
                    <p className="mt-1 text-[13px] text-mute">Téléchargement et vérification de la signature… {progress}%</p>
                  </div>
                ) : (
                  <button type="button" className="btn btn-light btn-block mt-3" onClick={() => void install()}>
                    Installer et relancer Glimium
                  </button>
                )
              ) : platform === 'web' ? (
                <button
                  type="button"
                  className="btn btn-light btn-block mt-3"
                  onClick={() => void applyWebUpdate()}
                >
                  Recharger pour mettre à jour
                </button>
              ) : (
                <button type="button" className="btn btn-light btn-block mt-3" onClick={() => openReleasePage(result.available!.url)}>
                  Télécharger la mise à jour
                </button>
              )}
            </div>
          ) : null}

          {currentNotes ? (
            <div className="mt-4 rounded-xl border border-line bg-sunk p-3.5">
              <p className="text-[12px] font-bold uppercase tracking-wider text-mute">
                Nouveautés de cette version (v{APP_VERSION})
              </p>
              <ReleaseSummaryList info={currentNotes} />
            </div>
          ) : null}

          <label className="mt-4 flex items-center gap-2 text-[14px] text-mute">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                setAuto(e.target.checked);
                setAutoCheckEnabled(e.target.checked);
              }}
            />
            Afficher la notification des nouvelles mises à jour
          </label>
        </>
      )}
    </section>
  );
}
