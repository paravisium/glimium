/**
 * Type sûr pour un fichier reçu. Le type annoncé vient de l'expéditeur : il peut mentir.
 * Seuls les images, vidéos et sons gardent leur type ; tout le reste (HTML, SVG, PDF, scripts…)
 * devient « application/octet-stream » : le fichier se télécharge, il ne s'ouvre jamais
 * à l'intérieur de Glimium, où une page piégée pourrait lire les données de l'appli.
 */
const SAFE = /^(image\/(png|jpe?g|gif|webp|avif|heic|heif|bmp)|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+)$/;

export function safeMime(mime: string | undefined | null): string {
  const t = String(mime ?? '').toLowerCase().split(';')[0]!.trim();
  return SAFE.test(t) ? t : 'application/octet-stream';
}
