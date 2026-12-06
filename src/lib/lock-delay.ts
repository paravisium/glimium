/**
 * Délai avant verrouillage automatique (appli en arrière-plan).
 * 0 = tout de suite. Par défaut 5 min : on ne redemande pas le code
 * pour un aller-retour rapide (répondre à un SMS, ouvrir l'appareil photo…).
 */
const KEY = 'glimium.lockDelay';
export const LOCK_DELAYS = [0, 60, 300, 900, 3600] as const;
export type LockDelay = (typeof LOCK_DELAYS)[number];
export const LOCK_DELAY_DEFAULT: LockDelay = 300;

export function getLockDelayS(): LockDelay {
  try {
    const v = Number(localStorage.getItem(KEY));
    if (localStorage.getItem(KEY) !== null && (LOCK_DELAYS as readonly number[]).includes(v)) return v as LockDelay;
  } catch {
    /* stockage indisponible */
  }
  return LOCK_DELAY_DEFAULT;
}

export function setLockDelayS(v: LockDelay): void {
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    /* stockage indisponible */
  }
}

/** Faut-il verrouiller au retour, après `hiddenAt` (ms) ? */
export function shouldLockOnResume(hiddenAt: number, now = Date.now(), delayS: number = getLockDelayS()): boolean {
  if (!hiddenAt) return false;
  return now - hiddenAt >= delayS * 1000;
}
