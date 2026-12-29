import Link from 'next/link';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';

/**
 * "List | Timeline" in the header (#709): two pages, so links, the current one marked. Drawn like the List | Board switch
 * of an issue list. Lurt's `TabLinks` would look the same for 13 kB more: what it adds, a mark that slides to the open
 * link, never shows here, because each page draws its own header.
 */
export function InitiativeTabs({ workspace, current }: { workspace: string; current: 'initiatives' | 'timeline' }) {
  const tabs = [
    { id: 'initiatives', label: 'List', href: routes.initiatives(workspace) },
    { id: 'timeline', label: 'Timeline', href: routes.timeline(workspace) },
  ] as const;
  return (
    <nav
      aria-label="Initiative pages"
      className="flex shrink-0 items-center gap-0.5 rounded-control bg-row p-1 max-md:my-1.5 forced-colors:border"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={cx(
            'touch-target flex h-6 items-center rounded-control px-3 text-body-medium outline-offset-2 motion-state',
            tab.id === current
              ? 'bg-accent text-on-accent forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]'
              : 'text-text-secondary hover:bg-row-hover hover:text-text-primary',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
