import { Skeleton } from '@lurtia/lurt';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Delayed } from './delayed';

/** A filled tile, as on the settings pages: 16 px corners inside the content card's 8 px, no border, 8 px around. */
export function InsightTile({
  title,
  actions,
  children,
  className,
  ...props
}: Omit<ComponentPropsWithRef<'section'>, 'title'> & { title: ReactNode; actions?: ReactNode }) {
  return (
    <section
      className={cx(
        'flex min-w-0 flex-col gap-2 rounded-lg bg-surface-group-header p-2 forced-colors:border',
        className,
      )}
      {...props}
    >
      <div className="flex min-h-8 flex-wrap items-center justify-end gap-2 pl-2 max-md:min-h-11">
        <h2 className="m-0 min-w-0 flex-1 basis-40 text-body-medium font-semibold text-text-primary">{title}</h2>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Where a chart and its figures stand inside a tile: 8 px corners inside the tile's 16. */
export const insightPanel = 'min-w-0 rounded-md bg-surface-panel forced-colors:border';

/** A chart that is being read: a block of the chart's size. */
export function ChartPlaceholder({ className }: { className?: string }) {
  return (
    <div className={cx(insightPanel, 'p-3', className)}>
      <Delayed>
        <Skeleton shape="block" className="h-60 w-full" />
      </Delayed>
    </div>
  );
}
