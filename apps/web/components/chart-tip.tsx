import { cx } from '../lib/cx';
import { levelThree } from './overlay';

export type ChartTipRow = { name: string; value: string; color?: string };

type Props = {
  /** Where along the box it stands over, 0 to 100: it leans the same way, so it never leaves the box. */
  x: number;
  title: string;
  rows?: readonly ChartTipRow[];
  note?: string;
  /** Above the box it stands over, or inside it at its top, where there is no room above. */
  placement?: 'above' | 'top';
  className?: string;
};

/**
 * The label a mark of a chart shows under the pointer or the focus. Drawn over its nearest positioned box. Hidden from
 * a screen reader: every chart says the same in its names, its slider or its table.
 */
export function ChartTip({ x, title, rows, note, placement = 'above', className }: Props) {
  return (
    <span
      aria-hidden
      data-chart-tip
      className={cx(
        levelThree,
        'pointer-events-none absolute z-20 flex w-max max-w-240 flex-col gap-2 rounded-8 px-8 py-6 text-left text-small text-text-secondary transition-opacity duration-(--motion-menu-in) starting:opacity-0',
        placement === 'above' ? 'bottom-full mb-6' : 'top-0',
        className,
      )}
      style={{ left: `${x}%`, translate: `-${x}% 0` }}
    >
      <span className="truncate text-small-medium text-text-primary">{title}</span>
      {rows?.map((row) => (
        <span key={row.name} className="flex items-center gap-6 whitespace-nowrap">
          {row.color && <span className={cx('size-8 shrink-0 rounded-full forced-color-adjust-none', row.color)} />}
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="pl-8 text-text-primary tabular-nums">{row.value}</span>
        </span>
      ))}
      {note && <span className="whitespace-nowrap text-text-tertiary">{note}</span>}
    </span>
  );
}
