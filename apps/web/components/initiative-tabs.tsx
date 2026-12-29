import Link from 'next/link';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';

/**
 * "List | Timeline" in the header (#709): two pages, so links, the current one marked. Pills, like the List | Board
 * switch of an issue list; Lurt's tabs and segments are not links.
 */
export function InitiativeTabs({ workspace, current }: { workspace: string; current: 'initiatives' | 'timeline' }) {
  const tabs = [
    { id: 'initiatives', label: 'List', href: routes.initiatives(workspace) },
    { id: 'timeline', label: 'Timeline', href: routes.timeline(workspace) },
  ] as const;
  return (
    <nav aria-label="Initiative pages" className="flex shrink-0 items-center gap-0.5">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={cx(
            'touch-target flex h-8 items-center rounded-control px-3 text-body-medium outline-offset-2 motion-state',
            tab.id === current
              ? 'bg-surface-selected text-text-primary'
              : 'text-text-tertiary hover:bg-surface-hover hover:text-text-secondary',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
