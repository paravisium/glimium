import { Capacitor } from '@capacitor/core';
import { CallScreen } from '@/features/call/CallScreen';
import { IosInstallHint } from '@/ui/ios-install';
import { useEffect, useState } from 'react';
import { useApp } from '@/store/app';
import { useCall } from '@/store/call';
import { getLockDelayS, shouldLockOnResume } from '@/lib/lock-delay';
import { clearLockscreenCall, isLockscreenCall } from '@/lib/inbox-native';
import { isNativePickOpen } from '@/lib/media-pick';
import { Onboarding } from '@/features/onboarding/Onboarding';
import { LockScreen } from '@/ui/lock-screen';
import { PinSetup } from '@/ui/pin-pair';
import { Shell } from '@/ui/shell';
import { Mark } from '@/ui/icons';

export default function App() {
  const phase = useApp((s) => s.phase);
  const boot = useApp((s) => s.boot);
  const callPhase = useCall((s) => s.phase);
  const [lockscreenCall, setLockscreenCall] = useState(false);

  useEffect(() => {
    void boot();
  }, [boot]);

  // Audit M3 : appel entrant par-dessus l'écran verrouillé Android → n'afficher que CallScreen,
  // puis verrouiller immédiatement dès la fin de l'appel (ne jamais exposer messages/réglages).
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const onCallOverLock = () => setLockscreenCall(true);
    window.addEventListener('glimium:lockscreen-call', onCallOverLock);
    void isLockscreenCall().then((active) => {
      if (active) setLockscreenCall(true);
    });
    return () => window.removeEventListener('glimium:lockscreen-call', onCallOverLock);
  }, []);

  useEffect(() => {
    if (!lockscreenCall) return;
    if (callPhase === 'idle') {
      const t = window.setTimeout(() => {
        if (useCall.getState().phase === 'idle') {
          setLockscreenCall(false);
          void clearLockscreenCall();
          useApp.getState().lockIfProtected();
        }
      }, 2500);
      return () => window.clearTimeout(t);
    }
    if (callPhase === 'ended') {
      const t = window.setTimeout(() => {
        setLockscreenCall(false);
        void clearLockscreenCall();
        useApp.getState().lockIfProtected();
      }, 1200);
      return () => window.clearTimeout(t);
    }
  }, [lockscreenCall, callPhase]);

  // Appli bureau : partage du relais d'appel avec les contacts, une fois le compte ouvert.
  useEffect(() => {
    if (phase !== 'boot' && phase !== 'onboarding' && phase !== 'pins' && phase !== 'lock') {
      void import('@/lib/relay-host').then((m) => m.startRelaySharing());
    }
  }, [phase]);

  useEffect(() => {
    // Android / iOS : le délai est géré dans store/app (appStateChange).
    // Ici : web, PWA, bureau — ne pas verrouiller pour un onglet quitté 2 secondes.
    if (Capacitor.isNativePlatform()) return;
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) {
        if (isNativePickOpen()) return;
        hiddenAt = Date.now();
        if (getLockDelayS() === 0) useApp.getState().lockIfProtected();
        return;
      }
      const away = hiddenAt;
      hiddenAt = 0;
      if (!isNativePickOpen() && shouldLockOnResume(away)) useApp.getState().lockIfProtected();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  if (phase === 'boot') {
    return (
      <div className="boot" role="status" aria-label="Ouverture de Glimium">
        <Mark size={96} />
        <span className="wordmark-text">GLIMIUM</span>
      </div>
    );
  }
  if (phase === 'onboarding') return <Onboarding />;
  if (phase === 'pins') return <PinSetup />;
  if (lockscreenCall) {
    return (
      <>
        <LockScreen />
        <CallScreen />
      </>
    );
  }
  if (phase === 'lock') {
    return (
      <>
        <LockScreen />
        <CallScreen />
      </>
    );
  }
  return (
    <>
      <Shell />
      <CallScreen />
      <IosInstallHint />
    </>
  );
}
