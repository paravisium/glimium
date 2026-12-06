import { useState } from 'react';
import { useApp } from '@/store/app';
import { PIN_MIN } from '@/core/crypto/vault';

export function PinPairForm({
  submitLabel,
  onSubmit,
}: {
  submitLabel: string;
  onSubmit: (pin: string, duress: string) => Promise<void>;
}) {
  const storeError = useApp((s) => s.error);
  const [pin, setPin] = useState('');
  const [duress, setDuress] = useState('');
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');

  const same = pin.length >= PIN_MIN && duress.length >= PIN_MIN && pin === duress;
  const ready = pin.length >= PIN_MIN && duress.length >= PIN_MIN && pin !== duress && !busy;

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) {
          setHint(same ? 'Les deux codes doivent être différents.' : `Chaque code a au moins ${PIN_MIN} chiffres.`);
          return;
        }
        setHint('');
        setBusy(true);
        void onSubmit(pin, duress).finally(() => setBusy(false));
      }}
    >
      <label className="block">
        <span className="text-[14px] font-bold">Code secret</span>
        <p className="mt-1 text-[13px] text-mute">C’est celui qui ouvre vraiment l’app.</p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
          placeholder={`${PIN_MIN} chiffres ou plus`}
          className="field mt-2"
        />
      </label>
      <label className="block">
        <span className="text-[14px] font-bold text-ember">Code de panique</span>
        <p className="mt-1 text-[13px] text-mute">
          Si on te force à ouvrir, ce code affiche un compte vide. Personne ne doit le deviner.
        </p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          value={duress}
          onChange={(e) => setDuress(e.target.value.replace(/\D/g, '').slice(0, 12))}
          placeholder="Un autre code, différent"
          className="field mt-2"
          style={{ borderColor: 'color-mix(in srgb, var(--color-ember) 33%, transparent)' }}
        />
      </label>
      {hint || storeError ? <p className="text-[14px] text-ember">{hint || storeError}</p> : null}
      <button type="submit" disabled={!ready} className="btn btn-light btn-block" style={{ minHeight: 52 }}>
        {busy ? 'Enregistrement…' : submitLabel}
      </button>
    </form>
  );
}

export function PinSetup() {
  const finish = useApp((s) => s.finishLaunchPins);
  return (
    <div className="welcome">
      <section className="welcome-art">
        <span className="wordmark">
          <span className="wordmark-text">GLIMIUM</span>
        </span>
        <div>
          <h1>Deux codes, dès maintenant.</h1>
          <p className="sub">Sans ça, n’importe qui avec le téléphone entre dans ton compte.</p>
        </div>
      </section>
      <section className="welcome-form">
        <h2>Protège ton compte</h2>
        <p className="lead">Tu ne pourras plus ouvrir l’app sans le code secret.</p>
        <div className="mt-6">
          <PinPairForm submitLabel="Enregistrer mes codes" onSubmit={finish} />
        </div>
      </section>
    </div>
  );
}
