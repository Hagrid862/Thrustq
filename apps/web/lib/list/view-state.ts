import { type ProjectViewInputs, type ProjectViewState, projectViewState } from '../project/view-state';

type MyIssuesInputs = Omit<ProjectViewInputs, 'projectFound'>;

/**
 * What My issues and the Inbox show (F10, #110): the states of a project's list, with no page to find. Until the copy
 * has had its first pull there is nothing to tell "nothing assigned" from "not here yet", so it is the skeleton (or
 * offline, or the load error) like a project that isn't in the copy; after that the page is always there. Rows the
 * copy already holds are shown before sync has said anything: it starts once the whole copy is read and the person is
 * confirmed. Never `not-found`.
 */
export function myIssuesViewState(inputs: MyIssuesInputs): ProjectViewState {
  const { sync, issueCount } = inputs;
  return projectViewState({ ...inputs, projectFound: sync.hasCopy || (sync.stopped === null && issueCount > 0) });
}

type TeamInputs = Omit<ProjectViewInputs, 'projectFound'> & {
  /** The team the address names is in the copy and the person may open it. */
  teamFound: boolean;
};

/**
 * What a team's list shows (F9, #110): a project's states, with the team in the place of the project. A team the
 * person isn't in is Not found like one that doesn't exist (D3).
 */
export function teamViewState({ teamFound, ...inputs }: TeamInputs): ProjectViewState {
  return projectViewState({ ...inputs, projectFound: teamFound });
}
