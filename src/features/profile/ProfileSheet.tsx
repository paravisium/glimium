import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/store/app';
import { Avatar } from '@/ui/avatar';
import { displayName } from '@/lib/display';
import { Screen } from '@/ui/screen';
import { Icon } from '@/ui/icons';

export function ProfileSheet() {
  const open = useApp((s) => s.profileOpen);
  const toggle = useApp((s) => s.toggleProfile);
  const pubkey = useApp((s) => s.pubkey);
  const profiles = useApp((s) => s.profiles);
  const updateProfile = useApp((s) => s.updateProfile);
  const publishing = useApp((s) => s.publishing);
  const inputRef = useRef<HTMLInputElement>(null);
  const me = pubkey ? profiles[pubkey] : undefined;
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const preview = photo ? URL.createObjectURL(photo) : me?.picture;

  useEffect(() => {
    if (!open) return;
    setName(displayName(me, pubkey ?? undefined));
    setPhoto(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || !pubkey) return null;

  return (
    <Screen className="z-[70]" label="Modifier mon profil">
      <header className="sheet-head center">
        <button type="button" onClick={() => toggle(false)} className="btn btn-ghost btn-sm" style={{ border: 0 }}>
          Annuler
        </button>
        <h2>Mon profil</h2>
        <button type="button" disabled={publishing} onClick={() => void updateProfile(name, photo)} className="btn btn-light btn-sm">
          {publishing ? 'Envoi…' : 'Enregistrer'}
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button type="button" onClick={() => inputRef.current?.click()} className="group mx-auto mt-10 block rounded-full" aria-label="Changer la photo">
          <span className="relative block">
            {preview ? (
              <img src={preview} alt="" className="h-28 w-28 rounded-full object-cover" />
            ) : (
              <Avatar pubkey={pubkey} picture={me?.picture} name={name} size={112} />
            )}
            <span className="absolute right-0 bottom-0 grid h-9 w-9 place-items-center rounded-full bg-brass text-on-brass ring-4 ring-void">
              <Icon name="cam" className="h-4 w-4" />
            </span>
          </span>
        </button>
        <p className="mt-3 text-center text-[14px] text-mute">Touche pour changer la photo</p>
        <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        <label className="mt-8 block text-[14px] font-bold text-mute" htmlFor="profile-name">
          Ton nom affiché
        </label>
        <input
          id="profile-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Comment veux-tu qu’on t’appelle ?"
          className="field mt-2"
        />
        <p className="mt-2 text-[13px] text-mute">Pas besoin de ton vrai nom. Un pseudo suffit.</p>
      </div>
    </Screen>
  );
}
