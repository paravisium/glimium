/** Menu « ⋯ » : range les actions rares (signaler, supprimer, masquer) hors de la vue. */
import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '@/ui/icons';
import { useBackLayer } from '@/lib/back';

export interface MenuItem {
  label: string;
  icon: IconName;
  danger?: boolean;
  onSelect: () => void;
}

export function MoreMenu({ items, label = 'Plus d’actions' }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useBackLayer(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  if (!items.length) return null;
  return (
    <div ref={box} className="more">
      <button
        type="button"
        className="more-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Icon name="more" className="h-5 w-5" />
      </button>
      {open ? (
        <div role="menu" className="more-pop">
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
        </div>
      ) : null}
    </div>
  );
}
