/**
 * Code PIN trop court (ancien minimum : 4 chiffres). On ne garde qu'un drapeau sur l'appareil,
 * posé au déverrouillage, pour inviter à passer à 6 chiffres dans Réglages → Sécurité.
 */
const KEY = 'glimium.pin.short';

export function markShortPin(short: boolean): void {
  try {
    if (short) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* stockage indisponible */
  }
}

export function hasShortPin(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
