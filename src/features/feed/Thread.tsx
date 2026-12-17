import { useSideSwipe } from './flow';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/store/app';
import { NoteCard } from '@/features/feed/NoteCard';
import { Screen } from '@/ui/screen';
import { Icon } from '@/ui/icons';
import { displayName } from '@/lib/display';

export function Thread() {
  const id = useApp((s) => s.threadId);
  const root = useApp((s) => s.threadRoot);
  const notes = useApp((s) => s.notes);
  const replies = useApp((s) => s.threadReplies);
  const parent = useApp((s) => s.threadParent);
  const focus = useApp((s) => s.threadFocus);
  const close = useApp((s) => s.closeThread);
  const setParent = useApp((s) => s.setThreadParent);
  const replyTo = useApp((s) => s.replyTo);
  const publishing = useApp((s) => s.publishing);
  const profiles = useApp((s) => s.profiles);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus, parent?.id]);

  const swipe = useSideSwipe('right', close);
  if (!id) return null;

  const citations = notes.filter(n => n.event.kind === 1 && n.event.tags.some(tag => tag[0] === 'q' && tag[1] === id));
  const parentName = parent
    ? displayName(profiles[parent.pubkey], parent.pubkey)
    : root
      ? displayName(root.profile, root.event.pubkey)
      : '';
  const answeringOther = Boolean(parent && root && parent.id !== root.event.id);

  function send() {
    if (!text.trim() || publishing) return;
    void replyTo(text).then(() => setText(''));
  }

  return (
    <Screen className="z-50" label="Conversation">
      <header className="sheet-head">
        <button type="button" onClick={close} aria-label="Retour" className="icon-btn">
          <Icon name="back" className="h-5 w-5" />
        </button>
        <h2>Conversation</h2>
      </header>

      <div {...swipe} className="min-h-0 flex-1 overflow-y-auto">
        {root ? (
          <NoteCard note={root} mode="thread" />
        ) : (
          <p className="px-8 py-10 text-center text-[15px] text-mute">Chargement…</p>
        )}

        {citations.length > 0 && (
          <details key={id} className="flow-details">
            <summary>Citations dans ton fil</summary>
            {citations.map(n => <NoteCard key={n.event.id} note={n} mode="embedded" />)}
          </details>
        )}
        {replies.length === 0 ? (
          <div className="empty" style={{ paddingTop: 32 }}>
            <Icon name="comment" className="h-10 w-10 text-brass" />
            <h2>Pas encore de réponse</h2>
            <p>Lance la discussion avec le champ en bas.</p>
          </div>
        ) : (
          <>
            <p className="px-5 pt-4 pb-1 text-[14px] font-bold text-mute">
              {replies.length} {replies.length > 1 ? 'réponses' : 'réponse'}
            </p>
            {replies.map((n) => (
              <NoteCard key={n.event.id} note={n} mode="reply" />
            ))}
          </>
        )}
      </div>

      <form
        className="dock"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {answeringOther ? (
          <div className="mb-2 flex items-center justify-between px-1">
            <p className="text-[14px] text-mute">
              Tu réponds à <span className="font-bold text-ink">{parentName}</span>
            </p>
            <button
              type="button"
              onClick={() => (root ? setParent({ id: root.event.id, pubkey: root.event.pubkey }) : setParent(null))}
              className="text-[14px] text-mute underline"
            >
              Annuler
            </button>
          </div>
        ) : null}
        <div className="dock-row">
          <input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Ta réponse"
            placeholder={parentName ? `Répondre à ${parentName}` : 'Ta réponse'}
          />
          <button type="submit" disabled={!text.trim() || publishing} aria-label="Envoyer la réponse" className="send-btn">
            <Icon name="send" className="h-5 w-5" />
          </button>
        </div>
      </form>
    </Screen>
  );
}
