import { useCallback, useEffect, useRef, useState } from 'react';
import { useLockBody } from '@/ui/lock-body';
import { Icon } from '@/ui/icons';
import { useBackLayer } from '@/lib/back';
import { downloadMedia } from '@/lib/clipboard';
import { toast } from '@/ui/toast';

const MIN_SCALE = 1;
const MAX_SCALE = 4;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function Lightbox({
  src,
  video,
  name,
  noDownload = false,
  onClose,
}: {
  src: string;
  video?: boolean;
  name?: string;
  /** Message éphémère : masque le téléchargement et bloque clic droit / glisser-déposer. */
  noDownload?: boolean;
  onClose: () => void;
}) {
  useLockBody(true);
  // Échap, retour Android et glissement ferment l'image avant la page en dessous.
  useBackLayer(true, onClose);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const pinchRef = useRef<{ dist: number; startScale: number } | null>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  const setZoom = useCallback((next: number) => {
    const s = clamp(Math.round(next * 100) / 100, MIN_SCALE, MAX_SCALE);
    setScale(s);
    if (s <= 1) setOffset({ x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback(
    (delta: number) => {
      setZoom(scaleRef.current + delta);
    },
    [setZoom],
  );

  const resetZoom = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  // Raccourcis clavier : +, -, 0 pour zoomer/réinitialiser.
  useEffect(() => {
    if (video) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(0.5);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        stepZoom(-0.5);
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [video, stepZoom, resetZoom]);

  // Molette / pincement sur la scène.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || video) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom(scaleRef.current + factor);
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
        const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
        pinchRef.current = { dist: Math.hypot(dx, dy) || 1, startScale: scaleRef.current };
        dragRef.current = null;
        setDragging(false);
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault();
        const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
        const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
        const dist = Math.hypot(dx, dy);
        setZoom((pinchRef.current.startScale * dist) / pinchRef.current.dist);
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchRef.current = null;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [video, setZoom]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (video || scale <= 1 || pinchRef.current || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y, moved: false };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId || pinchRef.current) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true;
    setOffset({ x: d.origX + dx, y: d.origY + dy });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (dragRef.current?.id !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  };

  const handleDownload = async () => {
    if (noDownload || saving) return;
    setSaving(true);
    try {
      const ok = await downloadMedia(src, name);
      toast(ok ? 'Téléchargé' : 'Téléchargement impossible');
    } finally {
      setSaving(false);
    }
  };

  const blockSave = noDownload
    ? (e: React.SyntheticEvent) => {
        e.preventDefault();
        toast('Téléchargement bloqué (message éphémère)');
      }
    : undefined;

  return (
    <div
      className={`lightbox fixed inset-0 z-[80] flex flex-col bg-black/95 ${noDownload ? 'is-ephemeral' : ''}`}
      style={{ animation: 'fade .2s ease-out' }}
      role="dialog"
      aria-modal="true"
      aria-label="Média en grand"
      onContextMenu={blockSave}
      onDragStart={noDownload ? (e) => e.preventDefault() : undefined}
      onCopy={noDownload ? (e) => e.preventDefault() : undefined}
    >
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-group">
          {noDownload ? (
            <span className="lightbox-ephemeral" title="Téléchargement désactivé">
              ⏳ Éphémère · protégé
            </span>
          ) : null}
          {!video ? (
            <>
              <button
                type="button"
                className="lightbox-btn"
                onClick={() => stepZoom(-0.5)}
                disabled={scale <= MIN_SCALE}
                aria-label="Dézoomer"
                title="Dézoomer (-)"
              >
                <Icon name="zoom-out" className="h-5 w-5" />
              </button>
              <button
                type="button"
                className="lightbox-zoom-label"
                onClick={resetZoom}
                aria-label="Réinitialiser le zoom"
                title="Réinitialiser le zoom (0)"
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                className="lightbox-btn"
                onClick={() => stepZoom(0.5)}
                disabled={scale >= MAX_SCALE}
                aria-label="Zoomer"
                title="Zoomer (+)"
              >
                <Icon name="zoom-in" className="h-5 w-5" />
              </button>
            </>
          ) : null}
        </div>
        <div className="lightbox-group">
          {!noDownload ? (
            <button
              type="button"
              className="lightbox-btn"
              onClick={() => void handleDownload()}
              disabled={saving}
              aria-label="Télécharger"
              title="Télécharger"
            >
              <Icon name="download" className="h-5 w-5" />
            </button>
          ) : null}
          <button type="button" onClick={onClose} aria-label="Fermer" title="Fermer (Échap)" className="lightbox-btn">
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className={`lightbox-stage ${scale > 1 ? (dragging ? 'is-grabbing' : 'is-grab') : ''}`}
        onClick={(e) => {
          if (e.target === stageRef.current && scale <= 1) onClose();
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {video ? (
          <video
            src={src}
            controls
            autoPlay
            playsInline
            preload="auto"
            controlsList={noDownload ? 'nodownload noplaybackrate' : undefined}
            disablePictureInPicture={noDownload}
            onContextMenu={blockSave}
            className="max-h-full max-w-full object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <img
            src={src}
            alt={name || ''}
            draggable={!noDownload}
            onContextMenu={blockSave}
            onDragStart={noDownload ? (e) => e.preventDefault() : undefined}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (scale > 1) resetZoom();
              else setZoom(2.5);
            }}
            onClick={(e) => e.stopPropagation()}
            className="lightbox-img"
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              transition: dragging ? 'none' : 'transform 160ms ease-out',
            }}
          />
        )}
      </div>
    </div>
  );
}
