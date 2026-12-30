import Link from 'next/link';
import { cx } from '../lib/cx';

type Props<Id extends string> = {
  /** The name of the navigation: "Project pages". */
  label: string;
  tabs: readonly { id: Id; label: string; href: string }[];
  current: Id;
};

/** The pages of the thing in a header's title (a project's "Issues | Overview"): links drawn as pills, the current one filled. */
export function PageTabs<Id extends string>({ label, tabs, current }: Props<Id>) {
  return (
    <nav aria-label={label} className="flex shrink-0 items-center gap-0.5">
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
