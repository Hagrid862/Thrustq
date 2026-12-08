import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { SkipLink } from './skip-link';

/** The id of the content card, the target of the skip link. */
export const contentId = 'content';

type Props = {
  /** The sidebar, bare on `surface/bg` (`Sidebar`). */
  sidebar: ReactNode;
  /** The main column: the page's `ShellHeader` and `ShellContent`. */
  children: ReactNode;
  className?: string;
};

/**
 * Shell C (layout.md, "Shell C anatomy"): the bare sidebar on the canvas and the main column with the header
 * card above the content card. Frame padding 8 on top, right and bottom, none on the left; the sidebar's own
 * 12 px padding keeps it off the window edge. The window doesn't scroll, the content card does.
 *
 * The DOM order is the focus order (accessibility.md): skip link, sidebar, header, content.
 * Collapse, resize, the 768–1023 px overlay and the phone drawer are #170.
 */
export function AppShell({ sidebar, children, className }: Props) {
  return (
    <div className={cx('flex h-dvh bg-surface-bg py-8 pr-8', className)}>
      <SkipLink href={`#${contentId}`} />
      {sidebar}
      <div className="flex min-w-0 flex-1 flex-col gap-8">{children}</div>
    </div>
  );
}
