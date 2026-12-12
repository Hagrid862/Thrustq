import type { IssueFilters } from '../lib/filters/model';
import { IssueList } from './issue-list';

type Props = {
  /** The project whose issues the list shows. */
  projectId: string;
  /** The workspace slug of the address, for the rows' links. */
  workspace: string;
  /** The filters (#198): the matching issues show, and groups with none are hidden. */
  filters?: IssueFilters;
};

/** A project's issues (F9, #190): `IssueList` for one project. */
export function ProjectIssueList({ projectId, workspace, filters }: Props) {
  return <IssueList scope={{ projectId }} workspace={workspace} filters={filters} />;
}
