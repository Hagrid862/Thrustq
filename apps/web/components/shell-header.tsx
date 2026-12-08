import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

type Props = {
  /**
   * The page name, the page's only `h1` (the breadcrumb once there is one). Left out where the content card
   * holds the `h1` itself, as on Not found.
   */
  title?: ReactNode;
  /** The page's toolbar on the right: view switch, Filter, More. */
  actions?: ReactNode;
  className?: string;
};

/** The two Shell C cards share this look: `surface/panel`, 1 px `border/default`, radius 12, the light card shadow. */
export const shellCard = 'rounded-12 border border-border-default bg-surface-panel shadow-card-light';

/**
 * The header card (layout.md): 44 high (`size/header`), the page title on the left, its actions on the right.
 * A `header` outside `main`, so it is the page's banner landmark. With neither title nor actions (Not found)
 * it is drawn as a plain card, so screen readers don't meet an empty banner.
 */
export function ShellHeader({ title, actions, className }: Props) {
  const Root = title || actions ? 'header' : 'div';
  return (
    <Root className={cx(shellCard, 'flex h-header shrink-0 items-center gap-8 pr-8 pl-16', className)}>
      <div className="min-w-0 flex-1">
        {title && <h1 className="truncate text-header-title text-text-primary">{title}</h1>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-8">{actions}</div>}
    </Root>
  );
}
