/**
 * Effets qui jouent avec l'écran : les personnages sortent de derrière les bulles,
 * les confettis atterrissent dessus, l'OVNI en aspire une, le bisou laisse sa trace…
 *
 * Tout est éphémère : on anime les bulles avec l'API Web Animations (aucun état
 * React n'est touché) et on ajoute des éléments temporaires dans un calque fixe.
 * Cibles : bulles de la conversation, sinon publications du fil, sinon cartes.
 */
import type { Fx } from '@/core/chat/protocol';
import { WINK_ART } from './fx-art';

type Rect = DOMRect;
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

export const INTERACTIVE: Fx[] = ['confetti', 'hearts', 'disco', 'boom', 'knock', 'kiss', 'laugh', 'smash', 'idea', 'peek', 'ufo', 'splash', 'bow'];

let layerEl: HTMLDivElement | null = null;
function layer(): HTMLDivElement {
  if (layerEl && document.body.contains(layerEl)) return layerEl;
  layerEl = document.createElement('div');
  layerEl.className = 'fxi-layer';
  layerEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layerEl);
  return layerEl;
}

/** Ajoute un élément temporaire au calque, retiré après `life` ms. */
function add<K extends keyof HTMLElementTagNameMap>(tag: K, css: Partial<CSSStyleDeclaration>, life: number, html = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' }, css);
  if (html) el.innerHTML = html;
  layer().appendChild(el);
  window.setTimeout(() => el.remove(), life);
  return el;
}

function art(fx: Fx, width: number, css: Partial<CSSStyleDeclaration>, life: number): HTMLImageElement {
  const img = add('img', { width: `${width}px`, height: 'auto', filter: 'drop-shadow(0 18px 24px #0009)', ...css }, life);
  img.src = WINK_ART[fx] ?? '';
  img.alt = '';
  return img;
}

function emoji(char: string, size: number, x: number, y: number, life: number): HTMLSpanElement {
  return add('span', { fontSize: `${size}px`, lineHeight: '1', transform: `translate(${x}px, ${y}px)` }, life, char);
}

function visible(r: Rect): boolean {
  return r.width > 8 && r.height > 8 && r.bottom > 40 && r.top < innerHeight - 40 && r.right > 0 && r.left < innerWidth;
}

/** Éléments visibles avec lesquels jouer, du haut vers le bas. */
function targets(max = 10): { el: HTMLElement; r: Rect }[] {
  for (const sel of ['.chat-scroll .bubble', 'article.note:not(.note-embed)', '.person-row', '.panel']) {
    const found = [...document.querySelectorAll<HTMLElement>(sel)]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter((t) => visible(t.r));
    if (found.length) return found.slice(-max);
  }
  return [];
}

/** La bulle « vedette » : la dernière visible (la plus récente). */
function star(list = targets()): { el: HTMLElement; r: Rect } | null {
  return list.length ? list[list.length - 1] : null;
}

function anim(el: Element, frames: Keyframe[], opts: KeyframeAnimationOptions): void {
  try {
    el.animate(frames, { fill: 'none', ...opts });
  } catch {
    /* navigateur sans Web Animations */
  }
}

const center = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

// ───────────────────────── les effets ─────────────────────────

/** Confettis : ils tombent et atterrissent sur le haut des bulles, qui encaissent le choc. */
function confetti(): void {
  const list = targets();
  const bits = ['🎉', '✨', '🟣', '🟢', '💛', '🎊', '🔶'];
  const bumped = new Set<HTMLElement>();
  for (let i = 0; i < 46; i++) {
    const x = rnd(8, innerWidth - 24);
    const surface = list.filter((t) => x >= t.r.left && x <= t.r.right && t.r.top > 30).sort((a, b) => a.r.top - b.r.top)[0];
    const landY = surface ? surface.r.top - 16 : innerHeight - 30;
    const delay = rnd(0, 700);
    const dur = rnd(700, 1300) * (landY / innerHeight + 0.4);
    const s = emoji(pick(bits), rnd(14, 24), x, -40, 3400);
    anim(s, [
      { transform: `translate(${x}px, -40px) rotate(0deg)` },
      { transform: `translate(${x + rnd(-20, 20)}px, ${landY}px) rotate(${rnd(-200, 200)}deg)`, offset: 0.85 },
      { transform: `translate(${x}px, ${landY - 10}px) rotate(${rnd(-40, 40)}deg)`, offset: 0.93 },
      { transform: `translate(${x}px, ${landY}px) rotate(${rnd(-20, 20)}deg)` },
    ], { duration: dur, delay, easing: 'ease-in', fill: 'forwards' });
    anim(s, [{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: 2800, fill: 'forwards' });
    if (surface && !bumped.has(surface.el)) {
      bumped.add(surface.el);
      anim(surface.el, [{ transform: 'none' }, { transform: 'translateY(4px) scaleY(.96)' }, { transform: 'none' }], { duration: 260, delay: delay + dur * 0.85, easing: SPRING });
    }
  }
}

/** Cœurs : ils s'échappent des bulles, qui rougissent. */
function hearts(): void {
  const list = targets(8);
  const spots = list.length ? list : [{ el: document.body, r: new DOMRect(innerWidth / 2 - 40, innerHeight / 2, 80, 40) }];
  spots.forEach((t, i) => {
    if (t.el !== document.body) {
      anim(t.el, [
        { transform: 'none', boxShadow: '0 0 0 0 #ff4f8b00' },
        { transform: 'scale(1.05)', boxShadow: '0 0 26px 4px #ff4f8b88' },
        { transform: 'none', boxShadow: '0 0 0 0 #ff4f8b00' },
      ], { duration: 1100, delay: i * 90, easing: OUT });
    }
    for (let k = 0; k < 3; k++) {
      const x = rnd(t.r.left, t.r.right - 20);
      const y = rnd(t.r.top, t.r.bottom - 10);
      const h = emoji(pick(['💗', '💕', '❤️', '🫶']), rnd(16, 28), x, y, 2400);
      anim(h, [
        { transform: `translate(${x}px, ${y}px) scale(.3)`, opacity: 0 },
        { transform: `translate(${x + rnd(-14, 14)}px, ${y - 30}px) scale(1.1)`, opacity: 1, offset: 0.2 },
        { transform: `translate(${x + rnd(-30, 30)}px, ${y - rnd(110, 180)}px) scale(.9)`, opacity: 0 },
      ], { duration: rnd(1500, 2100), delay: i * 90 + k * 180, easing: 'ease-out', fill: 'forwards' });
    }
  });
}

/** Disco : une boule descend du plafond, des faisceaux balayent, les bulles changent de couleur en rythme. */
function disco(): void {
  const cx = innerWidth / 2;
  const ball = emoji('🪩', 64, cx - 32, -90, 3000);
  anim(ball, [
    { transform: `translate(${cx - 32}px, -90px) rotate(-12deg)` },
    { transform: `translate(${cx - 32}px, 40px) rotate(10deg)`, offset: 0.2 },
    { transform: `translate(${cx - 32}px, 40px) rotate(-10deg)`, offset: 0.5 },
    { transform: `translate(${cx - 32}px, 40px) rotate(10deg)`, offset: 0.8 },
    { transform: `translate(${cx - 32}px, -90px) rotate(0deg)` },
  ], { duration: 2900, easing: 'ease-in-out', fill: 'forwards' });
  ['#ff3d8a', '#3dffc8', '#6c5cff', '#ffd23d'].forEach((c, i) => {
    const beam = add('div', {
      left: `${cx - 6}px`, top: '70px', width: '12px', height: `${innerHeight * 1.2}px`, transformOrigin: 'top center',
      background: `linear-gradient(${c}66, ${c}00)`, filter: 'blur(6px)', mixBlendMode: 'screen',
    }, 2800);
    anim(beam, [{ transform: `rotate(${-50 + i * 25}deg)`, opacity: 0 }, { opacity: 1, offset: 0.15 }, { transform: `rotate(${50 - i * 25}deg)`, opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 2800, easing: 'ease-in-out' });
  });
  targets().forEach((t, i) => {
    anim(t.el, [
      { filter: 'hue-rotate(0deg) saturate(1)', transform: 'none' },
      { filter: 'hue-rotate(120deg) saturate(1.6)', transform: 'translateY(-5px) rotate(-1.5deg)' },
      { filter: 'hue-rotate(240deg) saturate(1.6)', transform: 'translateY(0) rotate(1.5deg)' },
      { filter: 'hue-rotate(360deg) saturate(1)', transform: 'none' },
    ], { duration: 700, delay: 300 + (i % 3) * 120, iterations: 3, easing: 'ease-in-out' });
  });
}

/** Boum : une explosion au milieu souffle les bulles vers l'extérieur, puis elles reviennent. */
function boom(): void {
  const cx = innerWidth / 2, cy = innerHeight / 2;
  const flash = add('div', { left: `${cx - 120}px`, top: `${cy - 120}px`, width: '240px', height: '240px', borderRadius: '50%', background: 'radial-gradient(circle, #fff6 0%, #ffb23d88 30%, #ff3d3d00 70%)' }, 1000);
  anim(flash, [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(3)', opacity: 0 }], { duration: 800, easing: OUT, fill: 'forwards' });
  const bang = emoji('💥', 90, cx - 45, cy - 45, 900);
  anim(bang, [{ transform: `translate(${cx - 45}px, ${cy - 45}px) scale(.2)` }, { transform: `translate(${cx - 45}px, ${cy - 45}px) scale(1.4)`, offset: 0.4 }, { transform: `translate(${cx - 45}px, ${cy - 45}px) scale(1)`, opacity: 0 }], { duration: 850, fill: 'forwards' });
  for (const t of targets()) {
    const c = center(t.r);
    const dx = c.x - cx, dy = c.y - cy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const push = 60 + 6000 / len;
    const tx = (dx / len) * Math.min(push, 140), ty = (dy / len) * Math.min(push, 140);
    anim(t.el, [
      { transform: 'none' },
      { transform: `translate(${tx}px, ${ty}px) rotate(${rnd(-14, 14)}deg) scale(.94)`, offset: 0.18 },
      { transform: 'none' },
    ], { duration: 1300, easing: SPRING });
  }
}

/** Fissure en étoile dessinée sur la vitre de l'écran. */
function crack(x: number, y: number, size: number, life: number): void {
  const lines = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 9) * Math.PI * 2 + rnd(-0.2, 0.2);
    const l = size * rnd(0.5, 1);
    const mx = Math.cos(a) * l * 0.5 + rnd(-6, 6), my = Math.sin(a) * l * 0.5 + rnd(-6, 6);
    return `<path d="M0 0 L${mx} ${my} L${Math.cos(a) * l} ${Math.sin(a) * l}"/>`;
  }).join('');
  const svg = add('div', { transform: `translate(${x - size}px, ${y - size}px)`, width: `${size * 2}px`, height: `${size * 2}px` }, life,
    `<svg viewBox="${-size} ${-size} ${size * 2} ${size * 2}" width="${size * 2}" height="${size * 2}" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" style="filter:drop-shadow(0 0 2px #000a)">${lines}<circle r="${size * 0.18}" stroke-opacity=".7"/></svg>`);
  anim(svg, [{ opacity: 0, transform: `translate(${x - size}px, ${y - size}px) scale(.3)` }, { opacity: 0.9, transform: `translate(${x - size}px, ${y - size}px) scale(1)` }], { duration: 160, easing: OUT, fill: 'forwards' });
  anim(svg, [{ opacity: 0.9 }, { opacity: 0 }], { duration: 500, delay: life - 520, fill: 'forwards' });
}

/** Toc toc : quelqu'un frappe derrière la vitre ; elle se fêle et les bulles sursautent. */
function knock(): void {
  const w = Math.min(innerWidth * 0.62, 300);
  const img = art('knock', w, { transform: `translate(${-w}px, ${innerHeight * 0.16}px)` }, 2800);
  anim(img, [
    { transform: `translate(${-w}px, ${innerHeight * 0.16}px)` },
    { transform: `translate(0px, ${innerHeight * 0.16}px)`, offset: 0.12 },
    { transform: `translate(0px, ${innerHeight * 0.16}px)`, offset: 0.85 },
    { transform: `translate(${-w}px, ${innerHeight * 0.16}px)` },
  ], { duration: 2700, easing: 'ease-in-out', fill: 'forwards' });
  const list = targets();
  [420, 760, 1100].forEach((t, i) => {
    window.setTimeout(() => {
      crack(w * 0.72 + i * 14, innerHeight * 0.16 + w * 0.42 + i * 10, 34 + i * 10, 2700 - t);
      anim(document.getElementById('root') ?? document.body, [{ transform: 'none' }, { transform: 'translate(3px, 1px)' }, { transform: 'none' }], { duration: 120 });
      list.forEach((tg, j) => anim(tg.el, [{ transform: 'none' }, { transform: `translateX(${j % 2 ? 6 : -6}px)` }, { transform: 'none' }], { duration: 180, delay: j * 15 }));
    }, t);
  });
}

/** Bisou : les baisers volent et laissent leur trace de rouge à lèvres sur les bulles. */
function kiss(): void {
  const w = Math.min(innerWidth * 0.5, 240);
  const x0 = 6, y0 = innerHeight - w * 1.15;
  const img = art('kiss', w, { transform: `translate(${x0}px, ${innerHeight}px)` }, 2900);
  anim(img, [
    { transform: `translate(${x0}px, ${innerHeight}px)` },
    { transform: `translate(${x0}px, ${y0}px)`, offset: 0.15 },
    { transform: `translate(${x0}px, ${y0}px)`, offset: 0.85 },
    { transform: `translate(${x0}px, ${innerHeight}px)` },
  ], { duration: 2800, easing: OUT, fill: 'forwards' });
  const list = targets(5);
  const dest = (list.length ? list : [{ el: document.body, r: new DOMRect(innerWidth / 2, innerHeight / 3, 60, 40) }]).slice(-3);
  dest.forEach((t, i) => {
    const mx = x0 + w * 0.62, my = y0 + w * 0.42;
    const tx = rnd(t.r.left + 6, Math.max(t.r.left + 8, t.r.right - 34)), ty = rnd(t.r.top - 6, t.r.bottom - 28);
    const lips = emoji('💋', 30, mx, my, 2800 - i * 120);
    const delay = 600 + i * 260;
    anim(lips, [
      { transform: `translate(${mx}px, ${my}px) scale(.4) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${(mx + tx) / 2}px, ${Math.min(my, ty) - 60}px) scale(1.1) rotate(-20deg)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${tx}px, ${ty}px) scale(1.5) rotate(${rnd(-25, 25)}deg)`, offset: 0.9 },
      { transform: `translate(${tx}px, ${ty}px) scale(1) rotate(${rnd(-25, 25)}deg)` },
    ], { duration: 520, delay, easing: 'ease-in', fill: 'forwards' });
    anim(lips, [{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: 2200 - i * 120, fill: 'forwards' });
    if (t.el !== document.body) anim(t.el, [{ transform: 'none' }, { transform: 'scale(.95) rotate(-1deg)' }, { transform: 'none' }], { duration: 300, delay: delay + 470, easing: SPRING });
  });
}

/** Mort de rire : tout le monde rigole, les bulles se tordent, des « HA » partout. */
function laugh(): void {
  const w = Math.min(innerWidth * 0.55, 260);
  const x = innerWidth / 2 - w / 2;
  const img = art('laugh', w, { transform: `translate(${x}px, ${innerHeight}px)` }, 2600);
  anim(img, [
    { transform: `translate(${x}px, ${innerHeight}px)` },
    { transform: `translate(${x}px, ${innerHeight - w * 1.1}px) rotate(-3deg)`, offset: 0.15 },
    { transform: `translate(${x}px, ${innerHeight - w * 1.05}px) rotate(3deg)`, offset: 0.35 },
    { transform: `translate(${x}px, ${innerHeight - w * 1.1}px) rotate(-3deg)`, offset: 0.55 },
    { transform: `translate(${x}px, ${innerHeight - w * 1.05}px) rotate(3deg)`, offset: 0.8 },
    { transform: `translate(${x}px, ${innerHeight}px)` },
  ], { duration: 2500, easing: 'ease-in-out', fill: 'forwards' });
  for (let i = 0; i < 9; i++) {
    const hx = rnd(10, innerWidth - 70), hy = rnd(innerHeight * 0.15, innerHeight * 0.7);
    const ha = add('span', { fontWeight: '900', fontSize: `${rnd(18, 34)}px`, color: 'var(--color-brass)', transform: `translate(${hx}px, ${hy}px)`, textShadow: '0 2px 8px #0008' }, 2400, pick(['HA', 'HAHA', 'MDR', 'ptdr']));
    anim(ha, [{ transform: `translate(${hx}px, ${hy}px) scale(0) rotate(-20deg)` }, { transform: `translate(${hx}px, ${hy - 10}px) scale(1.2) rotate(${rnd(-15, 15)}deg)`, offset: 0.3 }, { transform: `translate(${hx}px, ${hy - 30}px) scale(1)`, opacity: 0 }], { duration: 1100, delay: i * 160, fill: 'forwards' });
  }
  targets().forEach((t, i) => {
    anim(t.el, [
      { transform: 'none' },
      { transform: 'translateY(-6px) rotate(-2.5deg)' },
      { transform: 'translateY(2px) rotate(2.5deg)' },
      { transform: 'none' },
    ], { duration: 360, delay: 250 + (i % 4) * 70, iterations: 4, easing: 'ease-in-out' });
  });
}

/** Bam : un coup de guitare sur la dernière bulle, qui se fêle et projette des éclats. */
function smash(): void {
  const t = star();
  const w = Math.min(innerWidth * 0.62, 300);
  const x = innerWidth / 2 - w / 2;
  const img = art('smash', w, { transform: `translate(${x}px, ${innerHeight}px)`, transformOrigin: '60% 80%' }, 2500);
  anim(img, [
    { transform: `translate(${x}px, ${innerHeight}px) rotate(0deg)` },
    { transform: `translate(${x}px, ${innerHeight - w * 1.05}px) rotate(-8deg)`, offset: 0.2 },
    { transform: `translate(${x}px, ${innerHeight - w * 1.05}px) rotate(10deg)`, offset: 0.3 },
    { transform: `translate(${x}px, ${innerHeight - w * 1.05}px) rotate(0deg)`, offset: 0.8 },
    { transform: `translate(${x}px, ${innerHeight}px)` },
  ], { duration: 2400, easing: 'ease-in-out', fill: 'forwards' });
  if (!t) return;
  window.setTimeout(() => {
    const c = center(t.r);
    crack(c.x, c.y, Math.min(60, t.r.width / 2), 1500);
    anim(t.el, [
      { transform: 'none' }, { transform: 'translate(-8px, 6px) rotate(-4deg)' }, { transform: 'translate(7px, -3px) rotate(3deg)' },
      { transform: 'translate(-4px, 2px) rotate(-1deg)' }, { transform: 'none' },
    ], { duration: 520, easing: 'ease-out' });
    for (let i = 0; i < 14; i++) {
      const a = rnd(0, Math.PI * 2), d = rnd(60, 160);
      const s = emoji(pick(['✦', '✧', '⚡', '◆']), rnd(10, 18), c.x, c.y, 1100);
      s.style.color = 'var(--color-brass)';
      anim(s, [{ transform: `translate(${c.x}px, ${c.y}px)`, opacity: 1 }, { transform: `translate(${c.x + Math.cos(a) * d}px, ${c.y + Math.sin(a) * d + 40}px) rotate(${rnd(-200, 200)}deg)`, opacity: 0 }], { duration: 900, easing: OUT, fill: 'forwards' });
    }
  }, 620);
}

/** Idée : la lumière s'éteint, seule la dernière bulle est éclairée par l'ampoule. */
function idea(): void {
  const t = star();
  const c = t ? center(t.r) : { x: innerWidth / 2, y: innerHeight / 2 };
  const dim = add('div', { inset: '0', width: '100vw', height: '100vh', background: `radial-gradient(circle at ${c.x}px ${c.y}px, #0000 0, #0000 ${t ? Math.max(t.r.width, t.r.height) * 0.7 : 90}px, #000a ${t ? Math.max(t.r.width, t.r.height) * 0.7 + 90 : 180}px)` }, 2500);
  anim(dim, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 2400, fill: 'forwards' });
  const w = Math.min(innerWidth * 0.36, 170);
  const top = Math.max(10, (t ? t.r.top : c.y) - w * 1.25);
  const img = art('idea', w, { transform: `translate(${c.x - w / 2}px, ${top - 40}px)` }, 2500);
  anim(img, [
    { transform: `translate(${c.x - w / 2}px, ${top - 40}px) scale(.5)`, opacity: 0 },
    { transform: `translate(${c.x - w / 2}px, ${top}px) scale(1.05)`, opacity: 1, offset: 0.18 },
    { transform: `translate(${c.x - w / 2}px, ${top}px) scale(1)`, opacity: 1, offset: 0.85 },
    { transform: `translate(${c.x - w / 2}px, ${top - 20}px) scale(.9)`, opacity: 0 },
  ], { duration: 2400, easing: OUT, fill: 'forwards' });
  if (t) anim(t.el, [
    { boxShadow: '0 0 0 0 #ffd23d00', transform: 'none' },
    { boxShadow: '0 0 40px 10px #ffd23daa', transform: 'scale(1.06)', offset: 0.25 },
    { boxShadow: '0 0 30px 6px #ffd23d88', transform: 'scale(1.04)', offset: 0.8 },
    { boxShadow: '0 0 0 0 #ffd23d00', transform: 'none' },
  ], { duration: 2400, easing: 'ease-in-out' });
}

/** Coucou : quelqu'un sort la tête de derrière la dernière bulle. */
function peek(): void {
  const t = star();
  const w = Math.min(innerWidth * 0.4, 170);
  const base = t ? t.r.top : innerHeight * 0.55;
  const x = t ? Math.min(innerWidth - w - 6, Math.max(6, t.r.left + t.r.width / 2 - w / 2)) : innerWidth / 2 - w / 2;
  // On coupe tout ce qui dépasse sous le bord de la bulle : on dirait qu'il est caché derrière.
  const box = add('div', { transform: `translate(${x}px, ${base - w * 1.4}px)`, width: `${w}px`, height: `${w * 1.4}px`, overflow: 'hidden' }, 2900);
  const img = document.createElement('img');
  img.src = WINK_ART.peek ?? '';
  img.alt = '';
  Object.assign(img.style, { width: '100%', height: 'auto', display: 'block', filter: 'drop-shadow(0 10px 18px #0008)' });
  box.appendChild(img);
  anim(img, [
    { transform: 'translateY(100%)' },
    { transform: 'translateY(18%)', offset: 0.2 },
    { transform: 'translateY(24%) rotate(-4deg)', offset: 0.4 },
    { transform: 'translateY(18%) rotate(3deg)', offset: 0.6 },
    { transform: 'translateY(18%)', offset: 0.82 },
    { transform: 'translateY(100%)' },
  ], { duration: 2800, easing: 'ease-in-out', fill: 'forwards' });
  const say = add('div', { transform: `translate(${Math.max(6, x - 40)}px, ${base - w * 1.25}px)`, padding: '8px 12px', borderRadius: '16px 16px 4px 16px', background: '#fff', color: '#1a120c', fontWeight: '800', fontSize: '18px' }, 2600, 'coucou !');
  anim(say, [{ opacity: 0, transform: `translate(${Math.max(6, x - 40)}px, ${base - w * 1.25}px) scale(.5)` }, { opacity: 1, transform: `translate(${Math.max(6, x - 40)}px, ${base - w * 1.25}px) scale(1)` }], { duration: 300, delay: 700, easing: SPRING, fill: 'forwards' });
  anim(say, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 2200, fill: 'forwards' });
  if (t) anim(t.el, [{ transform: 'none' }, { transform: 'translateY(3px)' }, { transform: 'none' }], { duration: 400, delay: 450, easing: SPRING });
}

/** OVNI : il arrive, braque son rayon sur une bulle, la soulève… et la repose. */
function ufo(): void {
  const list = targets();
  const t = list.length ? list[Math.floor(list.length / 2)] : null;
  const c = t ? center(t.r) : { x: innerWidth / 2, y: innerHeight / 2 };
  const w = Math.min(innerWidth * 0.45, 200);
  const hoverY = Math.max(8, (t ? t.r.top : c.y) - w * 0.95);
  const img = art('ufo', w, { transform: `translate(${-w}px, ${hoverY - 40}px)` }, 3000);
  anim(img, [
    { transform: `translate(${-w}px, ${hoverY - 40}px) rotate(-10deg)` },
    { transform: `translate(${c.x - w / 2}px, ${hoverY}px) rotate(4deg)`, offset: 0.2 },
    { transform: `translate(${c.x - w / 2}px, ${hoverY + 6}px) rotate(-3deg)`, offset: 0.5 },
    { transform: `translate(${c.x - w / 2}px, ${hoverY}px) rotate(3deg)`, offset: 0.78 },
    { transform: `translate(${innerWidth + w}px, ${hoverY - 60}px) rotate(12deg)` },
  ], { duration: 2900, easing: 'ease-in-out', fill: 'forwards' });
  const beamTop = hoverY + w * 0.45;
  const beamH = Math.max(40, (t ? t.r.bottom : c.y + 40) - beamTop + 10);
  const beam = add('div', {
    transform: `translate(${c.x - w * 0.4}px, ${beamTop}px)`, width: `${w * 0.8}px`, height: `${beamH}px`,
    background: 'linear-gradient(#b8ffcfcc, #b8ffcf22)', clipPath: 'polygon(38% 0, 62% 0, 100% 100%, 0 100%)', filter: 'blur(1px)',
  }, 2900);
  anim(beam, [{ opacity: 0 }, { opacity: 0, offset: 0.22 }, { opacity: 0.9, offset: 0.3 }, { opacity: 0.9, offset: 0.72 }, { opacity: 0, offset: 0.78 }, { opacity: 0 }], { duration: 2900, fill: 'forwards' });
  if (t) anim(t.el, [
    { transform: 'none' }, { transform: 'none', offset: 0.28 },
    { transform: `translateY(${-Math.min(90, beamH * 0.5)}px) scale(.9) rotate(-4deg)`, offset: 0.55 },
    { transform: `translateY(${-Math.min(80, beamH * 0.45)}px) scale(.9) rotate(4deg)`, offset: 0.7 },
    { transform: 'translateY(6px) scale(1.02)', offset: 0.8 }, { transform: 'none' },
  ], { duration: 2900, easing: 'ease-in-out' });
}

/** Splash : des gouttes arrosent les bulles, qui ruissellent un instant. */
function splash(): void {
  const w = Math.min(innerWidth * 0.55, 260);
  const x0 = 4, y0 = innerHeight - w * 1.05;
  const img = art('splash', w, { transform: `translate(${x0}px, ${innerHeight}px)` }, 2700);
  anim(img, [
    { transform: `translate(${x0}px, ${innerHeight}px)` },
    { transform: `translate(${x0}px, ${y0}px)`, offset: 0.15 },
    { transform: `translate(${x0}px, ${y0}px)`, offset: 0.85 },
    { transform: `translate(${x0}px, ${innerHeight}px)` },
  ], { duration: 2600, easing: OUT, fill: 'forwards' });
  const sx = x0 + w * 0.75, sy = y0 + w * 0.35;
  targets(6).forEach((t, i) => {
    const tx = rnd(t.r.left + 8, Math.max(t.r.left + 10, t.r.right - 20)), ty = t.r.top + 4;
    const delay = 450 + i * 120;
    const drop = emoji('💧', 22, sx, sy, 2500);
    anim(drop, [
      { transform: `translate(${sx}px, ${sy}px) scale(.6)` },
      { transform: `translate(${(sx + tx) / 2}px, ${Math.min(sy, ty) - 80}px) scale(1)`, offset: 0.5 },
      { transform: `translate(${tx}px, ${ty}px) scale(1.2)` },
    ], { duration: 480, delay, easing: 'ease-in', fill: 'forwards' });
    anim(drop, [{ transform: `translate(${tx}px, ${ty}px)`, opacity: 1 }, { transform: `translate(${tx}px, ${t.r.bottom - 6}px) scale(.7)`, opacity: 0 }], { duration: 1200, delay: delay + 500, easing: 'ease-in', fill: 'forwards' });
    anim(t.el, [
      { boxShadow: '0 0 0 0 #3d9dff00', transform: 'none' },
      { boxShadow: 'inset 0 -14px 24px -6px #3d9dff88, 0 0 18px #3d9dff55', transform: 'scale(.97)', offset: 0.2 },
      { boxShadow: '0 0 0 0 #3d9dff00', transform: 'none' },
    ], { duration: 1600, delay: delay + 440, easing: 'ease-out' });
  });
}

/** Révérence : le personnage salue, et toutes les bulles s'inclinent avec lui, en vague. */
function bow(): void {
  const w = Math.min(innerWidth * 0.45, 210);
  const x = innerWidth / 2 - w / 2;
  const img = art('bow', w, { transform: `translate(${x}px, ${innerHeight}px)` }, 2700);
  anim(img, [
    { transform: `translate(${x}px, ${innerHeight}px)` },
    { transform: `translate(${x}px, ${innerHeight - w * 1.25}px)`, offset: 0.18 },
    { transform: `translate(${x}px, ${innerHeight - w * 1.25}px)`, offset: 0.82 },
    { transform: `translate(${x}px, ${innerHeight}px)` },
  ], { duration: 2600, easing: OUT, fill: 'forwards' });
  targets().forEach((t, i) => {
    anim(t.el, [
      { transform: 'none' },
      { transform: 'perspective(400px) rotateX(28deg) translateY(4px) scale(.97)', offset: 0.45 },
      { transform: 'none' },
    ], { duration: 900, delay: 500 + i * 70, easing: 'ease-in-out' });
  });
}

const RUN: Partial<Record<Fx, () => void>> = { confetti, hearts, disco, boom, knock, kiss, laugh, smash, idea, peek, ufo, splash, bow };

/** Joue l'effet interactif. Renvoie false s'il n'y en a pas (wizz, danse : gérés ailleurs). */
export function runInteractive(fx: Fx): boolean {
  const run = RUN[fx];
  if (!run) return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    // Mouvements réduits : juste un émoji discret au centre.
    const e = emoji(({ confetti: '🎉', hearts: '💕', disco: '🪩', boom: '💥', knock: '✊', kiss: '💋', laugh: '😂', smash: '🎸', idea: '💡', peek: '🫣', ufo: '🛸', splash: '💦', bow: '🙇' } as Record<string, string>)[fx] ?? '✨', 64, innerWidth / 2 - 32, innerHeight / 2 - 32, 1400);
    anim(e, [{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], { duration: 1400 });
    return true;
  }
  try {
    run();
  } catch {
    /* un effet raté ne doit jamais casser l'appli */
  }
  return true;
}
