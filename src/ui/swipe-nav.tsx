/**
 * Navigation au doigt (téléphone) :
 *  - glisser vers la droite → retour (ferme la page ouverte, sinon onglet précédent) ;
 *  - glisser vers la gauche → onglet suivant, quand aucune page n'est ouverte par-dessus.
 * Une flèche suit le doigt pour montrer ce qui va se passer ; relâcher avant le seuil annule.
 */
import { useEffect, useRef } from 'react';
import { useApp, type Tab } from '@/store/app';
import { goBack, hasBackLayer } from '@/lib/back';
import { Icon } from '@/ui/icons';

const ORDER: Tab[] = ['feed', 'messages', 'groups', 'moi', 'settings'];
const TRIGGER = 72; // px à parcourir pour valider
const EDGE = 28; // depuis le bord gauche, le retour marche partout, même sur une zone qui défile

/** Un élément qui défile lui-même horizontalement garde son geste. */
function scrollsSideways(el: Element | null): boolean {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n instanceof HTMLElement) {
      if (n.closest('input, textarea, select, [data-noswipe], .lightbox, .call-ui')) return true;
      const ox = getComputedStyle(n).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 2) return true;
    }
  }
  return false;
}

export function SwipeNav() {
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let start: { x: number; y: number; edge: boolean } | null = null;
    let mode: 'undecided' | 'h' | 'off' = 'off';
    let dx = 0;

    const paint = (d: number) => {
      const p = Math.min(1, Math.abs(d) / TRIGGER);
      for (const [el, on] of [
        [left.current, d > 0],
        [right.current, d < 0],
      ] as const) {
        if (!el) continue;
        el.style.opacity = on ? String(0.25 + p * 0.75) : '0';
        el.style.setProperty('--p', on ? String(p) : '0');
        el.dataset.ready = on && p >= 1 ? 'true' : 'false';
      }
    };

    const canGoTo = (dir: 1 | -1): boolean => {
      if (dir === 1) return hasBackLayer() || useApp.getState().tab !== 'feed';
      const i = ORDER.indexOf(useApp.getState().tab);
      return !hasBackLayer() && i >= 0 && i < ORDER.length - 1;
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || window.matchMedia('(min-width: 701px)').matches) return;
      if (window.getSelection?.()?.toString()) return;
      const t = e.touches[0]!;
      const edge = t.clientX <= EDGE;
      if (!edge && scrollsSideways(e.target as Element)) return;
      start = { x: t.clientX, y: t.clientY, edge };
      mode = 'undecided';
      dx = 0;
    };

    const onMove = (e: TouchEvent) => {
      if (!start || mode === 'off') return;
      const t = e.touches[0]!;
      const x = t.clientX - start.x;
      const y = t.clientY - start.y;
      if (mode === 'undecided') {
        if (Math.abs(x) < 10 && Math.abs(y) < 10) return;
        // Il faut un geste franchement horizontal, sinon on laisse défiler.
        if (Math.abs(x) > Math.abs(y) * 1.4 && canGoTo(x > 0 ? 1 : -1)) mode = 'h';
        else {
          mode = 'off';
          return;
        }
      }
      dx = canGoTo(x > 0 ? 1 : -1) ? x : 0;
      paint(dx);
    };

    const onEnd = () => {
      if (mode === 'h' && Math.abs(dx) >= TRIGGER) {
        if (dx > 0) {
          goBack();
        } else {
          const i = ORDER.indexOf(useApp.getState().tab);
          if (i >= 0 && i < ORDER.length - 1) useApp.getState().setTab(ORDER[i + 1]!);
        }
        navigator.vibrate?.(8);
      }
      start = null;
      mode = 'off';
      dx = 0;
      paint(0);
    };

    document.addEventListener('touchstart', onStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onMove, { passive: true, capture: true });
    document.addEventListener('touchend', onEnd, { capture: true });
    document.addEventListener('touchcancel', onEnd, { capture: true });
    return () => {
      document.removeEventListener('touchstart', onStart, { capture: true });
      document.removeEventListener('touchmove', onMove, { capture: true });
      document.removeEventListener('touchend', onEnd, { capture: true });
      document.removeEventListener('touchcancel', onEnd, { capture: true });
    };
  }, []);

  return (
    <>
      <div ref={left} className="swipe-hint left" aria-hidden>
        <Icon name="back" className="h-5 w-5" />
      </div>
      <div ref={right} className="swipe-hint right" aria-hidden>
        <Icon name="back" className="h-5 w-5 rotate-180" />
      </div>
    </>
  );
}
