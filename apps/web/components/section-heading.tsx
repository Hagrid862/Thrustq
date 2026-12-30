import type { ReactNode } from 'react';
import { CountPill } from './count-pill';

type Props = {
  /** The heading's id, for the section's `aria-labelledby`. */
  id: string;
  title: string;
  /** How many there are, in a pill after the title. */
  count?: number;
  /** The section's buttons, at the end of the line. */
  children?: ReactNode;
};

/**
 * The head of a section on a page about one thing (a project's overview, an initiative): the heading, how many it lists
 * and, at the end of the line, the quiet button that opens what adds one. As high with a button as without.
 */
export function SectionHeading({ id, title, count, children }: Props) {
  return (
    <div className="flex min-h-8 items-center gap-2 max-md:min-h-11">
      <h2 id={id} className="m-0 text-section text-text-primary">
        {title}
      </h2>
      {count !== undefined && count > 0 && <CountPill>{count}</CountPill>}
      {children && <span className="ml-auto flex shrink-0 items-center gap-1">{children}</span>}
    </div>
  );
}
