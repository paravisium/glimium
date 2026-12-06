import type { ReactNode } from 'react';
import { useLockBody } from '@/ui/lock-body';

/** Écran superposé : glisse depuis le bas sur téléphone, s’ouvre en fenêtre sur ordinateur. */
export function Screen({
  children,
  className = 'z-40',
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  useLockBody(true);
  return (
    <>
      <div className={`sheet-backdrop ${className}`} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={label} className={`app-screen ${className}`}>
        {children}
      </div>
    </>
  );
}
