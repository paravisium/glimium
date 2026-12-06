/** Vrai pendant (et juste après) le sélecteur photo / caméra du téléphone. */
let holdUntil = 0;

export function isNativePickOpen(): boolean {
  return Date.now() < holdUntil;
}

/** À appeler au tap Galerie / Photo, avant que l’app passe en fond. */
export function noteNativePick(): void {
  holdUntil = Date.now() + 120_000;
}

/** L’app est revenue au premier plan, ou un fichier a été choisi. */
export function clearNativePick(): void {
  holdUntil = Date.now() + 1600;
}
