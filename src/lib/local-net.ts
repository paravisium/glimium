/**
 * Adresses du réseau local (maison, bureau, partage entre voisins).
 * Un relais en clair (ws://) n'est accepté que là : sur Internet, il laisserait voir
 * qui se connecte, quand, et quels événements passent (audit du 2 novembre 2026, point 8).
 */
function isPrivateV4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.lan') ||
    h.endsWith('.home.arpa')
  ) {
    return true;
  }
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const oct = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    if (oct.some((n) => n > 255)) return false;
    return isPrivateV4(oct[0]!, oct[1]!);
  }
  // IPv6 mappé IPv4 (forme décimale `::ffff:127.0.0.1` ou hex normalisée par URL `::ffff:7f00:1`).
  const mappedDec = h.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (mappedDec) {
    const oct = [Number(mappedDec[1]), Number(mappedDec[2]), Number(mappedDec[3]), Number(mappedDec[4])];
    if (oct.some((n) => n > 255)) return false;
    return isPrivateV4(oct[0]!, oct[1]!);
  }
  const mappedHex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16);
    const a = (hi >> 8) & 0xff;
    const b = hi & 0xff;
    return isPrivateV4(a, b);
  }
  // IPv6 : non spécifiée, boucle locale, ULA (fc00::/7), lien local (fe80::/10).
  return h === '::' || h === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h);
}

// Les anciennes listes signées et les réglages en cache peuvent encore citer ce domaine.
export function isRetiredEndpoint(url: string): boolean {
  try {
    return /(^|\.)qnz\.fr$/i.test(new URL(url).hostname.replace(/\.+$/, ''));
  } catch {
    return false;
  }
}

/** Relais utilisable : wss:// partout, ws:// seulement sur le réseau local. */
export function isAllowedRelayUrl(url: string): boolean {
  try {
    if (isRetiredEndpoint(url)) return false;
    const u = new URL(url.trim());
    if (u.protocol === 'wss:') return true;
    return u.protocol === 'ws:' && isLocalHost(u.hostname);
  } catch {
    return false;
  }
}
