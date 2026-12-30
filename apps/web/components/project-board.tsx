'use client';

import type { DisplayOptions } from '@thrustq/shared';
import type { IssueFilters } from '../lib/filters/model';
import { useRow } from '../lib/store';
import { LazyIssueBoard } from './lazy-issue-board';

type Props = {
  /** The project whose issues the board shows. */
  projectId: string;
  /** The workspace slug of the address, for the cards' links. */
  workspace: string;
  /** The filters (#198): the cards that match. Every column stays, empty or not. */
  filters?: IssueFilters;
  /** The display options (#694). */
  options?: DisplayOptions;
  onHiddenColumns?: (keys: string[]) => void;
};

/** A project's board (F9, #111): `IssueBoard` for one project, loaded on demand. Nothing shows until the project is in the local copy. */
export function ProjectBoard({ projectId, workspace, filters, options, onHiddenColumns }: Props) {
  const project = useRow('project', projectId);
  if (!project) return null;
  return (
    <LazyIssueBoard
      scope={{ projectId }}
      workspace={workspace}
      filters={filters}
      create={{ projectId }}
      options={options}
      onHiddenColumns={onHiddenColumns}
    />
  );
}
