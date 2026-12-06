/**
 * Mode discret, côté appli : toujours actif, sans réglage. La clé est tirée de la clé de
 * conversation NIP-44 (la même des deux côtés). Seul état : « j'écris en mode discret » ou non.
 */
import { create } from 'zustand';

type DiscretState = {
  /** Écrire en mode discret dans cette conversation (bouton 🕵️ à côté du ⚡). */
  compose: Record<string, boolean>;
  setCompose: (peer: string, on: boolean) => void;
};

export const useDiscret = create<DiscretState>((set, get) => ({
  compose: {},
  setCompose: (peer, on) => set({ compose: { ...get().compose, [peer]: on } }),
}));

// Anciennes préférences (phrases retenues, style, affichage) : plus utilisées, on les efface.
try {
  for (const k of ['glimium.discret.keys', 'glimium.discret.muted', 'glimium.discret.style']) localStorage.removeItem(k);
} catch {
  /* stockage indisponible */
}
