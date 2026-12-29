import Link from 'next/link';
import { cx } from '../lib/cx';
import { dashboardHref } from '../lib/insights/model';
import { routes } from '../lib/routes';

/** "Chart | Dashboard" in the header: two pages, so links, the current one marked. Pills, as a project's pages are. */
export function InsightTabs({ workspace, current }: { workspace: string; current: 'chart' | 'dashboard' }) {
  const tabs = [
    { id: 'chart', label: 'Chart', href: routes.insights(workspace) },
    { id: 'dashboard', label: 'Dashboard', href: dashboardHref(workspace) },
  ] as const;
  return (
    <nav aria-label="Insights pages" className="flex shrink-0 items-center gap-0.5">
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
