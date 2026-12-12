import { IssueList } from './issue-list';

type Props = {
  /** The project whose issues the list shows. */
  projectId: string;
  /** The workspace slug of the address, for the rows' links. */
  workspace: string;
  /** A filter is on (#122): groups with no match are hidden. */
  filtered?: boolean;
};

/** A project's issues (F9, #190): `IssueList` for one project. */
export function ProjectIssueList({ projectId, workspace, filtered }: Props) {
  return <IssueList scope={{ projectId }} workspace={workspace} filtered={filtered} />;
}
