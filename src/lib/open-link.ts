/**
 * Ouvre un lien web dans le navigateur du système, jamais à la place de l'appli.
 *  - bureau (Tauri) : commande native `open_url` ;
 *  - Android / iOS (Capacitor) : la navigation vers un site externe est confiée au système ;
 *  - web : nouvel onglet.
 */
export function openLink(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  if (typeof window === 'undefined') return;
  if ('__TAURI_INTERNALS__' in window) {
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('open_url', { url }))
      .catch(() => window.open(url, '_blank', 'noopener,noreferrer'));
    return;
  }
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) {
    window.location.href = url;
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
