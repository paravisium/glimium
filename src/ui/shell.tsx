import { ghostOn } from '@/lib/ghost';
import {
  contextCollapsedOn,
  desktopLayout,
  railCompactOn,
  setContextCollapsed,
  setRailCompact,
} from '@/lib/rail-ui';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, type Tab } from '@/store/app';
import { Feed } from '@/features/feed/Feed';
import { Messages } from '@/features/messages/Messages';
import { ResilienceHub } from '@/features/resilience-hub/ResilienceHub';
import { Settings, useSettingsNav } from '@/features/settings/Settings';
import { ProfileSheet } from '@/features/profile/ProfileSheet';
import { Person } from '@/features/profile/Person';
import { Compose } from '@/ui/compose';
import { Studio } from '@/features/studio/Studio';
import { Thread } from '@/features/feed/Thread';
import { Avatar } from '@/ui/avatar';
import { Icon, Mark, Vault, type IconName } from '@/ui/icons';
import { Toaster } from '@/ui/toast';
import { UpdateNotice } from '@/ui/update-notice';
import { displayName } from '@/lib/display';
import { useChat } from '@/store/chat';
import { FxLayer } from '@/ui/fx-layer';
import { t as tr } from '@/lib/i18n';
import { ErrorBoundary } from '@/ui/error-boundary';
import { SwipeNav } from '@/ui/swipe-nav';
import { goBack } from '@/lib/back';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

const TABS: { id: Tab; label: string; title: string; icon: IconName }[] = [
  { id: 'feed', label: tr('tab.feed'), title: tr('tab.feed.title'), icon: 'fil' },
  { id: 'messages', label: tr('tab.messages'), title: tr('tab.messages.title'), icon: 'mail' },
  { id: 'groups', label: tr('tab.groups'), title: tr('tab.groups.title'), icon: 'users' },
  { id: 'moi', label: tr('tab.me'), title: tr('tab.me.title'), icon: 'toi' },
  { id: 'settings', label: tr('tab.settings'), title: tr('tab.settings.title'), icon: 'gear' },
];

/** Ouvre les Réglages directement sur une catégorie. */
function openSettings(setTab: (t: Tab) => void, cat: Parameters<ReturnType<typeof useSettingsNav.getState>['open']>[0]) {
  useSettingsNav.getState().open(cat);
  setTab('settings');
}

function ProtectBanner() {
  const interactions = useApp((s) => s.interactions);
  const pinReady = useApp((s) => s.pinReady);
  const webauthnReady = useApp((s) => s.webauthnReady);
  const tab = useApp((s) => s.tab);
  const setTab = useApp((s) => s.setTab);
  if (pinReady || webauthnReady || interactions < 3 || tab === 'settings') return null;
  return (
    <button
      type="button"
      onClick={() => openSettings(setTab, 'security')}
      className="flex w-full items-center gap-3 border-b border-line bg-brass/8 px-5 py-3 text-left"
    >
      <Icon name="shield" className="h-6 w-6 shrink-0 text-brass" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold">Protège ton compte</span>
        <span className="block text-[13px] text-mute">Un code ou ton empreinte, en une minute.</span>
      </span>
      <Icon name="back" className="h-4 w-4 rotate-180 text-mute" />
    </button>
  );
}

const NAV_ORDER: Tab[] = ['feed', 'messages', 'groups', 'moi', 'settings'];

export function Shell() {
  const tab = useApp((s) => s.tab);
  const setTab = useApp((s) => s.setTab);
  const [railCompact, setCompact] = useState(railCompactOn);
  const [ctxCollapsed, setCtxCollapsed] = useState(contextCollapsedOn);
  const railDrag = useRef<{ x: number; compact: boolean } | null>(null);
  const swipe = useRef<{ x: number; y: number; ok: boolean } | null>(null);

  // Bouton retour d'Android et touche Échap : on ferme ce qui est au premier plan.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
      goBack();
    };
    window.addEventListener('keydown', onKey);
    let off: (() => void) | undefined;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('backButton', () => {
        if (!goBack()) void CapApp.minimizeApp();
      }).then((h) => (off = () => void h.remove()));
    }
    return () => {
      window.removeEventListener('keydown', onKey);
      off?.();
    };
  }, []);

  const applyCompact = useCallback((on: boolean) => {
    setCompact(on);
    setRailCompact(on);
  }, []);

  const applyCtxCollapsed = useCallback((on: boolean) => {
    setCtxCollapsed(on);
    setContextCollapsed(on);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 701px)');
    const sync = () => {
      if (!mq.matches) applyCompact(false);
    };
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [applyCompact]);

  const onRailEdgeDown = (e: React.PointerEvent) => {
    if (!desktopLayout()) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    railDrag.current = { x: e.clientX, compact: railCompact };
  };
  const onRailEdgeMove = (e: React.PointerEvent) => {
    const d = railDrag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (dx < -28 && !d.compact) applyCompact(true);
    if (dx > 28 && d.compact) applyCompact(false);
  };
  const onRailEdgeUp = () => {
    railDrag.current = null;
  };

  const onMainDown = (e: React.PointerEvent) => {
    if (!desktopLayout() || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, button, a, [role="button"], .msg-actions, .call-ui, .bubble, .note-body, .person-about, .lightbox')) return;
    swipe.current = { x: e.clientX, y: e.clientY, ok: true };
  };
  const onMainMove = (e: React.PointerEvent) => {
    const s = swipe.current;
    if (!s?.ok) return;
    if (Math.abs(e.clientY - s.y) > Math.abs(e.clientX - s.x) + 8) swipe.current = { ...s, ok: false };
  };
  const onMainUp = (e: React.PointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s?.ok) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) < 72) return;
    const i = NAV_ORDER.indexOf(tab);
    if (i < 0) return;
    if (dx < 0 && i < NAV_ORDER.length - 1) setTab(NAV_ORDER[i + 1]!);
    if (dx > 0 && i > 0) setTab(NAV_ORDER[i - 1]!);
  };
  const toggleCompose = useApp((s) => s.toggleCompose);
  const toggleStudio = useApp((s) => s.toggleStudio);
  const toggleProfile = useApp((s) => s.toggleProfile);
  const openPerson = useApp((s) => s.openPerson);
  const relays = useApp((s) => s.relays);
  const peers = useApp((s) => s.peers);
  const pubkey = useApp((s) => s.pubkey);
  const profiles = useApp((s) => s.profiles);
  const threads = useChat((s) => s.threads);
  const live = relays.filter((r) => r.status === 'open').length;
  const me = pubkey ? profiles[pubkey] : undefined;
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  // Pastilles = non lus (DM vs groupes séparés).
  const unreadOf = (key: string) => (threads[key] ?? []).filter((m) => !m.mine && !m.viewed && m.type !== 'effect').length;
  const dmCount = Object.keys(threads).filter((k) => !k.startsWith('g:')).reduce((n, k) => n + unreadOf(k), 0);
  const groupCount = Object.keys(threads).filter((k) => k.startsWith('g:')).reduce((n, k) => n + unreadOf(k), 0);

  let body: ReactNode = <Feed />;
  if (tab === 'messages') body = <Messages scope="dm" />;
  if (tab === 'groups') body = <Messages scope="group" />;
  if (tab === 'moi') body = <ResilienceHub only={['migration', 'identity', 'status', 'invite']} />;
  if (tab === 'settings') body = <Settings />;

  const tabIndex = Math.max(0, TABS.findIndex((t) => t.id === tab));
  /* 5 cases : Fil, Messages, Groupes (centre), Moi, Réglages */
  const glowIndex = tabIndex;

  const networkLine =
    live > 0 ? `${live} relais${peers ? ` et ${peers} voisins` : ''} portent ta voix` : 'Connexion au réseau…';

  return (
    <div
      className={`app-layout ${tab === 'settings' ? 'wide-main' : ''} ${railCompact ? 'rail-compact' : ''} ${ctxCollapsed ? 'context-collapsed' : ''}`}
    >
      <FxLayer />
      <aside className={`rail ${railCompact ? 'is-compact' : ''}`}>
        <a
          href="#"
          className="wordmark"
          aria-label="Glimium, retour au fil"
          onClick={(e) => {
            e.preventDefault();
            setTab('feed');
          }}
        >
          <Mark size={railCompact ? 32 : 36} />
          <span className="wordmark-text rail-expand">GLIMIUM</span>
          {ghostOn() ? <span className="ghost-badge" title="Mode fantôme : tout passe par Tor">👻</span> : null}
        </a>
        <nav aria-label="Navigation principale" className="rail-nav">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              title={railCompact ? t.title : undefined}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              <Icon name={t.icon} className="rail-ico" />
              <span className="rail-expand">{t.label}</span>
              {t.id === 'messages' && dmCount > 0 ? <span className="rail-badge">{dmCount}</span> : null}
              {t.id === 'groups' && groupCount > 0 ? <span className="rail-badge">{groupCount}</span> : null}
            </button>
          ))}
        </nav>
        <button
          type="button"
          className="btn btn-light btn-block rail-publish"
          style={{ minHeight: 52 }}
          title={railCompact ? 'Publier' : undefined}
          onClick={() => toggleCompose(true)}
        >
          <Icon name="flame" className="h-5 w-5" />
          <span className="rail-expand">Publier</span>
        </button>
        <div className="rail-foot rail-expand">
          <button type="button" className="net-pill" onClick={() => openSettings(setTab, 'network')}>
            <span className="live-dot" data-live={live > 0} />
            <span>
              <strong>{live > 0 ? 'Réseau actif' : 'Hors ligne'}</strong>
              {live > 0 ? networkLine : 'Tes publications partiront dès le retour du réseau.'}
            </span>
          </button>
        </div>
        <button
          type="button"
          className="rail-toggle"
          aria-label={railCompact ? 'Déplier le menu' : 'Replier le menu (icônes seules)'}
          aria-pressed={railCompact}
          onClick={() => applyCompact(!railCompact)}
        >
          <Icon name="back" className={`rail-toggle-ico ${railCompact ? 'flip' : ''}`} />
        </button>
        <div
          className="rail-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="Glisser pour replier le menu"
          onPointerDown={onRailEdgeDown}
          onPointerMove={onRailEdgeMove}
          onPointerUp={onRailEdgeUp}
          onPointerCancel={onRailEdgeUp}
        />
      </aside>

      <div
        className="main-column"
        onPointerDown={onMainDown}
        onPointerMove={onMainMove}
        onPointerUp={onMainUp}
        onPointerCancel={() => {
          swipe.current = null;
        }}
      >
        <header className="app-header">
          <span className="mobile-brand wordmark">
            <Mark size={30} />
            <span className="wordmark-text">GLIMIUM</span>
            {ghostOn() ? <span className="ghost-badge" title="Mode fantôme : tout passe par Tor">👻</span> : null}
          </span>
          <h1 className="desktop-title">{current.title}</h1>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => toggleStudio(true)} aria-label="Publier une photo" className="icon-btn">
              <Icon name="cam" className="h-[22px] w-[22px]" />
            </button>
            {pubkey ? (
              <button
                type="button"
                onClick={() => (pubkey ? void openPerson(pubkey) : toggleProfile(true))}
                aria-label="Mon profil"
                className="relative ml-1 rounded-full"
              >
                <Avatar pubkey={pubkey} picture={me?.picture} name={displayName(me, pubkey)} size={36} />
                <span
                  className={`absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-void ${live > 0 ? 'bg-moss' : 'bg-mute'}`}
                />
              </button>
            ) : null}
          </div>
        </header>
        <ProtectBanner />
        <main className="min-h-0 flex-1 overflow-hidden">
          <div key={tab} className="view">
            <ErrorBoundary onBack={() => setTab('feed')}>{body}</ErrorBoundary>
          </div>
        </main>
        <nav aria-label="Navigation" className="tabbar" style={{ ['--i' as string]: glowIndex }}>
          <span className="tab-glow" aria-hidden />
          {TABS.map((t) =>
            t.id === 'groups' ? (
              <div key={t.id} className="fab-slot">
                <button
                  type="button"
                  className={`fab ${tab === 'groups' ? 'is-on' : ''}`}
                  aria-label={t.title}
                  aria-current={tab === 'groups' ? 'page' : undefined}
                  onClick={() => setTab('groups')}
                >
                  <Icon name="users" />
                  {groupCount > 0 ? <span className="fab-badge">{groupCount}</span> : null}
                </button>
                <span className={`fab-label ${tab === 'groups' ? 'is-on' : ''}`}>{t.label}</span>
              </div>
            ) : (
              <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className="relative">
                <Icon name={t.icon} />
                {t.label}
                {t.id === 'messages' && dmCount > 0 ? <span className="tab-badge">{dmCount}</span> : null}
              </button>
            ),
          )}
        </nav>
      </div>

      <aside className={`context ${ctxCollapsed ? 'is-collapsed' : ''}`}>
        <button
          type="button"
          className="context-toggle"
          aria-label={ctxCollapsed ? 'Déplier le panneau réseau' : 'Replier le panneau réseau'}
          aria-pressed={ctxCollapsed}
          onClick={() => applyCtxCollapsed(!ctxCollapsed)}
        >
          <Icon name="back" className={`context-toggle-ico ${ctxCollapsed ? '' : 'flip'}`} />
        </button>
        <button
          type="button"
          className="context-collapsed-tab"
          aria-label="Déplier le panneau réseau"
          onClick={() => applyCtxCollapsed(false)}
        >
          <span className="live-dot" data-live={live > 0} />
          <span>Réseau</span>
        </button>
        <section className="ctx-card ctx-hero">
          <div className="vault">
            <Vault />
          </div>
          <div className="ctx-hero-body">
            <h2>Ici, personne ne peut te faire taire.</h2>
            <ol className="steps">
              <li>
                <span>
                  <strong>Tu écris</strong>
                  Ton message est signé par une clé qui ne quitte jamais ton téléphone.
                </span>
              </li>
              <li>
                <span>
                  <strong>Il se copie partout</strong>
                  Plusieurs relais et les téléphones voisins en gardent une copie.
                </span>
              </li>
              <li>
                <span>
                  <strong>Il reste</strong>
                  Pas de serveur central : aucune entreprise ne peut l’effacer.
                </span>
              </li>
            </ol>
          </div>
        </section>
        <section className="ctx-card">
          <div className="flex items-center justify-between">
            <h2>État du réseau</h2>
            <span className="live-dot" data-live={live > 0} />
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="big-count">{live}</span>
            <span className="text-[14px] text-mute">relais connectés sur {relays.length}</span>
          </div>
          <div className="relay-row" aria-hidden>
            {relays.map((r) => (
              <i key={r.url} className={r.status === 'open' ? 'on' : ''} />
            ))}
          </div>
          <p>
            {live > 0
              ? 'Si un relais tombe, les autres prennent le relais. Plus il y en a, plus ta voix est solide.'
              : 'Tout ce qui est déjà sur ton téléphone reste lisible. Tes publications attendent le réseau.'}
          </p>
          <button type="button" className="btn btn-ghost btn-sm mt-4" onClick={() => openSettings(setTab, 'network')}>
            Voir les détails
          </button>
        </section>
        <p className="px-1 text-[13px] leading-relaxed text-mute">
          Glimium est un logiciel libre, sans publicité ni pistage. Ta voix, tes clés, ton espace.
        </p>
        <div className="ctx-card" style={{ display: 'grid', gap: 10 }}>
          <h2 style={{ margin: 0 }}>Installer</h2>
          <a className="btn btn-light btn-sm" href="/presentation.html" target="_blank" rel="noopener noreferrer">
            Page de présentation
          </a>
          <a className="btn btn-ghost btn-sm" href="/releases/" target="_blank" rel="noopener noreferrer">
            Android (APK) &amp; bureau
          </a>
          <a className="btn btn-ghost btn-sm" href="/presentation.html#ios" target="_blank" rel="noopener noreferrer">
            iPhone — PWA Safari
          </a>
        </div>
      </aside>

      <Compose />
      <Studio />
      <Person />
      <Thread />
      <ProfileSheet />
      <UpdateNotice />
      <Toaster />
      <SwipeNav />
    </div>
  );
}
