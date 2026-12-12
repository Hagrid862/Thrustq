type Props = {
  /** The project whose issues the list shows. */
  projectId: string;
};

/**
 * The seam for #190: the project's issue rows, grouped by status (active work first, Done and Canceled collapsed),
 * virtualized. `ProjectView` mounts this once it knows the project has issues to show, inside the content card, and
 * passes only the project: #190 reads `useIssueGroups({ projectId })` itself, so a change to one issue re-renders the
 * list and not the page around it. Until then the content card stays empty.
 */
export function ProjectIssueList(_props: Props) {
  return null;
}
