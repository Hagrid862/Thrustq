import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Appear } from './appear';

/**
 * The properties of a page about one thing (a project, an initiative), in a filled tile like the issue page's: its own heading and
 * each `Field` as a row, the name on the left, the control beside it and what the field says under the control. On the
 * tile the controls are filled with the card's color.
 */
export function PropertiesTile({
  headingId,
  note,
  className,
  children,
}: {
  headingId: string;
  /** Why nothing can be changed now. */
  note?: string;
  className?: string;
  /** The `Field`s. */
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={headingId}
      className={cx('flex flex-col rounded-lg bg-surface-group-header p-2 forced-colors:border', className)}
    >
      <h2
        id={headingId}
        className="flex h-8 shrink-0 items-center px-2 text-body-medium font-semibold text-text-primary"
      >
        Properties
      </h2>
      <Appear>
        {Boolean(note) && (
          <div className="motion-fold">
            <p className="px-2 pb-2 text-small text-text-tertiary">{note}</p>
          </div>
        )}
      </Appear>
      <div className={rows}>{children}</div>
    </section>
  );
}

const rows = cx(
  'flex flex-col gap-1',
  '[&>div]:grid [&>div]:grid-cols-[5.5rem_minmax(0,1fr)] [&>div]:items-center [&>div]:gap-x-2 [&>div]:gap-y-0.5',
  // The label has no line of its own here, so no space under it either; the message is what `Field` folds in.
  '[&>div>label]:mb-0 [&>div>label]:self-center [&>div>label]:pl-2',
  '[&>div>.motion-fold]:col-start-2 [&>div>.motion-fold]:pl-4 [&>div>.motion-fold>div>div]:pt-0',
  '[&_[data-field-control]]:bg-surface-panel [&_input]:bg-surface-panel [&_select]:bg-surface-panel',
);
