/**
 * iPhone / iPad dans Safari : l'appli s'installe en « web app » (plein écran, icône,
 * notifications iOS 16.4+), mais Safari ne le propose jamais tout seul. On explique comment.
 */
import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { t } from '@/lib/i18n';

const KEY = 'glimium.iosHint';

function shouldShow(): boolean {
  if (typeof navigator === 'undefined' || Capacitor.isNativePlatform()) return false;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
  try {
    if (localStorage.getItem(KEY)) return false;
  } catch {
    /* rien */
  }
  return ios && !standalone;
}

export function IosInstallHint() {
  const [show, setShow] = useState(shouldShow);
  if (!show) return null;
  const close = () => {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* rien */
    }
    setShow(false);
  };
  return (
    <div className="ios-hint" role="dialog" aria-label={t('ios.title')}>
      <strong>{t('ios.title')}</strong>
      <p>
        {t('ios.step1')} <span className="ios-share" aria-hidden>⎙</span> {t('ios.step2')}
      </p>
      <button type="button" className="btn btn-ghost btn-sm" onClick={close}>
        {t('ios.ok')}
      </button>
    </div>
  );
}
