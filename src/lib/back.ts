/**
 * Un seul « retour » pour toute l'appli : bouton retour d'Android, glissement depuis le bord,
 * touche Échap. Il ferme ce qui est au premier plan, dans l'ordre où l'utilisateur l'a ouvert.
 */
import { useEffect, useRef } from 'react';
import { useApp } from '@/store/app';
import { isGroupKey } from '@/store/groups';
import { useSettingsNav } from '@/features/settings/Settings';

/** Fenêtres locales (agrandissement d'une photo, menu, signalement) : la dernière ouverte se ferme en premier. */
const layers: { current: () => void }[] = [];

/** À appeler dans un composant superposé : le retour le fermera tant qu'il est affiché. */
export function useBackLayer(active: boolean, close: () => void): void {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!active) return;
    layers.push(ref);
    return () => {
      const i = layers.lastIndexOf(ref);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [active]);
}

function wide(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(min-width: 1000px)').matches;
}

/** Y a-t-il quelque chose à fermer avant de changer d'onglet ? */
export function hasBackLayer(): boolean {
  const a = useApp.getState();
  return (
    layers.length > 0 ||
    !!a.threadId ||
    !!a.viewingPubkey ||
    a.profileOpen ||
    a.composeOpen ||
    a.studioOpen ||
    (a.tab === 'messages' && !!a.dmPeer && !isGroupKey(a.dmPeer)) ||
    (a.tab === 'groups' && !!a.dmPeer && isGroupKey(a.dmPeer)) ||
    (a.tab === 'settings' && !wide() && !!useSettingsNav.getState().cat)
  );
}

/** Revient d'un cran. Renvoie false s'il n'y a plus rien à fermer (on est sur le fil). */
export function goBack(): boolean {
  const top = layers[layers.length - 1];
  if (top) {
    top.current();
    return true;
  }
  const a = useApp.getState();
  // Le profil s'ouvre par-dessus une conversation : on le ferme d'abord.
  if (a.viewingPubkey) return a.closePerson(), true;
  if (a.threadId) return a.closeThread(), true;
  if (a.profileOpen) return a.toggleProfile(false), true;
  if (a.composeOpen) return a.toggleCompose(false), true;
  if (a.studioOpen) return a.toggleStudio(false), true;
  if (
    (a.tab === 'messages' && a.dmPeer && !isGroupKey(a.dmPeer)) ||
    (a.tab === 'groups' && a.dmPeer && isGroupKey(a.dmPeer))
  )
    return a.setDmPeer(null), true;
  if (a.tab === 'settings' && !wide() && useSettingsNav.getState().cat) return useSettingsNav.getState().open(null), true;
  if (a.tab !== 'feed') return a.setTab('feed'), true;
  return false;
}
