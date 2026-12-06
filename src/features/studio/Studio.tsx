import { useEffect, useState } from 'react';
import { useApp } from '@/store/app';
import { clearNativePick, noteNativePick } from '@/lib/media-pick';
import { Screen } from '@/ui/screen';
import { Icon } from '@/ui/icons';

export function Studio() {
  const open = useApp((s) => s.studioOpen);
  const toggle = useApp((s) => s.toggleStudio);
  const publishMedia = useApp((s) => s.publishMedia);
  const publishing = useApp((s) => s.publishing);
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [origin, setOrigin] = useState<'camera' | 'gallery' | null>(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!open) {
      setFile(null);
      setCaption('');
      setOrigin(null);
    }
  }, [open]);

  function takeFile(list: FileList | null, from: 'camera' | 'gallery') {
    const next = list?.[0] ?? null;
    clearNativePick();
    if (!next) return;
    setOrigin(from);
    setFile(next);
  }

  if (!open) return null;

  const video = Boolean(file?.type.startsWith('video/'));

  return (
    <Screen className="z-[55]" label="Publier une photo">
      <header className="sheet-head center">
        <button type="button" onClick={() => toggle(false)} className="btn btn-ghost btn-sm" style={{ border: 0 }}>
          Annuler
        </button>
        <h2>Photo ou vidéo</h2>
        <button
          type="button"
          disabled={!file || publishing}
          onClick={() => file && void publishMedia(file, caption, origin ?? 'gallery')}
          className="btn btn-light btn-sm"
        >
          {publishing ? 'Envoi…' : 'Publier'}
        </button>
      </header>

      {file && preview ? (
        <div className="mx-4 mt-4 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-line bg-panel">
          {video ? (
            <video src={preview} controls playsInline className="max-h-full w-full object-contain" />
          ) : (
            <img src={preview} alt="" className="h-full w-full object-cover" />
          )}
        </div>
      ) : (
        <div className="mx-4 mt-2 flex min-h-0 flex-1 flex-col justify-center gap-3">
          <label className="relative flex cursor-pointer items-center gap-4 overflow-hidden rounded-2xl border border-line bg-panel px-5 py-5 text-left hover:border-brass/50">
            <input
              type="file"
              accept="image/*,video/*"
              className="absolute inset-0 z-10 cursor-pointer"
              style={{ opacity: 0.01, fontSize: 64 }}
              aria-label="Choisir dans la galerie"
              onClick={() => noteNativePick()}
              onChange={(e) => {
                takeFile(e.target.files, 'gallery');
                e.target.value = '';
              }}
            />
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brass/10 text-brass">
              <Icon name="image" className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-[17px] font-bold text-ink">Choisir dans la galerie</span>
              <span className="block text-[14px] text-mute">Une photo ou une vidéo déjà sur ton appareil</span>
            </span>
          </label>
          <label className="relative flex cursor-pointer items-center gap-4 overflow-hidden rounded-2xl border border-line bg-panel px-5 py-5 text-left hover:border-brass/50">
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="absolute inset-0 z-10 cursor-pointer"
              style={{ opacity: 0.01, fontSize: 64 }}
              aria-label="Prendre une photo"
              onClick={() => noteNativePick()}
              onChange={(e) => {
                takeFile(e.target.files, 'camera');
                e.target.value = '';
              }}
            />
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brass/10 text-brass">
              <Icon name="cam" className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-[17px] font-bold text-ink">Prendre une photo</span>
              <span className="block text-[14px] text-mute">Elle sera marquée « photo authentique »</span>
            </span>
          </label>
        </div>
      )}

      <div className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {file ? (
          <button type="button" onClick={() => setFile(null)} className="btn btn-ghost btn-sm mb-2">
            Changer de média
          </button>
        ) : null}
        <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          aria-label="Légende"
          placeholder="Ajoute une légende (facultatif)"
          rows={2}
          className="field resize-none"
        />
      </div>
    </Screen>
  );
}
