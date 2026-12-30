import { cx } from '../lib/cx';

/** Figma `skeleton/row` `Title`: a 320, 220 or 140 px title bar. */
export type SkeletonTitle = 'long' | 'medium' | 'short';

const titleWidths: Record<SkeletonTitle, string> = { long: 'w-80', medium: 'w-55', short: 'w-35' };

// The highlight waits just left of the bar and sweeps across it. With reduced motion the animation is
// off (globals.css), so it stays out of sight and the bar is static.
const bar =
  'relative overflow-hidden bg-surface-skeleton after:absolute after:inset-0 after:-translate-x-full after:animate-shimmer after:bg-linear-to-r after:from-transparent after:via-(--skeleton-highlight) after:to-transparent';

type Props = { title?: SkeletonTitle; className?: string };

/** One placeholder issue row, all decoration: put it in a `SkeletonList`. */
export function SkeletonRow({ title = 'medium', className }: Props) {
  return (
    <div aria-hidden className={cx('flex h-row items-center gap-3 px-3', className)}>
      <span className={cx(bar, 'size-3.5 shrink-0 rounded-full')} />
      <span className="flex w-col-id shrink-0">
        <span className={cx(bar, 'h-2 w-10 rounded-xs')} />
      </span>
      <span className="flex min-w-0 flex-1">
        <span className={cx(bar, 'h-2 max-w-full rounded-xs', titleWidths[title])} />
      </span>
      <span className="flex w-col-date shrink-0 justify-end">
        <span className={cx(bar, 'h-2 w-10 rounded-xs')} />
      </span>
    </div>
  );
}
