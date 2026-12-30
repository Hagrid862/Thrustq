import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

/**
 * The card every page outside the app shell puts its screen in: 424 wide, 24 corners, the shell's shadow, no border.
 * It comes in by fading up.
 */
export function AuthCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        'w-full max-w-106 rounded-xl bg-surface-panel p-6 shadow-soft-4 sm:p-8 forced-colors:border',
        'transition-[opacity,translate] duration-(--lurt-duration-slow) ease-(--lurt-ease-enter) starting:translate-y-2 starting:opacity-0',
        className,
      )}
    >
      {children}
    </div>
  );
}
