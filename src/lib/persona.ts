const ADJ = [
  'Sombre', 'Vif', 'Calme', 'Rusé', 'Franc', 'Rare', 'Libre', 'Net',
  'Doux', 'Rude', 'Clair', 'Fauve', 'Juste', 'Brun', 'Leste', 'Grave',
];
const NOUN = [
  'Phare', 'Loup', 'Chêne', 'Vent', 'Roc', 'Nid', 'Sel', 'Feu',
  'Port', 'Lune', 'Rive', 'Brume', 'Seuil', 'Cran', 'Nœud', 'Cap',
];

function nibble(hex: string, i: number): number {
  return parseInt(hex.slice(i, i + 2) || '00', 16) || 0;
}

export function handleFromPubkey(pubkey: string): string {
  const a = nibble(pubkey, 0) % ADJ.length;
  const b = nibble(pubkey, 2) % NOUN.length;
  const c = nibble(pubkey, 4) % 90;
  return `${ADJ[a]} ${NOUN[b]} ${c + 10}`;
}

export function isPlaceholderName(name: string): boolean {
  const n = name.trim();
  if (!n) return true;
  if (n.startsWith('npub')) return true;
  if (/^confrère\s+[0-9a-f]{2,8}$/i.test(n)) return true;
  if (/^confrere-/i.test(n)) return true;
  return false;
}

const identiconCache = new Map<string, string>();

export function identiconDataUrl(pubkey: string, size = 96): string {
  const key = `${pubkey}:${size}`;
  const hit = identiconCache.get(key);
  if (hit) return hit;
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const cells = 5;
  const cell = size / cells;
  const hue = (155 + (nibble(pubkey, 8) % 65)) % 360;
  ctx.fillStyle = `hsl(${hue} 14% 20%)`;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = `hsl(${hue} 42% 70%)`;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < Math.ceil(cells / 2); x++) {
      const bit = nibble(pubkey, (y * 3 + x) * 2) > 90;
      if (!bit) continue;
      ctx.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5);
      const mx = cells - 1 - x;
      if (mx !== x) ctx.fillRect(mx * cell, y * cell, cell + 0.5, cell + 0.5);
    }
  }
  const url = canvas.toDataURL('image/png');
  identiconCache.set(key, url);
  return url;
}

export async function encodeAvatar(file: Blob, edge = 160): Promise<string> {
  const img = await blobImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = edge;
  canvas.height = edge;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const side = Math.min(img.width, img.height);
  const sx = (img.width - side) / 2;
  const sy = (img.height - side) / 2;
  ctx.drawImage(img, sx, sy, side, side, 0, 0, edge, edge);
  let url = canvas.toDataURL('image/webp', 0.72);
  if (url.length > 12_000) url = canvas.toDataURL('image/jpeg', 0.62);
  return url;
}

function blobImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image'));
    };
    img.src = url;
  });
}

export function avatarSrc(picture: string | undefined, pubkey: string): string {
  if (picture && (picture.startsWith('http') || picture.startsWith('data:'))) return picture;
  return identiconDataUrl(pubkey);
}
