/** Petit canal pour déclencher un effet plein écran depuis n'importe où (store, interface). */
import type { Fx } from './protocol';

type Listener = (fx: Fx) => void;
const listeners = new Set<Listener>();

export function playFx(fx: Fx): void {
  for (const fn of listeners) fn(fx);
}

export function onFx(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
