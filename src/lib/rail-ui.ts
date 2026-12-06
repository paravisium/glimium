const KEY = 'glimium.railCompact';
const CTX_KEY = 'glimium.contextCollapsed';

export function railCompactOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setRailCompact(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
}

/** Panneau droit (relais / accueil) replié sur grand écran. */
export function contextCollapsedOn(): boolean {
  try {
    return localStorage.getItem(CTX_KEY) === '1';
  } catch {
    return false;
  }
}

export function setContextCollapsed(on: boolean): void {
  try {
    localStorage.setItem(CTX_KEY, on ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
}

export function desktopLayout(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 701px)').matches;
}
