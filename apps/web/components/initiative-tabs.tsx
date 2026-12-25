import Link from 'next/link';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';

/** "Initiatives | Timeline" in the header (#709): two pages, so links, the current one marked. */
export function InitiativeTabs({ workspace, current }: { workspace: string; current: 'initiatives' | 'timeline' }) {
  const tabs = [
    { id: 'initiatives', label: 'List', href: routes.initiatives(workspace) },
    { id: 'timeline', label: 'Timeline', href: routes.timeline(workspace) },
  ] as const;
  return (
    <nav aria-label="Initiative pages" className="flex shrink-0 items-center gap-2 max-md:ml-8">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={cx(
            'touch-target rounded-6 px-8 py-4 text-body-medium outline-offset-2',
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
