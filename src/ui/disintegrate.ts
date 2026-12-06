/**
 * Disparition « poussière » d’un message éphémère : la bulle se charge d’énergie,
 * puis se fragmente en éclats qui s’envolent de gauche à droite, avec une traînée
 * de particules. Les éclats vivent dans un calque au-dessus de l’appli : ils
 * peuvent sortir de la conversation.
 */
import { playFxTone } from '@/lib/sfx';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Copie visuelle autonome (styles calculés en ligne) : elle garde son look hors de son parent. */
function styledClone(src: HTMLElement): HTMLElement {
  const clone = src.cloneNode(true) as HTMLElement;
  const a = [src, ...src.querySelectorAll<HTMLElement>('*')];
  const b = [clone, ...clone.querySelectorAll<HTMLElement>('*')];
  for (let i = 0; i < a.length && i < b.length; i++) {
    const cs = getComputedStyle(a[i]);
    const el = b[i];
    for (let j = 0; j < cs.length; j++) {
      const prop = cs[j];
      el.style.setProperty(prop, cs.getPropertyValue(prop));
    }
    el.style.setProperty('animation', 'none');
    el.style.setProperty('transition', 'none');
    if (a[i] instanceof HTMLCanvasElement && el instanceof HTMLCanvasElement) {
      el.getContext('2d')?.drawImage(a[i] as HTMLCanvasElement, 0, 0);
    }
  }
  clone.style.setProperty('margin', '0');
  clone.style.setProperty('position', 'absolute');
  clone.style.setProperty('left', '0');
  clone.style.setProperty('top', '0');
  clone.removeAttribute('id');
  return clone;
}

function layer(): HTMLElement {
  let l = document.querySelector<HTMLElement>('.dust-layer');
  if (!l) {
    l = document.createElement('div');
    l.className = 'dust-layer';
    document.body.appendChild(l);
  }
  return l;
}

export function disintegrate(el: HTMLElement): Promise<void> {
  const r = el.getBoundingClientRect();
  const onScreen = r.bottom > 0 && r.top < window.innerHeight && r.width > 0 && r.height > 0;
  if (!onScreen) return Promise.resolve();
  if (reduced()) {
    return el.animate([{ opacity: 1 }, { opacity: 0, filter: 'blur(4px)' }], { duration: 350, fill: 'forwards' }).finished.then(() => {});
  }

  playFxTone('vanish');
  const host = layer();
  const box = document.createElement('div');
  box.className = 'dust-box';
  box.style.left = `${r.left}px`;
  box.style.top = `${r.top}px`;
  box.style.width = `${r.width}px`;
  box.style.height = `${r.height}px`;
  host.appendChild(box);

  const base = styledClone(el);
  // Taille figée à l’identique (un max-width en % se recalculerait dans le calque).
  for (const k of ['max-width', 'max-height', 'min-width', 'min-height']) base.style.setProperty(k, 'none');
  base.style.setProperty('min-width', '0');
  base.style.setProperty('min-height', '0');
  base.style.setProperty('box-sizing', 'border-box');
  base.style.setProperty('width', `${r.width}px`);
  base.style.setProperty('height', `${r.height}px`);
  const bg = getComputedStyle(el).backgroundColor || 'rgba(242,181,68,1)';

  // 1. Charge : la bulle vibre et s’illumine.
  const CHARGE = 380;
  el.animate(
    [
      { filter: 'brightness(1)', transform: 'translateX(0)' },
      { filter: 'brightness(1.5) saturate(1.4)', transform: 'translateX(-1px)', offset: 0.3 },
      { filter: 'brightness(1.9) saturate(1.6)', transform: 'translateX(1.5px)', offset: 0.65 },
      { filter: 'brightness(2.2)', transform: 'translateX(0)' },
    ],
    { duration: CHARGE, easing: 'ease-in' },
  );

  // 2. Fragments.
  const cols = Math.max(6, Math.min(16, Math.round(r.width / 16)));
  const rows = Math.max(3, Math.min(12, Math.round(r.height / 16)));
  const cw = r.width / cols;
  const ch = r.height / rows;
  const anims: Promise<unknown>[] = [];
  let longest = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const piece = base.cloneNode(true) as HTMLElement;
      const top = j * ch;
      const left = i * cw;
      piece.style.setProperty('clip-path', `inset(${top}px ${r.width - left - cw}px ${r.height - top - ch}px ${left}px)`);
      piece.style.setProperty('will-change', 'transform, opacity, filter');
      box.appendChild(piece);
      const sweep = (i / cols) * 520 + (j / rows) * 80;
      const delay = CHARGE + sweep + Math.random() * 140;
      const dx = 30 + Math.random() * 150 + i * 4;
      const dy = -(20 + Math.random() * 120) + (j - rows / 2) * 6;
      const rot = (Math.random() - 0.5) * 140;
      const dur = 950 + Math.random() * 600;
      const ox = left + cw / 2;
      const oy = top + ch / 2;
      piece.style.setProperty('transform-origin', `${ox}px ${oy}px`);
      longest = Math.max(longest, delay + dur);
      anims.push(
        piece
          .animate(
            [
              { transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1, filter: 'blur(0) brightness(1.8)' },
              { transform: `translate(${dx * 0.35}px,${dy * 0.35}px) rotate(${rot * 0.4}deg) scale(0.9)`, opacity: 0.95, filter: 'blur(0.3px) brightness(1.3)', offset: 0.3 },
              { transform: `translate(${dx}px,${dy}px) rotate(${rot}deg) scale(0.25)`, opacity: 0, filter: 'blur(2.5px) brightness(1)' },
            ],
            { duration: dur, delay, easing: 'cubic-bezier(.25,.6,.3,1)', fill: 'both' },
          )
          .finished.catch(() => {}),
      );
    }
  }

  // 3. Poussière.
  for (let k = 0; k < 46; k++) {
    const d = document.createElement('span');
    d.className = 'dust-mote';
    const size = 1.5 + Math.random() * 2.5;
    d.style.width = `${size}px`;
    d.style.height = `${size}px`;
    d.style.left = `${Math.random() * r.width}px`;
    d.style.top = `${Math.random() * r.height}px`;
    d.style.background = Math.random() < 0.6 ? bg : 'var(--color-brass)';
    box.appendChild(d);
    const delay = CHARGE + (parseFloat(d.style.left) / r.width) * 520 + Math.random() * 200;
    const dur = 1100 + Math.random() * 900;
    longest = Math.max(longest, delay + dur);
    anims.push(
      d
        .animate(
          [
            { transform: 'translate(0,0)', opacity: 0 },
            { transform: 'translate(6px,-6px)', opacity: 1, offset: 0.1 },
            { transform: `translate(${80 + Math.random() * 200}px,${-(40 + Math.random() * 180)}px)`, opacity: 0 },
          ],
          { duration: dur, delay, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' },
        )
        .finished.catch(() => {}),
    );
  }

  // L’original disparaît quand les éclats prennent le relais, puis la place se referme.
  window.setTimeout(() => {
    el.style.visibility = 'hidden';
    const row = el.closest<HTMLElement>('.msg');
    if (row) {
      const h = row.getBoundingClientRect().height;
      row.style.overflow = 'hidden';
      row.animate([{ height: `${h}px`, marginBottom: getComputedStyle(row).marginBottom }, { height: '0px', marginBottom: '0px' }], {
        duration: 420,
        delay: 520,
        easing: 'cubic-bezier(.4,0,.2,1)',
        fill: 'forwards',
      });
    }
  }, CHARGE);

  return Promise.all(anims).then(() => {
    box.remove();
  });
}
