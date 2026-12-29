import { cx } from '../lib/cx';

/**
 * `badge/count` (components.md): the pill after a sidebar label, 18 px high, at least 18 wide, 6 px of padding,
 * `surface/selected` with the count in `type/micro` and `accent/text`. Nothing at zero.
 *
 * `label` is what a screen reader adds after the row's name ("3 new" gives "My issues, 3 new"); the number itself is
 * hidden from them so it isn't read twice.
 */
export function CountBadge({ count, label, className }: { count: number; label: string; className?: string }) {
  if (count <= 0) return null;
  return (
    <>
      <span
        aria-hidden
        className={cx(
          'inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-surface-selected px-1.5 text-micro text-accent-text tabular-nums',
          className,
        )}
      >
        {count}
      </span>
      <span className="sr-only">
        , {count} {label}
      </span>
    </>
  );
}
