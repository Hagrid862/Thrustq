import Link from 'next/link';
import { dashboardHref } from '../lib/insights/model';
import { routes } from '../lib/routes';
import { linkTrack, tabLink } from './tabs';

/** "Chart | Dashboard" after the title "Insights" (#711): two pages, so links, the current one marked. */
export function InsightsTabs({ workspace, current }: { workspace: string; current: 'insights' | 'dashboard' }) {
  const tabs = [
    // Not "Insights" again: the title beside it says that.
    { id: 'insights', label: 'Chart', href: routes.insights(workspace) },
    { id: 'dashboard', label: 'Dashboard', href: dashboardHref(workspace) },
  ] as const;
  return (
    <nav aria-label="Insights pages" className={linkTrack}>
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={tabLink(tab.id === current)}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
