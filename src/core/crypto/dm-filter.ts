// Quelles rumeurs privées deviennent une bulle dans Messages ?
// Voir docs/GLIMIUM-PROTOCOLE.md §0.2 et §9.3.
//
// undr (et bientôt Glimium) envoie aussi, dans des enveloppes 1059, des messages de
// contrôle : « vu », « en train d'écrire », morceaux de fichier en base64, wizz, carte
// de profil… Sans ce filtre, ils apparaissaient ici comme des bulles vides ou du charabia.

import { getEventHash } from 'nostr-tools/pure';

export interface RumorLike {
  kind: number;
  tags: string[][];
  content: string;
}

export function isDisplayableRumor(rumor: RumorLike): boolean {
  // Seul le kind 14 est un message texte (NIP-17). 15, 7, 5, 214xx… : pas une bulle texte.
  if (rumor.kind !== 14) return false;
  // Ancien format undr : tout ce qui n'est pas « msg » est un contrôle.
  const mark = rumor.tags.find((t) => t[0] === 'berid')?.[1];
  if (mark !== undefined && mark !== 'msg') return false;
  return typeof rumor.content === 'string' && rumor.content.trim().length > 0;
}

export interface FullRumor extends RumorLike {
  id: string;
  pubkey: string;
  created_at: number;
}

/**
 * Contrôles que nostr-tools ne fait pas (GLIMIUM-PROTOCOLE.md §2) :
 * - l'id de la rumeur correspond bien à son contenu (sinon doublons et suppressions faussés) ;
 * - je suis l'auteur ou un destinataire (sinon on peut me glisser une fausse « conversation avec C »).
 * L'auteur = signataire du sceau est déjà vérifié par unwrapEvent (nostr-tools ≥ 2.25).
 */
export function isTrustedRumor(rumor: FullRumor, me: string): boolean {
  try {
    if (getEventHash(rumor) !== rumor.id) return false;
  } catch {
    return false;
  }
  return rumor.pubkey === me || rumor.tags.some((t) => t[0] === 'p' && t[1] === me);
}
