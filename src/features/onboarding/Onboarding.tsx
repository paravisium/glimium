import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { STARTER_PACKS } from '@/features/onboarding/packs';
import { useApp } from '@/store/app';
import { PIN_MIN } from '@/core/crypto/vault';
import { Icon, Mark, Vault } from '@/ui/icons';
import { PinPairForm } from '@/ui/pin-pair';
import { RELEASES_PAGE } from '@/lib/updater';
import { t } from '@/lib/i18n';

export function Onboarding() {
  const complete = useApp((s) => s.completeOnboarding);
  const restoreAccount = useApp((s) => s.restoreAccount);
  const error = useApp((s) => s.error);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [showRestore, setShowRestore] = useState(false);
  const [mnemonic, setMnemonic] = useState('');
  const [backupWords, setBackupWords] = useState('');
  const [restorePin, setRestorePin] = useState('');
  const [restoreDuress, setRestoreDuress] = useState('');
  const [entering, setEntering] = useState(false);

  function toggle(id: string) {
    setPicked((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= 2) return [cur[1], id];
      return [...cur, id];
    });
  }

  const restorePinsOk =
    restorePin.length >= PIN_MIN && restoreDuress.length >= PIN_MIN && restorePin !== restoreDuress;

  return (
    <div className="welcome">
      <section className="welcome-art">
        <span className="wordmark">
          <Mark size={40} />
          <span className="wordmark-text">GLIMIUM</span>
        </span>
        <div>
          <h1>{t('on.hero')}</h1>
          <p className="sub">{t('on.sub')}</p>
        </div>
        <div className="vault">
          <Vault />
        </div>
      </section>

      <section className="welcome-form">
        <div className="progress-dots" aria-hidden>
          <i className={step === 0 ? 'on' : ''} />
          <i className={step === 1 ? 'on' : ''} />
          <i className={step === 2 ? 'on' : ''} />
        </div>

        {step === 0 ? (
          <div key="s0" className="step-anim">
            <h2>{t('on.welcome')}</h2>
            <p className="lead">{t('on.lead')}</p>
            <ul className="promises">
              <li>
                <Icon name="key" className="h-6 w-6" />
                <span>
                  <strong>{t('on.p1.t')}</strong>
                  {t('on.p1.d')}
                </span>
              </li>
              <li>
                <Icon name="network" className="h-6 w-6" />
                <span>
                  <strong>{t('on.p2.t')}</strong>
                  {t('on.p2.d')}
                </span>
              </li>
              <li>
                <Icon name="tune" className="h-6 w-6" />
                <span>
                  <strong>{t('on.p3.t')}</strong>
                  {t('on.p3.d')}
                </span>
              </li>
            </ul>
            <div className="mt-8 grid gap-2">
              <button type="button" className="btn btn-light btn-block" style={{ minHeight: 52 }} onClick={() => setStep(1)}>
                {t('on.start')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                aria-expanded={showRestore}
                onClick={() => setShowRestore((v) => !v)}
              >
                {showRestore ? t('on.close') : t('on.haveAccount')}
              </button>
              {!Capacitor.isNativePlatform() && !('__TAURI_INTERNALS__' in window) ? (
                <div className="mt-3 grid gap-2 rounded-2xl border border-line bg-panel p-3">
                  <p className="text-[13px] text-mute">{t('on.install')}</p>
                  <a className="btn btn-light btn-block" style={{ minHeight: 44 }} href={RELEASES_PAGE} target="_blank" rel="noopener noreferrer">
                    {t('on.apk')}
                  </a>
                  <a className="btn btn-ghost btn-block" style={{ minHeight: 44 }} href="/presentation.html#ios">
                    {t('on.ios')}
                  </a>
                </div>
              ) : null}
            </div>
            {showRestore ? (
              <form
                className="step-anim mt-3 rounded-2xl border border-line bg-panel p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!mnemonic.trim() || !restorePinsOk) return;
                  void restoreAccount(mnemonic, backupWords, restorePin, restoreDuress).catch(() => undefined);
                }}
              >
                <label htmlFor="restore-words" className="text-[15px] font-bold">
                  {t('on.restore.words')}
                </label>
                <p className="mt-1 text-[14px] text-mute">{t('on.restore.words.hint')}</p>
                <textarea
                  id="restore-words"
                  value={mnemonic}
                  onChange={(e) => setMnemonic(e.target.value)}
                  rows={3}
                  className="field mt-3 resize-none"
                />
                <label htmlFor="restore-backup" className="mt-4 block text-[15px] font-bold">
                  {t('on.restore.backup')} <span className="font-normal text-mute">{t('on.restore.backup.opt')}</span>
                </label>
                <p className="mt-1 text-[14px] text-mute">{t('on.restore.backup.hint')}</p>
                <textarea
                  id="restore-backup"
                  value={backupWords}
                  onChange={(e) => setBackupWords(e.target.value)}
                  rows={2}
                  className="field mt-3 resize-none"
                />
                <label htmlFor="restore-pin" className="mt-4 block text-[15px] font-bold">
                  {t('on.restore.pin')}
                </label>
                <p className="mt-1 text-[14px] text-mute">{t('on.restore.pin.hint')}</p>
                <input
                  id="restore-pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={restorePin}
                  onChange={(e) => setRestorePin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder={t('on.restore.pin.ph', { n: PIN_MIN })}
                  className="field mt-2"
                />
                <label htmlFor="restore-duress" className="mt-4 block text-[15px] font-bold text-ember">
                  {t('on.restore.duress')}
                </label>
                <p className="mt-1 text-[14px] text-mute">{t('on.restore.duress.hint')}</p>
                <input
                  id="restore-duress"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={restoreDuress}
                  onChange={(e) => setRestoreDuress(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder={t('on.restore.duress.ph')}
                  className="field mt-2"
                  style={{ borderColor: 'color-mix(in srgb, var(--color-ember) 33%, transparent)' }}
                />
                {restorePin.length >= PIN_MIN && restoreDuress.length >= PIN_MIN && restorePin === restoreDuress ? (
                  <p className="mt-2 text-[14px] text-ember">{t('on.restore.diff')}</p>
                ) : null}
                {error ? <p className="mt-2 text-[14px] text-ember">{error}</p> : null}
                <button type="submit" disabled={!mnemonic.trim() || !restorePinsOk} className="btn btn-light btn-block mt-3">
                  {t('on.restore.submit')}
                </button>
              </form>
            ) : null}
          </div>
        ) : step === 1 ? (
          <div key="s1" className="step-anim">
            <button type="button" onClick={() => setStep(0)} className="btn btn-ghost btn-sm mb-4" style={{ border: 0, paddingLeft: 0 }}>
              <Icon name="back" className="h-4 w-4" />
              {t('on.back')}
            </button>
            <h2>{t('on.interests')}</h2>
            <p className="lead">{t('on.interests.lead')}</p>
            <div className="pack-grid">
              {STARTER_PACKS.map((pack) => {
                const on = picked.includes(pack.id);
                return (
                  <button key={pack.id} aria-pressed={on} type="button" onClick={() => toggle(pack.id)} className="pack">
                    <span className="pack-check" aria-hidden>
                      <Icon name="check" className="h-3.5 w-3.5" />
                    </span>
                    <strong>{pack.title}</strong>
                    <span>{pack.kicker}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={picked.length !== 2}
              onClick={() => setStep(2)}
              className="btn btn-light btn-block mt-6"
              style={{ minHeight: 52 }}
            >
              {picked.length === 2
                ? t('on.continue.codes')
                : t('on.continue.need', { n: 2 - picked.length, s: picked.length === 0 ? 's' : '' })}
            </button>
          </div>
        ) : (
          <div key="s2" className="step-anim">
            <button type="button" onClick={() => setStep(1)} className="btn btn-ghost btn-sm mb-4" style={{ border: 0, paddingLeft: 0 }}>
              <Icon name="back" className="h-4 w-4" />
              {t('on.back')}
            </button>
            <h2>{t('on.codes')}</h2>
            <p className="lead">{t('on.codes.lead')}</p>
            <div className="mt-5">
              <PinPairForm
                submitLabel={entering ? t('on.creating') : t('on.enter')}
                onSubmit={async (pin, duress) => {
                  setEntering(true);
                  try {
                    await complete(picked, pin, duress);
                  } finally {
                    setEntering(false);
                  }
                }}
              />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
