/**
 * Saisie du code : champ standard (password + clavier numérique).
 * Pas de pavé custom — WebKitGTK / AppImage / ibus mangent trop souvent les clics.
 */
import { useCallback, useEffect, useRef } from 'react';

export function PinPad({
  value,
  onChange,
  onSubmit,
  busy = false,
  shake = false,
  digitsLabel,
  maxLen = 12,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit?: () => void;
  busy?: boolean;
  shake?: boolean;
  digitsLabel: string;
  /** Conservé pour compat des appels existants (plus affiché). */
  eraseLabel?: string;
  maxLen?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const focusIn = useCallback(() => {
    const el = inputRef.current;
    if (!el || busy) return;
    el.focus({ preventScroll: true });
  }, [busy]);

  useEffect(() => {
    focusIn();
    const t = window.setTimeout(focusIn, 200);
    window.addEventListener('focus', focusIn);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('focus', focusIn);
    };
  }, [focusIn]);

  return (
    <div className={`pin-field-wrap ${shake ? 'shake' : ''}`} onPointerDown={focusIn}>
      <input
        ref={inputRef}
        autoFocus
        className="field pin-field"
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="current-password"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-label={digitsLabel}
        value={value}
        disabled={busy}
        placeholder="Code"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, maxLen))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!busy && value.length >= 4) onSubmit?.();
          }
        }}
      />
    </div>
  );
}
