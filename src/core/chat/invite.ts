/**
 * Codes d'invitation à un groupe (§5.2, extension locale au-dessus du NIP-17 : voir
 * store/groups.ts). Un code auto-suffisant (pas de serveur à interroger) : il porte tout ce
 * qu'il faut pour que la personne qui le reçoit puisse envoyer un message privé chiffré
 * classique à l'admin qui l'a créé, sans que celui-ci ait eu besoin de connaître sa clé
 * publique à l'avance. Format texte à copier-coller (pas un lien cliquable : aucun schéma
 * d'URL à enregistrer sur chaque plateforme).
 */

export interface InvitePayload {
  v: 1;
  /** Pubkey de l'admin qui a créé l'invitation (destinataire du message « je veux rejoindre »). */
  c: string;
  gid: string;
  n: string;
  s: string;
}

const PREFIX = 'GLM1-';

function toBase64Url(s: string): string {
  const b64 = btoa(unescape(encodeURIComponent(s)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  return decodeURIComponent(escape(atob(b64 + pad)));
}

export function randomInviteSecret(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function encodeInvite(payload: Omit<InvitePayload, 'v'>): string {
  return PREFIX + toBase64Url(JSON.stringify({ v: 1, ...payload }));
}

export function decodeInvite(code: string): InvitePayload | null {
  const text = code.trim();
  if (!text.startsWith(PREFIX)) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(text.slice(PREFIX.length))) as Partial<InvitePayload>;
    if (parsed.v === 1 && parsed.c && parsed.gid && typeof parsed.n === 'string' && parsed.s) return parsed as InvitePayload;
  } catch {
    /* code invalide */
  }
  return null;
}
