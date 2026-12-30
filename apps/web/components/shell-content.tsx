import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { contentId } from './app-shell';
import { shellCard } from './shell-header';
import { WaitingNotice } from './waiting-notice';

const widths = {
  /** 1152 px, the whole card in a 1440 px window: a page about one thing with its properties (`properties-layout.ts`), and the simple lists. */
  page: 'px-[max(--spacing(2),calc(50%-36rem))]',
  /** 760 px: settings and other text or forms in one column (`SettingsColumn`). */
  text: 'px-[max(--spacing(2),calc(50%-23.75rem))]',
};

export type ContentWidth = keyof typeof widths;

type Props = {
  children: ReactNode;
  /**
   * How wide the content gets, in the middle of the card (lurt.md, "Content widths"). It is the card's side padding, so
   * the card still scrolls everywhere. Left out, the content takes the whole card: issue lists, boards, the timeline,
   * wide tables and charts.
   */
  width?: ContentWidth;
  className?: string;
};

/**
 * The content card (layout.md): fills the rest of the main column, at least 8 px padding, and scrolls on its own. It
 * is the page's `main` landmark and the target of the skip link, so it takes focus without joining the tab order.
 * It is `relative`: an `sr-only` text is absolute, and would leave an unpositioned box and stretch the document.
 * Ahead of the page's loading state it says why a new device still waits (`WaitingNotice`).
 */
export function ShellContent({ children, width, className }: Props) {
  return (
    <main
      id={contentId}
      tabIndex={-1}
      className={cx(shellCard, 'relative min-h-0 flex-1 overflow-auto py-2', width ? widths[width] : 'px-2', className)}
    >
      <WaitingNotice />
      {children}
    </main>
  );
}
