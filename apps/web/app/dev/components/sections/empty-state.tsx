'use client';

import { EmptyState } from '../../../../components/empty-state';
import { toast } from '../../../../lib/toast';
import { Specimen } from '../specimen';

export default function EmptyStateSection() {
  return (
    <Specimen title="Empty state">
      <EmptyState kind="project" onCreateIssue={() => toast('Create issue')} />
      <EmptyState
        kind="first-run"
        onCreateIssue={() => toast('Create issue')}
        onCreateProject={() => toast('Create project')}
      />
      <EmptyState kind="my-issues" />
      <EmptyState kind="no-results" onClearFilters={() => toast('Filters cleared')} />
      <EmptyState kind="no-team" />
    </Specimen>
  );
}
