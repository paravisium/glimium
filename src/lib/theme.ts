/**
 * Apparence personnalisable :
 *  - mode clair / sombre / automatique (suit le téléphone ou l'ordinateur) ;
 *  - style d'interface (Lueur, Aero, Sobre, Catacombe) : surfaces, polices, arrondis ;
 *  - couleur d'accent au choix (ou libre), recalculée pour rester lisible en clair comme en sombre.
 * Toutes les couleurs passent par les variables CSS de index.css.
 */
import { Capacitor } from '@capacitor/core';

export type ThemePref = 'auto' | 'light' | 'dark';
export type Theme = 'light' | 'dark';
export type StyleId = 'lueur' | 'aero' | 'sobre' | 'catacombe';

export const STYLES: { id: StyleId; accent: string }[] = [
  { id: 'lueur', accent: '#2dd4bf' },
  { id: 'aero', accent: '#38bdf8' },
  { id: 'sobre', accent: '#4f8cff' },
  { id: 'catacombe', accent: '#f2b544' },
];

/** Teintes proposées (l'utilisateur peut aussi choisir une couleur libre). */
export const ACCENTS: { id: string; hex: string }[] = [
  { id: 'neon', hex: '#2dd4bf' },
  { id: 'aurore', hex: '#a78bfa' },
  { id: 'rose', hex: '#f472b6' },
  { id: 'corail', hex: '#fb7185' },
  { id: 'ambre', hex: '#f2b544' },
  { id: 'menthe', hex: '#34d399' },
  { id: 'lagon', hex: '#22d3ee' },
  { id: 'msn', hex: '#38bdf8' },
  { id: 'bleu', hex: '#4f8cff' },
];

const KEY = 'glimium.theme';
const KEY_STYLE = 'glimium.style';
const KEY_ACCENT = 'glimium.accent';
const media = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: light)') : undefined;
const listeners = new Set<(t: Theme) => void>();

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string | null): void {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible : vaut pour cette session */
  }
}

export function getThemePref(): ThemePref {
  const v = lsGet(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export function getStyle(): StyleId {
  const v = lsGet(KEY_STYLE);
  return STYLES.some((s) => s.id === v) ? (v as StyleId) : 'lueur';
}

/** Couleur d'accent choisie, ou null = celle du style. */
export function getAccent(): string | null {
  const v = lsGet(KEY_ACCENT);
  return v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}

export function resolveTheme(pref: ThemePref = getThemePref()): Theme {
  if (pref !== 'auto') return pref;
  return media?.matches ? 'light' : 'dark';
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

// ───── Couleurs ─────
type Hsl = [number, number, number];

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;
}
function rgbToHsl(r: number, g: number, b: number): Hsl {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h * 360, s, l];
}
function hslToHex([h, s, l]: Hsl): string {
  h = ((h % 360) + 360) % 360 / 360;
  const f = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) return rgbToHex(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return rgbToHex(f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255);
}
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** Ajuste la luminosité jusqu'à un contraste suffisant sur le fond (texte et icônes lisibles). */
function readableOn(hex: string, bg: string, min: number): string {
  const hsl = rgbToHsl(...hexToRgb(hex));
  const darker = luminance(bg) > 0.5;
  let out = hex;
  for (let i = 0; i < 40 && contrast(out, bg) < min; i++) {
    hsl[2] = Math.max(0, Math.min(1, hsl[2] + (darker ? -0.02 : 0.02)));
    out = hslToHex(hsl);
  }
  return out;
}

const SURFACE: Record<StyleId, Record<Theme, string>> = {
  lueur: { dark: '#0b1016', light: '#f4f7f9' },
  aero: { dark: '#0a1a2b', light: '#eaf6ff' },
  sobre: { dark: '#111214', light: '#ffffff' },
  catacombe: { dark: '#1a1c22', light: '#f5f1e8' },
};

/** Variables d'accent calculées pour un fond donné. */
export function accentVars(base: string, theme: Theme, style: StyleId): Record<string, string> {
  const bg = SURFACE[style][theme];
  const main = readableOn(base, bg, theme === 'light' ? 4.5 : 5.5);
  const [h, s, l] = rgbToHsl(...hexToRgb(main));
  const second = hslToHex([h + (style === 'lueur' ? 38 : 18), Math.min(1, s * 1.05), l]);
  const light = hslToHex([h, s, Math.min(0.92, l + (theme === 'light' ? 0.06 : 0.08))]);
  const dim = hslToHex([h, s, Math.max(0.05, l - 0.1)]);
  const grad2 = hslToHex([h + (style === 'lueur' ? 38 : 18), Math.min(1, s * 1.05), Math.max(0.05, l - 0.04)]);
  const on = contrast('#ffffff', main) >= contrast('#14121c', main) ? '#ffffff' : '#14121c';
  const glow = hslToHex([h, Math.min(1, s * 0.6), theme === 'light' ? 0.95 : 0.16]);
  return {
    '--color-brass': main,
    '--color-amber': main,
    '--color-brass-dim': dim,
    '--color-brass-2': grad2,
    '--color-brass-light': light,
    '--color-on-brass': on,
    '--accent-2': second,
    '--color-glow-top': glow,
  };
}

let accentStyleEl: HTMLStyleElement | null = null;

export function applyTheme(): Theme {
  const theme = resolveTheme();
  const style = getStyle();
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.style = style;
  const custom = getAccent();
  const base = custom ?? STYLES.find((s) => s.id === style)!.accent;
  // Catacombe sans couleur choisie : on garde l’or d’origine (défini dans index.css).
  const vars = style === 'catacombe' && !custom ? {} : accentVars(base, theme, style);
  // Règle dédiée (plutôt que style inline) : facile à remplacer, priorité au-dessus des thèmes.
  accentStyleEl ??= document.head.appendChild(document.createElement('style'));
  accentStyleEl.id = 'glimium-accent';
  accentStyleEl.textContent = `:root:root:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`;
  const bar = SURFACE[style][theme];
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bar);
  try {
    localStorage.setItem('glimium.boot', JSON.stringify({ style, vars }));
  } catch {
    /* sans importance */
  }
  if (Capacitor.isNativePlatform()) {
    void import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
      void StatusBar.setStyle({ style: theme === 'light' ? Style.Light : Style.Dark });
      void StatusBar.setBackgroundColor({ color: bar });
    });
  }
  for (const fn of listeners) fn(theme);
  return theme;
}

export function setThemePref(pref: ThemePref): void {
  lsSet(KEY, pref === 'auto' ? null : pref);
  applyTheme();
}

export function setStyle(style: StyleId): void {
  lsSet(KEY_STYLE, style);
  applyTheme();
}

/** null = revenir à la couleur du style. */
export function setAccent(hex: string | null): void {
  lsSet(KEY_ACCENT, hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : null);
  applyTheme();
}

export function onThemeChange(fn: (t: Theme) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** À appeler une fois au démarrage. */
export function initTheme(): void {
  applyTheme();
  media?.addEventListener?.('change', () => {
    if (getThemePref() === 'auto') applyTheme();
  });
}
