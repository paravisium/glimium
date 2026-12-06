import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StrictMode } from 'react';
import { blockWebRtcNow, ghostOn, ghostPlatform, ghostStatus } from '@/lib/ghost';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from '@/App';
import { initTheme } from '@/lib/theme';
import { armSounds } from '@/lib/sfx';
import '@/lib/i18n';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/cinzel/600.css';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/unbounded/wght.css';
import '@fontsource-variable/nunito/wght.css';
import '@fontsource-variable/inter/wght.css';
import '@/index.css';

function blockPageZoom() {
  const inLightbox = (e: Event) => Boolean((e.target as HTMLElement | null)?.closest?.('.lightbox'));
  const stop = (e: Event) => {
    if (inLightbox(e)) return;
    e.preventDefault();
  };
  document.addEventListener('gesturestart', stop);
  document.addEventListener('gesturechange', stop);
  document.addEventListener('gestureend', stop);
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1 && !inLightbox(e)) e.preventDefault();
    },
    { passive: false },
  );
  document.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey && !inLightbox(e)) e.preventDefault();
    },
    { passive: false },
  );
}
blockPageZoom();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const data = e.data as { type?: string; hash?: string } | undefined;
    if (data?.type === 'p2p-need' && data.hash) {
      void import('@/core/media-swarm/webrtc-swarm').then((m) => m.fetchPreview(data.hash!));
    }
  });
}

const isElectron = navigator.userAgent.includes('Electron');
/** Appli bureau Tauri : fichiers servis par l'appli elle-même, pas de service worker. */
const isTauri = '__TAURI_INTERNALS__' in window;

initTheme();
const armOnce = () => {
  // Ne jamais initialiser WebAudio / AudioContext sur l'écran PIN (.lock) :
  // évite tout gel ou crash GStreamer/WebKitGTK avant le déverrouillage.
  if (document.querySelector('.lock')) return;
  armSounds();
  document.removeEventListener('pointerdown', armOnce, true);
  document.removeEventListener('keydown', armOnce, true);
};
document.addEventListener('pointerdown', armOnce, { capture: true });
document.addEventListener('keydown', armOnce, { capture: true });

if (Capacitor.isNativePlatform()) {
  void SplashScreen.hide();
} else if (!isElectron && !isTauri) {
  registerSW({ immediate: true });
}

// Développement uniquement : accès aux stores pour les tests visuels automatisés.
if (import.meta.env.DEV) {
  void Promise.all([import('@/store/chat'), import('@/store/app'), import('@/core/chat/fx'), import('@/store/status'), import('@/store/safety'), import('@/core/safety/classifier'), import('@/store/call')]).then(([c, a, f, st, sf, cl, ca]) => {
    Object.assign(window, { __glimium: { useChat: c.useChat, useApp: a.useApp, playFx: f.playFx, useStatus: st.useStatus, useSafety: sf.useSafety, scanMedia: cl.scanMedia, useCall: ca.useCall, setCallTransport: ca.setCallTransport } });
  });
}

// Mode fantôme (M4) : WebRTC révélerait l’adresse IP réelle (même derrière Tor) → coupé net,
// et synchronisé immédiatement avec l’état natif au démarrage (même si localStorage a été vidé).
if (ghostOn()) blockWebRtcNow();
if (ghostPlatform() !== 'web') {
  void ghostStatus()
    .then((s) => {
      if (s.enabled || s.active) blockWebRtcNow();
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
