import Link from 'next/link';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import { linkTrack, tabLink } from './tabs';

/** "Initiatives | Timeline" in the header (#709): two pages, so links, the current one marked. */
export function InitiativeTabs({ workspace, current }: { workspace: string; current: 'initiatives' | 'timeline' }) {
  const tabs = [
    { id: 'initiatives', label: 'List', href: routes.initiatives(workspace) },
    { id: 'timeline', label: 'Timeline', href: routes.timeline(workspace) },
  ] as const;
  return (
    <nav aria-label="Initiative pages" className={cx(linkTrack, 'max-md:ml-8')}>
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
