import { useEffect, useMemo, useState } from 'react';
import { KleniumPanel } from '@/features/settings/KleniumPanel';
import { getLockDelayS, setLockDelayS, type LockDelay } from '@/lib/lock-delay';
import { useApp, revealMnemonic } from '@/store/app';
import { appOrigin, displayName, formatBytes } from '@/lib/display';
import { Avatar } from '@/ui/avatar';
import { QrAnimated, QrStill } from '@/ui/qr';
import { QrScan } from '@/ui/qr-scan';
import { buildSharePayload } from '@/core/network/lan-mesh';
import { Icon, type IconName } from '@/ui/icons';
import { toast } from '@/ui/toast';
import { isAllowedRelayUrl } from '@/lib/local-net';
import { hasShortPin } from '@/lib/pin-strength';
import { PIN_MIN } from '@/core/crypto/vault';
import { t } from '@/lib/i18n';
import { relativeTime } from '@/lib/time';
import { DiscretTool } from '@/features/settings/DiscretTool';
import { UpdatePanel } from '@/features/settings/UpdatePanel';
import { BlockedPanel, GhostPanel, LookPanel, MediaPanel, SafetyPanel, StatusPanel, TurnPanel, RelayHostPanel } from './Look';

function ago(t: number): string {
  const r = relativeTime(t);
  if (/^\d+ (min|h|j)$/.test(r)) return `il y a ${r}`;
  return /^\d/.test(r) ? `le ${r}` : r;
}

function channelName(c: string): string {
  return ({ https: 'forge de code', dns: 'DNS', ens: 'Ethereum', nostr: 'relais', legacy: 'source publique' } as Record<string, string>)[c] ?? c;
}

function meshSnapshot(origin: string, npub: string, relayUrls: string[]): string {
  const notes = useApp.getState().notes.slice(0, 4).map((n) => n.event);
  return buildSharePayload(origin, npub, relayUrls, notes);
}

function InviteShare({ origin, npub, relayUrls }: { origin: string; npub: string; relayUrls: string[] }) {
  const [ready, setReady] = useState(false);
  const payload = useMemo(() => meshSnapshot(origin, npub, relayUrls), [origin, npub]);
  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 280);
    return () => window.clearTimeout(t);
  }, []);
  if (!ready) {
    return (
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="mx-auto h-36 w-36 animate-pulse rounded-2xl bg-void" />
        <div className="mx-auto h-36 w-36 animate-pulse rounded-2xl bg-void" />
      </div>
    );
  }
  return (
    <div className="mt-4 grid grid-cols-2 gap-3">
      <QrStill value={origin} label="Ouvrir l’app" />
      <QrAnimated payload={payload} label="Mes publications" />
    </div>
  );
}

function PanelHead({ icon, title, danger }: { icon: IconName; title: string; danger?: boolean }) {
  return (
    <div className={`panel-head ${danger ? 'danger' : ''}`}>
      <span className="panel-icon">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <h2>{title}</h2>
    </div>
  );
}

export type HubSection = 'migration' | 'identity' | 'status' | 'look' | 'ghost' | 'media' | 'turn' | 'relayhost' | 'safety' | 'blocked' | 'security' | 'network' | 'invite' | 'mutes' | 'discret' | 'update';

/** Toutes les sections de « Moi » et des Réglages ; `only` choisit celles à afficher. */
export function ResilienceHub({ only }: { only?: HubSection[] } = {}) {
  const show = (k: HubSection) => !only || only.includes(k);
  const relays = useApp((s) => s.relays);
  const doh = useApp((s) => s.doh);
  const mesh = useApp((s) => s.mesh);
  const meshHosts = useApp((s) => s.meshHosts);
  const power = useApp((s) => s.power);
  const cacheBytes = useApp((s) => s.cacheBytes);
  const peers = useApp((s) => s.peers);
  const npub = useApp((s) => s.npub);
  const pubkey = useApp((s) => s.pubkey);
  const profiles = useApp((s) => s.profiles);
  const toggleProfile = useApp((s) => s.toggleProfile);
  const me = pubkey ? profiles[pubkey] : undefined;
  const pinReady = useApp((s) => s.pinReady);
  const webauthnReady = useApp((s) => s.webauthnReady);
  const webauthnOk = useApp((s) => s.webauthnOk);
  const enableWebAuthn = useApp((s) => s.enableWebAuthn);
  const setPinPair = useApp((s) => s.setPinPair);
  const lockNow = useApp((s) => s.lockIfProtected);
  const [lockDelay, setLockDelay] = useState<LockDelay>(() => getLockDelayS());
  const addRelay = useApp((s) => s.addRelay);
  const recoverDrops = useApp((s) => s.recoverDrops);
  const mutes = useApp((s) => s.mutes);
  const unmutePerson = useApp((s) => s.unmutePerson);
  const importOfflineBundle = useApp((s) => s.importOfflineBundle);
  const error = useApp((s) => s.error);
  const mnemonicOnce = useApp((s) => s.mnemonicOnce);
  const backupMnemonicOnce = useApp((s) => s.backupMnemonicOnce);
  const migrationFrom = useApp((s) => s.migrationFrom);
  const emergency = useApp((s) => s.emergency);
  const refreshEmergency = useApp((s) => s.refreshEmergency);
  const setDuressAlertDelay = useApp((s) => s.setDuressAlertDelay);
  const dropReport = useApp((s) => s.dropReport);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);

  const [pin, setPin] = useState('');
  const [duress, setDuress] = useState('');
  const [shortPin, setShortPin] = useState(hasShortPin);
  const [relay, setRelay] = useState('');
  const [words, setWords] = useState<{ main: string; backup: string } | null>(
    mnemonicOnce && backupMnemonicOnce ? { main: mnemonicOnce, backup: backupMnemonicOnce } : null,
  );
  const [copied, setCopied] = useState(false);
  const [bundleCopied, setBundleCopied] = useState(false);
  const [importRaw, setImportRaw] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const origin = appOrigin();

  const cachePct = Math.min(100, Math.round((cacheBytes / (250 * 1024 * 1024)) * 100));

  async function shareApp() {
    const payload = `Rejoins-moi sur Glimium : messages et réseau social que personne ne peut couper : ${origin}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Glimium', text: payload, url: origin });
      else {
        await navigator.clipboard.writeText(origin);
        setCopied(true);
      }
    } catch {
      await navigator.clipboard.writeText(origin);
      setCopied(true);
    }
  }

  async function copyOfflineBundle() {
    const meshPayload = meshSnapshot(
      origin,
      npub,
      relays.map((r) => r.url),
    );
    const file = new File([meshPayload], 'glimium-paquet.json', { type: 'application/json' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: 'Glimium', files: [file] });
        setBundleCopied(true);
        window.setTimeout(() => setBundleCopied(false), 2500);
        return;
      }
    } catch {
      /* partage fichier indisponible */
    }
    await navigator.clipboard.writeText(meshPayload);
    setBundleCopied(true);
    window.setTimeout(() => setBundleCopied(false), 2500);
  }

  async function handleImportBundle(e: React.FormEvent) {
    e.preventDefault();
    if (!importRaw.trim()) return;
    try {
      const res = await importOfflineBundle(importRaw);
      setImportStatus(`Reçu : ${res.events} publications et ${res.relays} relais.`);
      setImportRaw('');
    } catch {
      setImportStatus('Ce paquet est illisible. Vérifie qu’il a été copié en entier.');
    }
  }

  const live = relays.filter((r) => r.status === 'open').length;
  const secured = pinReady || webauthnReady;

  async function copyId() {
    try {
      await navigator.clipboard.writeText(npub);
      toast('Identifiant copié');
    } catch {
      /* presse-papiers indisponible */
    }
  }

  return (
    <div className="scroll">
      <div className="me-page">
        {show('migration') && migrationFrom ? (
          <section className="panel" style={{ borderColor: 'color-mix(in srgb, var(--color-ember) 40%, transparent)' }}>
            <PanelHead icon="alert" title="Un ancien compte a été déplacé ici" danger />
            <p className="lead mt-2">Ses abonnés sont invités à te suivre sur ce compte.</p>
            <p className="mt-2 text-[12px] break-all text-mute">{migrationFrom}</p>
            <button
              type="button"
              className="btn btn-light btn-block mt-4"
              style={{ minHeight: 48 }}
              disabled={busy}
              onClick={() => {
                const from = migrationFrom;
                setBusy(true);
                void (async () => {
                  try {
                    const list = await useApp.getState().previewHandoffFollows(from);
                    if (!list?.length) {
                      toast('Aucun abonnement trouvé pour l’instant. Réessaie plus tard.');
                      return;
                    }
                    if (!window.confirm(`Récupérer ${list.length} abonnement(s) de l’ancien compte ?`)) return;
                    const n = await useApp.getState().applyHandoffFollows(list);
                    toast(n ? `${list.length} abonnement(s) récupérés.` : 'Rien à ajouter.');
                  } catch (e) {
                    toast(e instanceof Error ? e.message : 'Récupération impossible.');
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              Récupérer les abonnements de cet ancien compte
            </button>
          </section>
        ) : null}

        {show('identity') ? (
          <section className="panel">
            {pubkey ? (
              <div className="flex items-center gap-4">
                <Avatar pubkey={pubkey} picture={me?.picture} name={displayName(me, pubkey)} size={64} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[20px] font-bold">{displayName(me, pubkey)}</p>
                  <button type="button" onClick={() => toggleProfile(true)} className="mt-1 text-[14px] text-brass underline-offset-4 hover:underline">
                    Modifier mon nom et ma photo
                  </button>
                </div>
              </div>
            ) : null}
            <div className="mt-4 rounded-xl bg-void p-3">
              <p className="text-[13px] font-bold text-mute">Ton identifiant public</p>
              <p className="mt-1 text-[12px] break-all text-mute">{npub}</p>
              <button type="button" onClick={() => void copyId()} className="btn btn-ghost btn-sm mt-2">
                Copier pour le donner à quelqu’un
              </button>
            </div>
          </section>
        ) : null}

        {show('status') ? <StatusPanel /> : null}
        {show('look') ? <LookPanel /> : null}
        {show('ghost') ? <GhostPanel /> : null}
        {show('discret') ? <DiscretTool /> : null}
        {show('media') ? <MediaPanel /> : null}
        {show('turn') ? <TurnPanel /> : null}
        {show('relayhost') ? <RelayHostPanel /> : null}
        {show('safety') ? <SafetyPanel /> : null}
        {show('blocked') ? <BlockedPanel /> : null}

        {show('security') ? (
          <section className="panel">
            <PanelHead icon="shield" title="Sécurité du compte" />
            <p className="lead mt-1">
              {secured ? (
                <span className="status-ok">
                  <Icon name="check" className="h-4 w-4" />
                  Ton compte est protégé
                </span>
              ) : (
                'Ajoute une protection pour que personne ne puisse ouvrir l’app à ta place.'
              )}
            </p>

            {webauthnOk ? (
              webauthnReady ? (
                <p className="mt-3 text-[15px]">Ouverture par empreinte ou visage activée.</p>
              ) : (
                <button type="button" onClick={() => void enableWebAuthn()} className="btn btn-light btn-block mt-4">
                  Ouvrir avec mon empreinte ou mon visage
                </button>
              )
            ) : null}

            <KleniumPanel />

            {secured ? (
              <div className="mt-4">
                <label className="block text-[14px] font-bold">
                  Redemander le code après
                  <select
                    className="field mt-1"
                    value={lockDelay}
                    onChange={(e) => {
                      const v = Number(e.target.value) as LockDelay;
                      setLockDelayS(v);
                      setLockDelay(v);
                    }}
                  >
                    <option value={0}>Tout de suite</option>
                    <option value={60}>1 minute</option>
                    <option value={300}>5 minutes</option>
                    <option value={900}>15 minutes</option>
                    <option value={3600}>1 heure</option>
                  </select>
                </label>
                <p className="mt-2 text-[13px] text-mute">
                  Si tu quittes l’appli moins longtemps, elle s’ouvre directement. Le code de panique marche toujours.
                </p>
                <button type="button" onClick={() => lockNow()} className="btn btn-block mt-3">
                  <Icon name="shield" className="h-4 w-4" /> Verrouiller maintenant
                </button>
              </div>
            ) : null}

            <details className="details mt-3 border-t border-line pt-1">
              <summary>Code secret et code de panique</summary>
              {pinReady && !shortPin ? (
                <p className="pb-2 text-[15px] text-moss">Tes deux codes sont enregistrés.</p>
              ) : (
                <form
                  className="space-y-3 pb-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pin.length < PIN_MIN || duress.length < PIN_MIN) return toast(`Chaque code a au moins ${PIN_MIN} chiffres.`);
                    if (pin === duress) return toast('Les deux codes doivent être différents.');
                    void setPinPair(pin, duress)
                      .then(() => {
                        setShortPin(false);
                        toast('Codes enregistrés.');
                      })
                      .catch((err) => toast(err instanceof Error ? err.message : String(err)));
                  }}
                >
                  {shortPin ? (
                    <p className="text-[14px] font-bold text-ember">
                      Ton code actuel est court : choisis-en un de {PIN_MIN} chiffres ou plus, il sera bien plus difficile à casser.
                    </p>
                  ) : null}
                  <p className="lead">
                    Le code secret ouvre l’app. Le code de panique, si on te force à l’ouvrir, efface tout et
                    affiche un compte vide et anodin.
                  </p>
                  <label className="block">
                    <span className="text-[14px] font-bold">Code secret</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder={`${PIN_MIN} chiffres ou plus`}
                      className="field mt-1"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[14px] font-bold text-ember">Code de panique</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      value={duress}
                      onChange={(e) => setDuress(e.target.value)}
                      placeholder="Un code différent"
                      className="field mt-1"
                      style={{ borderColor: 'color-mix(in srgb, var(--color-ember) 33%, transparent)' }}
                    />
                  </label>
                  <button type="submit" className="btn btn-light btn-block">
                    Enregistrer mes codes
                  </button>
                </form>
              )}
            </details>

            <details className="details border-t border-line pt-1">
              <summary>Compte de secours</summary>
              <p className="lead">
                Si ton téléphone est saisi ou si ton compte est compromis, tes abonnés sont automatiquement
                redirigés vers ton compte de secours. Il suffit de t’y reconnecter avec ses 12 mots.
              </p>
              <p className="mt-3 text-[15px]">
                {emergency ? (
                  <span className="status-ok">
                    <Icon name="check" className="h-4 w-4" />
                    Prêt, mis à jour {ago(emergency.preparedAt)}
                  </span>
                ) : (
                  <span className="text-mute">Préparation en cours…</span>
                )}
              </p>
              {emergency ? (
                <p className="mt-1 text-[14px] text-mute">
                  {emergency.follows === 0
                    ? 'Tu ne suis encore personne : rien à transférer pour l’instant.'
                    : emergency.follows === 1
                      ? '1 abonnement sera transféré.'
                      : `${emergency.follows} abonnements seront transférés.`}
                </p>
              ) : null}
              <label className="mt-4 block text-[14px] font-bold">
                Délai avant d’alerter mes contacts (code de panique)
                <select
                  className="field mt-1"
                  value={emergency?.alertDelayS ?? 0}
                  disabled={!emergency}
                  onChange={(e) => {
                    const v = Number(e.target.value) as 0 | 21600 | 86400;
                    void setDuressAlertDelay(v);
                  }}
                >
                  <option value={0}>Immédiat</option>
                  <option value={6 * 3600}>6 h</option>
                  <option value={24 * 3600}>24 h</option>
                </select>
              </label>
              {(emergency?.alertDelayS ?? 0) > 0 ? (
                <p className="mt-2 text-[13px] text-mute">
                  Avec un délai, l’alerte ne part que si l’appli est ouverte après ce délai. Si ton téléphone
                  reste éteint, tes contacts ne seront pas prévenus.
                </p>
              ) : null}
              <p className="lead mt-3">
                Pour qu’un voleur ne puisse pas détourner tes abonnés vers lui, le réseau ne suit que le compte
                de secours annoncé à la création de ton compte.
              </p>
              <button type="button" onClick={() => void refreshEmergency()} className="btn btn-ghost btn-sm my-3">
                Mettre à jour maintenant
              </button>
            </details>

            <details className="details border-t border-line pt-1">
              <summary>Mes 12 mots de secours</summary>
              <p className="lead">
                Ces mots permettent de retrouver ton compte sur un nouveau téléphone. Note-les sur papier, ne les
                envoie à personne.
              </p>
              {words ? (
                <div className="pb-2">
                  <p className="mt-3 text-[14px] font-bold">Compte principal</p>
                  <div className="words">
                    {words.main.split(/\s+/).map((w, i) => (
                      <span key={i}>{w}</span>
                    ))}
                  </div>
                  <p className="mt-4 text-[14px] font-bold">Compte de secours</p>
                  <div className="words">
                    {words.backup.split(/\s+/).map((w, i) => (
                      <span key={i}>{w}</span>
                    ))}
                  </div>
                </div>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm my-3" onClick={() => void revealMnemonic().then(setWords)}>
                  <Icon name="key" className="h-4 w-4" />
                  Afficher mes mots
                </button>
              )}
            </details>
            {error ? <p className="mt-2 text-[14px] text-ember">{error}</p> : null}
          </section>
        ) : null}

        {show('update') ? <UpdatePanel /> : null}

        {show('network') ? (
          <section className="panel">
            <PanelHead icon="network" title="Mon réseau" />
            <p className="lead mt-1">
              {mesh === 'online' && live === 0
                ? 'Connexion aux relais en cours…'
                : mesh === 'online'
                ? `Ta voix passe par ${live} relais${peers ? ` et ${peers} téléphones voisins` : ''}. Si l’un tombe, les autres continuent.`
                : 'Pas de connexion. Tout ce qui est sur ton téléphone reste lisible, tes publications partiront plus tard.'}
            </p>
            <dl className="kv">
              <div>
                <dt>Connexion</dt>
                <dd className={mesh === 'online' ? 'text-moss' : 'text-ember'}>{mesh === 'online' ? 'En ligne' : 'Hors ligne'}</dd>
              </div>
              <div>
                <dt>Téléphones voisins</dt>
                <dd>{peers}</dd>
              </div>
              {meshHosts.length ? (
                <div>
                  <dt>Appareils sur ton Wi-Fi</dt>
                  <dd>{meshHosts.length}</dd>
                </div>
              ) : null}
              <div>
                <dt>Batterie</dt>
                <dd>
                  {power.battery ?? '—'} %{power.seeding ? '' : ', mode économie'}
                </dd>
              </div>
              <div>
                <dt>Médias gardés sur l’appareil</dt>
                <dd>{formatBytes(cacheBytes)}</dd>
              </div>
              <div>
                <dt>Résolution des adresses</dt>
                <dd>{doh ? (doh.ok ? 'Fonctionne' : 'Bloquée') : '…'}</dd>
              </div>
            </dl>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
              <div className="h-full rounded-full bg-brass transition-all" style={{ width: `${Math.max(2, cachePct)}%` }} />
            </div>

            <details className="details mt-3 border-t border-line pt-1">
              <summary>Relais ({live} sur {relays.length} actifs)</summary>
              <ul className="space-y-1.5 text-[14px]">
                {relays.map((r) => (
                  <li key={r.url} className="flex items-center justify-between gap-2">
                    <span className="truncate text-mute">{r.url.replace('wss://', '')}</span>
                    <span className={`shrink-0 font-bold ${r.status === 'open' ? 'text-moss' : r.status === 'closed' ? 'text-ember' : 'text-mute'}`}>
                      {r.status === 'open' ? 'actif' : r.status === 'closed' ? 'coupé' : '…'}
                    </span>
                  </li>
                ))}
              </ul>
              <form
                className="mt-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const r = relay.trim();
                  if (!r) return;
                  if (!isAllowedRelayUrl(r)) {
                    toast(t('relay.insecure'));
                    return;
                  }
                  void addRelay(r).catch((err) => toast(err instanceof Error ? err.message : String(err)));
                  setRelay('');
                }}
              >
                <input
                  value={relay}
                  onChange={(e) => setRelay(e.target.value)}
                  aria-label="Adresse d’un relais"
                  placeholder="wss://adresse-du-relais"
                  className="field flex-1"
                />
                <button type="submit" className="btn btn-ghost">
                  Ajouter
                </button>
              </form>
            </details>

            <details className="details border-t border-line pt-1">
              <summary>Si tout est bloqué</summary>
              <p className="lead">
                Quand plus aucun relais ne répond, l’app va chercher de nouvelles adresses dans des boîtes aux
                lettres cachées : fichiers sur des forges de code, DNS, blockchain Ethereum et relais encore
                joignables. Chaque liste est signée : une liste falsifiée est rejetée.
              </p>
              {dropReport ? (
                <p className="mt-3 text-[14px]">
                  {dropReport.signedAt ? (
                    <span className="status-ok">
                      <Icon name="check" className="h-4 w-4" />
                      Liste signée reçue via {dropReport.channels.map(channelName).join(', ')}
                    </span>
                  ) : (
                    <span className="text-mute">Dernière recherche {ago(Math.floor(dropReport.at / 1000))} : aucune liste signée, relais de secours utilisés.</span>
                  )}
                </p>
              ) : null}
              <button
                type="button"
                disabled={searching}
                onClick={() => {
                  setSearching(true);
                  void recoverDrops().finally(() => setSearching(false));
                }}
                className="btn btn-ghost btn-sm my-3"
              >
                {searching ? 'Recherche…' : 'Chercher de nouveaux relais maintenant'}
              </button>
            </details>
          </section>
        ) : null}

        {show('invite') ? (
          <section className="panel">
            <PanelHead icon="qr" title="Inviter et partager sans internet" />
            <p className="lead mt-1">
              Montre ces QR codes à quelqu’un : le premier ouvre l’app, le second transmet tes dernières
              publications, même sans réseau.
            </p>
            <InviteShare origin={origin} npub={npub} relayUrls={relays.map((r) => r.url)} />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void shareApp()} className="btn btn-light">
                {copied ? 'Lien copié' : 'Inviter'}
              </button>
              <button type="button" onClick={() => setScanning(true)} className="btn btn-ghost">
                Scanner un QR
              </button>
            </div>
            <details className="details mt-3 border-t border-line pt-1">
              <summary>Échanger un paquet à la main</summary>
              <p className="lead">Pour passer des publications par clé USB, message ou Bluetooth.</p>
              <button type="button" onClick={() => void copyOfflineBundle()} className="btn btn-ghost btn-sm mt-3">
                {bundleCopied ? 'Paquet prêt' : 'Exporter mes publications'}
              </button>
              <form onSubmit={(e) => void handleImportBundle(e)} className="mt-3 mb-2 flex gap-2">
                <input
                  value={importRaw}
                  onChange={(e) => setImportRaw(e.target.value)}
                  aria-label="Paquet reçu"
                  placeholder="Colle ici un paquet reçu"
                  className="field flex-1"
                />
                <button type="submit" className="btn btn-ghost">
                  Ouvrir
                </button>
              </form>
            </details>
            {importStatus ? <p className="mt-2 text-[14px] text-mute">{importStatus}</p> : null}
            {scanning ? (
              <QrScan
                onClose={() => setScanning(false)}
                onComplete={(payload) => {
                  setScanning(false);
                  setImportRaw(payload);
                  void importOfflineBundle(payload)
                    .then((res) => setImportStatus(`Reçu : ${res.events} publications et ${res.relays} relais.`))
                    .catch(() => setImportStatus('Ce paquet est illisible. Recommence le scan.'));
                }}
              />
            ) : null}
          </section>
        ) : null}

        {show('mutes') && mutes.length ? (
          <section className="panel">
            <PanelHead icon="eye-off" title="Personnes masquées" />
            <ul className="mt-3 space-y-1">
              {mutes.map((p) => (
                <li key={p} className="flex items-center justify-between gap-2">
                  <span className="truncate text-[15px]">{displayName(profiles[p], p)}</span>
                  <button type="button" onClick={() => void unmutePerson(p)} className="btn btn-ghost btn-sm">
                    Afficher à nouveau
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
