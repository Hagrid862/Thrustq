import type { ReactNode, Ref } from 'react';
import { cx } from '../lib/cx';
import { GroupCount } from './issue-group-header';

/**
 * A row of a simple list page (inbox, teams, members, archive, trash), drawn like a row of the issue list: 40 px (44 on
 * phones), 16 px corners inside the content card's 8 px, and a fill under the pointer. The height is the caller's where
 * a row can take two lines.
 */
export const listRow = 'relative flex items-center gap-3 rounded-lg px-4 motion-state hover:bg-surface-hover';

/** A state that takes a list's place (an empty page, a line saying nothing matches) fades in. */
export const stateArrival = 'transition-opacity duration-(--lurt-duration-base) starting:opacity-0';

type Props = {
  title: ReactNode;
  count?: number;
  /** The title is a heading (`h2`) where the page has more than one list to tell apart. */
  heading?: boolean;
  id?: string;
  ref?: Ref<HTMLHeadingElement>;
  /** Controls inside the bar's right end. */
  children?: ReactNode;
  className?: string;
};

/** The bar over a list: the look of the issue list's group header, 32 px (44 on phones), filled, the count in a pill. */
export function ListHeading({ title, count, heading = false, id, ref, children, className }: Props) {
  const Title = heading ? 'h2' : 'span';
  return (
    <div
      className={cx(
        'flex min-h-8 flex-wrap items-center gap-2 rounded-lg bg-surface-group-header pr-0.5 pl-4 max-md:min-h-11',
        className,
      )}
    >
      <Title
        ref={ref}
        id={id}
        tabIndex={heading ? -1 : undefined}
        className="m-0 rounded-xs text-body-medium font-semibold text-text-primary"
      >
        {title}
      </Title>
      {count !== undefined && <GroupCount count={count} />}
      {children}
    </div>
  );
}
