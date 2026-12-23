import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { contentId } from './app-shell';
import { shellCard } from './shell-header';
import { WaitingNotice } from './waiting-notice';

type Props = { children: ReactNode; className?: string };

/**
 * The content card (layout.md): fills the rest of the main column, 4 px padding, and scrolls on its own. It
 * is the page's `main` landmark and the target of the skip link, so it takes focus without joining the tab order.
 * It is `relative`: an `sr-only` text is absolute, and would leave an unpositioned box and stretch the document.
 * Ahead of the page's loading state it says why a new device still waits (`WaitingNotice`).
 */
export function ShellContent({ children, className }: Props) {
  return (
    <main
      id={contentId}
      tabIndex={-1}
      className={cx(shellCard, 'relative min-h-0 flex-1 overflow-auto p-4', className)}
    >
      <WaitingNotice />
      {children}
    </main>
  );
}
