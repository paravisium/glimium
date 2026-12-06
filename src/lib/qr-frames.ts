export function splitFrames(payload: string, size = 80): string[] {
  const frames: string[] = [];
  for (let i = 0; i < payload.length; i += size) frames.push(payload.slice(i, i + size));
  return frames.length ? frames : [payload];
}

/** Ordre redondant (fonte simple) : une passe, puis impairs, puis pairs. */
export function fountainOrder(total: number): number[] {
  const base = Array.from({ length: total }, (_, i) => i + 1);
  const odd = base.filter((n) => n % 2 === 1);
  const even = base.filter((n) => n % 2 === 0);
  return [...base, ...odd, ...even];
}

export function encodeQrFrame(index: number, total: number, chunk: string): string {
  return `CATACOMB/${index}/${total}/${chunk}`;
}

// XOR sur les octets UTF-8 (identique à l’ancien format pour du texte ASCII,
// mais ne plante plus sur un nom avec accent, apostrophe typographique ou emoji).
const enc = new TextEncoder();
const dec = new TextDecoder();

function xorStrings(a: string, b: string): string {
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length);
  let out = '';
  for (let i = 0; i < n; i++) out += String.fromCharCode((x[i] ?? 0) ^ (y[i] ?? 0));
  return btoa(out);
}

function unxor(encoded: string, known: string): string {
  const raw = atob(encoded);
  const k = enc.encode(known);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) ^ (k[i] ?? 0);
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return dec.decode(bytes.subarray(0, end));
}

/** Paire XOR (fonte) : si un fragment manque, l’autre + ce cadre le reconstitue. */
export function encodeXorFrame(i: number, j: number, total: number, a: string, b: string): string {
  return `CATACOMB/X/${total}/${i},${j}/${xorStrings(a, b)}`;
}

/** Lit aussi les anciens QR (préfixe AGARTA). */
const XOR_RE = /^(?:CATACOMB|AGARTA)\/X\/(\d+)\/(\d+),(\d+)\//;

const FRAME_RE = /^(?:CATACOMB|AGARTA)\/(\d+)\/(\d+)\//;

export function parseQrFrame(raw: string): { index: number; total: number; chunk: string } | null {
  const m = FRAME_RE.exec(raw);
  if (!m) return null;
  const index = Number(m[1]);
  const total = Number(m[2]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < 1 || index > total) return null;
  return { index, total, chunk: raw.slice(m[0].length) };
}

export class QrAssembler {
  private parts = new Map<number, string>();
  private total = 0;

  reset(): void {
    this.parts.clear();
    this.total = 0;
  }

  get progress(): { have: number; total: number } {
    return { have: this.parts.size, total: this.total };
  }

  push(raw: string): string | null {
    const text = raw.trim();
    const xor = XOR_RE.exec(text);
    if (xor) {
      const total = Number(xor[1]);
      const i = Number(xor[2]);
      const j = Number(xor[3]);
      const payload = text.slice(xor[0].length);
      this.total = total;
      const a = this.parts.get(i);
      const b = this.parts.get(j);
      try {
        if (a && !b) this.parts.set(j, unxor(payload, a));
        else if (b && !a) this.parts.set(i, unxor(payload, b));
      } catch {
        /* cadre XOR illisible */
      }
      if (this.parts.size < this.total) return null;
      const joined = Array.from({ length: this.total }, (_, k) => this.parts.get(k + 1) ?? '').join('');
      this.reset();
      return joined;
    }
    const frame = parseQrFrame(text);
    if (!frame) {
      if (text.startsWith('{') || text.startsWith('http')) return text;
      return null;
    }
    if (this.total && frame.total !== this.total) this.reset();
    this.total = frame.total;
    this.parts.set(frame.index, frame.chunk);
    if (this.parts.size < this.total) return null;
    const joined = Array.from({ length: this.total }, (_, i) => this.parts.get(i + 1) ?? '').join('');
    this.reset();
    return joined;
  }
}
