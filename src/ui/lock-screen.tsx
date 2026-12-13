import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/store/app';
import { Mark } from '@/ui/icons';
import { toast } from '@/ui/toast';
import { hasShortPin } from '@/lib/pin-strength';
import { PIN_MIN } from '@/core/crypto/vault';
import { kleniumSupported } from '@/lib/klenium';
import { t } from '@/lib/i18n';
import { PinPad } from '@/ui/pin-pad';

export function LockScreen() {
  const unlock = useApp((s) => s.unlock);
  const unlockBiometric = useApp((s) => s.unlockBiometric);
  const unlockKlenium = useApp((s) => s.unlockKlenium);
  const pinReady = useApp((s) => s.pinReady);
  const webauthnReady = useApp((s) => s.webauthnReady);
  const webauthnOk = useApp((s) => s.webauthnOk);
  const kleniumReady = useApp((s) => s.kleniumReady);
  const error = useApp((s) => s.error);
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kleniumTouch, setKleniumTouch] = useState(false);
  const lastError = useRef(error);
  const pinRef = useRef(pin);
  const askedBio = useRef(false);
  pinRef.current = pin;

  useEffect(() => {
    if (askedBio.current || !webauthnReady || !webauthnOk) return;
    askedBio.current = true;
    setBusy(true);
    void unlockBiometric().finally(() => setBusy(false));
  }, [unlockBiometric, webauthnOk, webauthnReady]);

  useEffect(() => {
    if (error && error !== lastError.current) {
      setShake(true);
      setPin('');
      const timer = window.setTimeout(() => setShake(false), 450);
      lastError.current = error;
      return () => clearTimeout(timer);
    }
    lastError.current = error;
  }, [error]);

  async function openWith(code: string) {
    if (code.length < 4 || busy) return;
    setBusy(true);
    try {
      await unlock(code);
      if (hasShortPin()) toast(t('lock.shortPin', { n: PIN_MIN }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lock">
      <Mark size={64} />
      <h1 className="mt-5 text-[26px] font-bold">{t('lock.title')}</h1>
      <p className="mt-2 text-center text-[15px] text-mute">{pinReady ? t('lock.pin') : t('lock.bio')}</p>
      {webauthnReady && webauthnOk ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void unlockBiometric().finally(() => setBusy(false));
          }}
          className="btn btn-light btn-block mt-6"
          style={{ minHeight: 52 }}
        >
          {t('lock.bio.btn')}
        </button>
      ) : null}
      {kleniumReady && kleniumSupported() ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setKleniumTouch(true);
            void unlockKlenium().finally(() => {
              setKleniumTouch(false);
              setBusy(false);
            });
          }}
          className="btn btn-light btn-block mt-3"
          style={{ minHeight: 52 }}
        >
          {kleniumTouch ? 'Appuie sur le bouton de ta clé Klenium…' : '🔑 Ouvrir avec ma clé Klenium'}
        </button>
      ) : null}
      {pinReady ? (
        <form
          className="mt-6 w-full"
          onSubmit={(e) => {
            e.preventDefault();
            void openWith(pinRef.current);
          }}
        >
          {error ? <p className="mb-3 text-[14px] text-ember">{error}</p> : null}
          <PinPad
            value={pin}
            onChange={setPin}
            busy={busy}
            shake={shake}
            digitsLabel={t('lock.digits', { n: pin.length })}
            onSubmit={() => void openWith(pinRef.current)}
          />
          <button
            type="submit"
            disabled={pin.length < 4 || busy}
            className="btn btn-light btn-block mt-6"
            style={{ minHeight: 52 }}
          >
            {busy ? t('lock.opening') : t('lock.open')}
          </button>
        </form>
      ) : error ? (
        <p className="mt-4 text-[14px] text-ember">{error}</p>
      ) : null}
    </div>
  );
}
