/** Menu « ⋯ » : range les actions rares (signaler, supprimer, masquer) hors de la vue. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '@/ui/icons';
import { useBackLayer } from '@/lib/back';

export interface MenuItem {
  label: string;
  icon: IconName;
  danger?: boolean;
  onSelect: () => void;
}

export function MoreMenu({
  items,
  label = 'Plus d’actions',
  triggerClassName,
  pressed,
  children,
}: {
  items: MenuItem[];
  label?: string;
  triggerClassName?: string;
  pressed?: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useBackLayer(open, () => setOpen(false));

  useLayoutEffect(() => {
    if (!open || !box.current) {
      setPos(null);
      return;
    }
    const place = () => {
      if (!box.current) return;
      const r = box.current.getBoundingClientRect();
      const estHeight = Math.min(320, items.length * 44 + 20);
      const up = r.bottom + estHeight > window.innerHeight - 16 && r.top > estHeight;
      setPos({
        top: up ? r.top - 6 : r.bottom + 6,
        right: Math.max(8, window.innerWidth - r.right),
        up,
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !pop.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  if (!items.length) return null;
  return (
    <div ref={box} className="more">
      <button
        type="button"
        className={children ? (triggerClassName ?? '') : 'more-btn'}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={pressed}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        {children ?? <Icon name="more" className="h-5 w-5" />}
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={pop}
              role="menu"
              className="more-pop"
              style={{
                position: 'fixed',
                top: pos.top,
                right: pos.right,
                left: 'auto',
                bottom: 'auto',
                transform: pos.up ? 'translateY(-100%)' : undefined,
                zIndex: 9999,
              }}
            >
              {items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  role="menuitem"
                  className={it.danger ? 'danger' : ''}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    it.onSelect();
                  }}
                >
                  <Icon name={it.icon} className="h-[18px] w-[18px]" />
                  {it.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
