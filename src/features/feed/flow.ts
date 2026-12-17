import { useLayoutEffect, useRef, useState, type RefObject, type Touch, type TouchEvent } from 'react';
import { hasActiveSelection } from '@/lib/clipboard';

function atReadingLine(root: HTMLElement) {
  const box = root.getBoundingClientRect();
  const x = box.left + box.width / 2;
  for (const fraction of [0.42, 0.6, 0.25, 0.78]) {
    const item = document.elementFromPoint(x, box.top + box.height * fraction)?.closest<HTMLElement>('.flow-item');
    if (item && root.contains(item)) return item;
  }
  return null;
}

// Sample only pixels already displayed by the browser. Remote images without CORS keep the amber accent.
export function illuminate(img: HTMLImageElement) {
  const item = img.closest<HTMLElement>('.flow-item');
  if (!item) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  try {
    ctx.drawImage(img, 0, 0, 8, 8);
    const pixels = ctx.getImageData(0, 0, 8, 8).data;
    let r = 0, g = 0, b = 0, total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [red, green, blue, alpha] = pixels.subarray(i, i + 4);
      const weight = (Math.max(red, green, blue) - Math.min(red, green, blue)) * alpha / 255;
      r += red * weight;
      g += green * weight;
      b += blue * weight;
      total += weight;
    }
    if (total > 640) item.style.setProperty('--halo', 'rgb(' + [r,g,b].map(v => Math.round(v / total)).join(' ') + ')');
  } catch { /* Canvas protégé par le navigateur. */ }
}

export function useFlow(root: RefObject<HTMLDivElement | null>, notes: unknown) {
  const [quick, setQuick] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  function switchView(item?: HTMLElement | null) {
    anchor.current = item ?? (root.current && atReadingLine(root.current));
    setQuick(v => !v);
  }

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const target = anchor.current;
    anchor.current = null;
    if (target && el.contains(target)) {
      el.style.overflowAnchor = 'none';
      const align = () => {
        el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top - 68;
      };
      align();
      target.querySelector<HTMLElement>('.flow-summary, .note-who')?.focus({ preventScroll: true });
      // content-visibility replaces estimated heights as cards enter the viewport.
      let frame = requestAnimationFrame(() => {
        align();
        frame = requestAnimationFrame(() => {
          align();
          el.style.overflowAnchor = '';
        });
      });
      return () => {
        cancelAnimationFrame(frame);
        el.style.overflowAnchor = '';
      };
    }
  }, [root, quick]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || quick) return;
    let frame = 0, timer = 0, y = el.scrollTop, time = performance.now();
    let current: HTMLElement | null = null;
    const focus = () => {
      frame = 0;
      const next = atReadingLine(el);
      if (next === current) return;
      current?.classList.remove('is-reading');
      next?.classList.add('is-reading');
      current = next;
    };
    const update = () => {
      if (!frame) frame = requestAnimationFrame(focus);
    };
    const scroll = () => {
      const now = performance.now();
      const speed = Math.abs(el.scrollTop - y) / Math.max(8, now - time);
      time = now;
      y = el.scrollTop;
      if (speed > 1.4) el.classList.add('is-skimming');
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        el.classList.remove('is-skimming');
        update();
      }, 145);
      if (!el.classList.contains('is-skimming')) update();
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener('scroll', scroll, { passive: true });
    el.addEventListener('load', update, true);
    update();
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', scroll);
      el.removeEventListener('load', update, true);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      el.classList.remove('is-skimming');
      current?.classList.remove('is-reading');
    };
  }, [root, quick, notes]);
  return { quick, switchView };
}

export function useSideSwipe(direction: 'left' | 'right', action: () => void) {
  const start = useRef<Touch | null>(null);
  return {
    onTouchStart(e: TouchEvent) {
      const t = e.touches[0];
      start.current = e.touches.length === 1 && t.clientX > 28 && t.clientX < innerWidth - 28 &&
        !(e.target as Element).closest('button,a,input,textarea,video,audio,[role=dialog] .note-media') ? t : null;
    },
    onTouchCancel() { start.current = null; },
    onTouchEnd(e: TouchEvent) {
      const from = start.current;
      start.current = null;
      if (!from || e.touches.length || hasActiveSelection()) return;
      const to = e.changedTouches[0];
      const dx = (to.clientX - from.clientX) * (direction === 'right' ? 1 : -1);
      if (dx > 72 && dx > Math.abs(to.clientY - from.clientY) * 2.5) action();
    },
  };
}
