import { useEffect, useState } from 'react';
import { useApp } from '@/store/app';
import { Screen } from '@/ui/screen';
import { Icon } from '@/ui/icons';
import { formatVoiceTime, useVoiceRec, VoicePlayer } from '@/ui/voice';
import { NoteCard } from '@/features/feed/NoteCard';

export function Compose() {
  const open = useApp((s) => s.composeOpen);
  const quoteTarget = useApp((s) => s.quoteTarget);
  const toggle = useApp((s) => s.toggleCompose);
  const studio = useApp((s) => s.toggleStudio);
  const publishNote = useApp((s) => s.publishNote);
  const publishVoice = useApp((s) => s.publishVoice);
  const publishing = useApp((s) => s.publishing);
  const [text, setText] = useState('');
  const rec = useVoiceRec();
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!open) rec.reset();
  }, [open]);

  useEffect(() => {
    if (!rec.file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(rec.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [rec.file]);

  if (!open) return null;

  const canSend = !publishing && (Boolean(rec.file) || Boolean(text.trim()));

  function close() {
    rec.reset();
    setText('');
    toggle(false);
  }

  function send() {
    const extraTags: string[][] = quoteTarget
      ? [
          ['q', quoteTarget.event.id, '', quoteTarget.event.pubkey],
          ['p', quoteTarget.event.pubkey],
        ]
      : [];
    if (rec.file) {
      void publishVoice(rec.file, rec.ms / 1000, text, extraTags).then(() => {
        rec.reset();
        setText('');
      });
      return;
    }
    void publishNote(text, extraTags).then(() => setText(''));
  }

  return (
    <Screen className="z-[55]" label={quoteTarget ? 'Citer une publication' : 'Nouvelle publication'}>
      <header className="sheet-head center">
        <button type="button" onClick={close} className="btn btn-ghost btn-sm" style={{ border: 0 }}>
          Annuler
        </button>
        <h2>{quoteTarget ? 'Citer' : 'Nouvelle publication'}</h2>
        <button type="button" disabled={!canSend} onClick={send} className="btn btn-light btn-sm">
          {publishing ? 'Envoi…' : 'Publier'}
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <textarea
          autoFocus={rec.phase === 'idle'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Ton texte"
          placeholder={
            rec.phase === 'idle'
              ? quoteTarget
                ? 'Ajoute ton commentaire…'
                : 'Qu’as-tu envie de dire ?'
              : 'Ajoute une légende (facultatif)'
          }
          className="min-h-[120px] flex-1 resize-none bg-transparent px-5 py-4 text-[19px] leading-relaxed outline-none placeholder:text-mute"
        />
        {quoteTarget ? (
          <div className="px-5 pb-4">
            <NoteCard note={quoteTarget} mode="embedded" />
          </div>
        ) : null}
      </div>
      <div className="border-t border-line px-4 py-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {rec.phase === 'rec' ? (
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-3 text-[16px] font-bold text-ember">
              <span className="rec-dot" />
              Enregistrement {formatVoiceTime(rec.ms)}
            </p>
            <button type="button" onClick={() => rec.stop()} className="btn btn-light btn-sm">
              Terminer
            </button>
          </div>
        ) : rec.phase === 'done' && rec.file ? (
          <div className="space-y-2">
            <VoicePlayer src={preview} duration={rec.ms / 1000} seed="draft" />
            <button type="button" onClick={() => rec.reset()} className="btn btn-ghost btn-sm">
              Recommencer
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[14px] text-mute">Ajouter</span>
            <button
              type="button"
              onClick={() => {
                rec.reset();
                toggle(false);
                studio(true, 'camera');
              }}
              className="btn btn-ghost btn-sm"
            >
              <Icon name="cam" className="h-4 w-4" />
              Photo
            </button>
            <button
              type="button"
              onClick={() => {
                rec.reset();
                toggle(false);
                studio(true, 'gallery');
              }}
              className="btn btn-ghost btn-sm"
            >
              <Icon name="image" className="h-4 w-4" />
              Galerie
            </button>
            <button type="button" onClick={() => void rec.start()} className="btn btn-ghost btn-sm">
              <Icon name="mic" className="h-4 w-4" />
              Vocal
            </button>
          </div>
        )}
        {rec.error ? <p className="mt-2 text-[14px] text-ember">{rec.error}</p> : null}
      </div>
    </Screen>
  );
}
