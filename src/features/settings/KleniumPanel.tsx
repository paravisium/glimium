import { useEffect, useState } from 'react';
import { enrollKleniumKey, listKleniumKeys, removeKleniumKey, type KleniumKeyEntry } from '@/core/crypto/vault';
import { kleniumSupported, kleniumTransport } from '@/lib/klenium';
import { useApp } from '@/store/app';
import { toast } from '@/ui/toast';

export function KleniumPanel() {
  const refreshKlenium = useApp((s) => s.refreshKlenium);
  const [keys, setKeys] = useState<KleniumKeyEntry[]>([]);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [waitingTouch, setWaitingTouch] = useState(false);

  const transport = kleniumTransport();
  const supported = kleniumSupported();

  async function reload() {
    setKeys(await listKleniumKeys());
    await refreshKlenium();
  }

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function addKey() {
    if (busy) return;
    setBusy(true);
    setWaitingTouch(true);
    try {
      const entry = await enrollKleniumKey(label);
      setLabel('');
      await reload();
      toast(`Clé « ${entry.label} » associée`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Association impossible');
    } finally {
      setWaitingTouch(false);
      setBusy(false);
    }
  }

  async function dropKey(entry: KleniumKeyEntry) {
    if (busy) return;
    setBusy(true);
    try {
      await removeKleniumKey(entry.id);
      await reload();
      toast(`Clé « ${entry.label} » retirée`);
    } finally {
      setBusy(false);
    }
  }

  if (!supported) return null;

  const hint =
    transport === 'tauri-usb'
      ? 'Branche ta clé ESP32-C3 en USB-C, clique ci-dessous puis appuie sur son bouton BOOT.'
      : 'Allume ta clé ESP32-C3 (Bluetooth), clique ci-dessous puis appuie sur son bouton BOOT.';

  return (
    <div className="mt-5 border-t border-line pt-4">
      <h3 className="text-[15px] font-bold">🔑 Clé matérielle Klenium (ESP32-C3)</h3>
      <p className="mt-1 text-[13px] text-mute">
        Déverrouille Glimium avec une clé physique (et une clé de secours si tu veux). {hint}
        Le micrologiciel Klenium 2 est requis. Avant de mettre ta clé à jour, vérifie que tu peux aussi ouvrir ton coffre sans elle.
      </p>

      {keys.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-[14px]">
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{k.label}</p>
                <p className="font-mono text-[12px] text-mute">ID {k.id.slice(0, 8).toUpperCase()}</p>
              </div>
              <button type="button" disabled={busy} onClick={() => void dropKey(k)} className="btn btn-ghost btn-sm">
                Retirer
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={keys.length ? 'Nom (ex. Clé de secours)' : 'Nom (ex. Clé principale)'}
          maxLength={40}
          className="field min-w-[160px] flex-1"
          disabled={busy}
        />
        <button type="button" disabled={busy} onClick={() => void addKey()} className="btn btn-light btn-sm">
          {waitingTouch ? 'Appuie sur le bouton BOOT…' : 'Associer une clé'}
        </button>
      </div>
    </div>
  );
}
