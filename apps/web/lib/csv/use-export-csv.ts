'use client';

import type { DisplayOptions } from '@thrustq/shared';
import { useCallback } from 'react';
import { type IssueFilters, isFiltering } from '../filters/model';
import { safeReportError } from '../report-error';
import { type IssueScope, Query, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { toast } from '../toast';

export type CsvView = {
  /** Names the file: the project's prefix or the view's name. */
  name: string;
  scope: IssueScope;
  options: DisplayOptions;
  filters: IssueFilters;
};

/** "Export as CSV" (#712): the issues the page lists now, as a file the browser saves. Works offline. */
export function useExportCsv(): (view: CsvView) => Promise<void> {
  const store = useStore();
  const userId = useSyncIdentity()?.userId ?? '';
  return useCallback(
    async ({ name, scope, options, filters }: CsvView) => {
      try {
        const { csvFilename, downloadCsv, issuesCsv, viewIssueIds } = await import('./export-issues');
        const query = new Query(store);
        // Comments come after the rest of a first load: a file without them would look whole.
        if (query.partial()) {
          toast('Still loading. Try again in a moment.');
          return;
        }
        const ids = viewIssueIds(query, {
          scope,
          options,
          layout: 'list',
          filters,
          userId,
          filtered: isFiltering(filters),
        });
        if (ids.length === 0) {
          toast('No issues to export');
          return;
        }
        downloadCsv(csvFilename(name), issuesCsv(query, ids, userId));
        toast(ids.length === 1 ? 'Exported 1 issue' : `Exported ${ids.length} issues`);
      } catch (error) {
        safeReportError(error);
        toast('Couldn’t export. Check your connection and try again.');
      }
    },
    [store, userId],
  );
}
