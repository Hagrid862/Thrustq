import type { ReactNode } from 'react';
import type { ProjectViewState } from '../lib/project/view-state';
import { EmptyState } from './empty-state';
import { SkeletonList } from './skeleton-list';

type Props = {
  state: ProjectViewState['kind'];
  /** The list, for the `list` state. */
  list: ReactNode;
  /** What the `empty` state shows: each page has its own sentence. */
  empty: ReactNode;
  /** Empties the filters; the no-results state's one action. */
  onClearFilters: () => void;
  /** What "no results" says where the list isn't of issues. */
  noResults?: string;
  /** The filter bar (#198): above the list, and above the no-results line, so a chip can still be removed there. */
  filterBar?: ReactNode;
};

/**
 * The content card of any issue list page (a project, a team, My issues): the list, or the state that stands in for
 * it. The page's own `empty` is the only part that differs. `not-found` is the whole page and never reaches here.
 */
export function ListStateBody({ state, list, empty, onClearFilters, noResults, filterBar }: Props) {
  switch (state) {
    case 'list':
      return (
        <>
          {filterBar}
          {list}
        </>
      );
    case 'empty':
      return empty;
    case 'no-results':
      return (
        <div className="flex min-h-full flex-col">
          {filterBar}
          <EmptyState kind="no-results" onClearFilters={onClearFilters} sentence={noResults} />
        </div>
      );
    case 'offline':
      return <EmptyState kind="offline" />;
    case 'error':
      return <EmptyState kind="load-error" onReload={() => window.location.reload()} />;
    default:
      return <SkeletonList />;
  }
}
