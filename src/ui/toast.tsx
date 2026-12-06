import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/store/app';
import { Icon } from '@/ui/icons';

type Toast = { id: number; text: string; kind: 'ok' | 'error' };

let push: ((t: Omit<Toast, 'id'>) => void) | null = null;

/** Affiche un court message de confirmation en bas de l’écran. */
export function toast(text: string, kind: Toast['kind'] = 'ok') {
  push?.({ text, kind });
}

export function Toaster() {
  const [current, setCurrent] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const publishing = useApp((s) => s.publishing);
  const error = useApp((s) => s.error);
  const wasPublishing = useRef(false);

  useEffect(() => {
    push = (t) => {
      window.clearTimeout(timer.current);
      setCurrent({ ...t, id: Date.now() });
      timer.current = window.setTimeout(() => setCurrent(null), 2600);
    };
    return () => {
      push = null;
    };
  }, []);

  useEffect(() => {
    if (wasPublishing.current && !publishing && !useApp.getState().error) toast('Publié. Ta voix circule.');
    wasPublishing.current = publishing;
  }, [publishing]);

  useEffect(() => {
    if (error) toast(error, 'error');
  }, [error]);

  if (!current) return null;
  return (
    <div key={current.id} role="status" aria-live="polite" className={`toast ${current.kind === 'error' ? 'error' : ''}`}>
      <Icon name={current.kind === 'error' ? 'alert' : 'flame'} className="h-5 w-5" />
      {current.text}
    </div>
  );
}
