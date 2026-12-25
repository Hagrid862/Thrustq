/**
 * The logic of the create issue dialog (F6, F7), apart from React: the draft, which project a new issue goes to,
 * the `issue.create` arguments and the toast after it. The dialog is `components/create-issue-dialog.tsx`.
 */
import {
  codePointLength,
  ISSUE_TITLE_MAX_LENGTH,
  type IssuePriority,
  type IssueStatus,
  type MutationArgs,
  type SyncRow,
  UNASSIGNED_ISSUE_NUMBER,
} from '@thrustq/shared';
import { type FormOwner, forgetKeptForm, keepForm, readKeptForm } from '../kept-forms';
import { type Query, selectMoveTargets, selectProjectViewers, selectSidebarTeams } from '../store';
import type { MutationHandle } from '../sync';
import { toast } from '../toast';
import { issueKey } from './issue-key';
import type { RelationAction } from './relations';

export const NO_TEAM_NOTICE = "You're not in a team yet. Ask an owner to add you.";

/** Said instead of `NO_TEAM_NOTICE` while the first sync has not brought the workspace yet: nothing is known about teams. */
export const STILL_LOADING_NOTICE = 'Your workspace is still loading. Try again in a moment.';

/** What the form holds. Nothing is saved: closing it with content asks first, and a closed form is gone (F6). */
export type Draft = {
  title: string;
  description: string;
  projectId: string;
  status: IssueStatus;
  /** The status was chosen, by the person or the opener, and is sent even when it is the default (#708). */
  statusPicked?: boolean;
  /** A status of the project's team inside `status` (#714), or `null` for the category's first. */
  statusId?: string | null;
  priority: IssuePriority;
  assigneeId: string | null;
  labelIds: readonly string[];
  /** A cycle of the project's team (#426, P2), or `null` for none. */
  cycleId: string | null;
  /** A milestone of the chosen project (#775), or `null` for none. */
  milestoneId: string | null;
  /** `YYYY-MM-DD`, or `null` for none. */
  dueDate: string | null;
  /** A value of the estimate scale of the project's team (#702), or `null` for none. */
  estimate: number | null;
  /** A top-level issue of the project the new one goes under, or `null` (#702). */
  parentId: string | null;
  /** Relations made once the issue exists (#702): `issue_relation.add` needs both issues. */
  relations: readonly DraftRelation[];
  /** The issue template the form was filled from (#703): its due date and sub-issues come with the issue. */
  templateId?: string | null;
  /** What the template wrote over, so another template or "No template" takes back its values and no typed ones. */
  templateFill?: { before: TemplateFields; after: TemplateFields } | null;
};

/** The fields of the form a template fills in. */
export type TemplateFields = Pick<
  Draft,
  | 'projectId'
  | 'title'
  | 'description'
  | 'status'
  | 'statusId'
  | 'statusPicked'
  | 'priority'
  | 'estimate'
  | 'assigneeId'
  | 'labelIds'
  | 'cycleId'
  | 'milestoneId'
  | 'dueDate'
  | 'parentId'
>;

export type DraftRelation = { action: RelationAction; issueId: string };

/**
 * A draft with only what the opener decided: the project, a status when a board column's "+" set one and a cycle when
 * the button is on a cycle's page (#427).
 */
export function emptyDraft(projectId: string, status?: IssueStatus, cycleId: string | null = null): Draft {
  return {
    title: '',
    description: '',
    projectId,
    status: status ?? 'backlog',
    ...(status === undefined ? {} : { statusPicked: true }),
    priority: 'none',
    assigneeId: null,
    labelIds: [],
    cycleId,
    milestoneId: null,
    dueDate: null,
    estimate: null,
    parentId: null,
    relations: [],
  };
}

/**
 * The form after "Create more" made an issue (#702): the title, the description and the relations are that issue's, the
 * rest stays for the next one.
 */
export function nextDraft(draft: Draft): Draft {
  // Not the template: its sub-issues were made with that issue.
  const { templateId: _made, templateFill: _fill, ...rest } = draft;
  return { ...rest, title: '', description: '', relations: [] };
}

/**
 * Whether the person has typed or chosen anything, so `Esc` asks "Discard this issue?". The project never counts (it
 * is prefilled), and neither does the status the opener set.
 */
export function hasContent(draft: Draft, initial: Draft): boolean {
  return (
    draft.title.trim() !== '' ||
    draft.description.trim() !== '' ||
    draft.status !== initial.status ||
    (draft.statusId ?? null) !== (initial.statusId ?? null) ||
    draft.priority !== initial.priority ||
    draft.assigneeId !== initial.assigneeId ||
    draft.cycleId !== initial.cycleId ||
    draft.milestoneId !== initial.milestoneId ||
    draft.dueDate !== initial.dueDate ||
    draft.estimate !== initial.estimate ||
    draft.parentId !== initial.parentId ||
    draft.relations.length !== initial.relations.length ||
    draft.labelIds.length !== initial.labelIds.length ||
    draft.labelIds.some((labelId) => !initial.labelIds.includes(labelId))
  );
}

/** Create is possible once the title has text and fits the server's limit. */
export function titleProblem(title: string): 'empty' | 'long' | null {
  // Code points, as the server counts them: an emoji is one, though two UTF-16 units.
  const length = codePointLength(title.trim());
  if (length === 0) return 'empty';
  return length > ISSUE_TITLE_MAX_LENGTH ? 'long' : null;
}

/**
 * The `issue.create` arguments for a draft. Fields left at their default are not sent, so the server's defaults stay
 * the one source of them.
 */
export function createArgs(draft: Draft, id: string): MutationArgs<'issue.create'> {
  const description = draft.description.trim() === '' ? undefined : draft.description;
  return {
    id,
    project_id: draft.projectId,
    title: draft.title.trim(),
    ...(description === undefined ? {} : { description }),
    ...(draft.status === 'backlog' && !draft.statusPicked ? {} : { status: draft.status }),
    ...(draft.statusId ? { status_id: draft.statusId } : {}),
    ...(draft.priority === 'none' ? {} : { priority: draft.priority }),
    ...(draft.assigneeId === null ? {} : { assignee_id: draft.assigneeId }),
    ...(draft.labelIds.length === 0 ? {} : { label_ids: [...draft.labelIds] }),
    ...(draft.cycleId === null ? {} : { cycle_id: draft.cycleId }),
    ...(draft.milestoneId === null ? {} : { milestone_id: draft.milestoneId }),
    ...(draft.dueDate === null ? {} : { due_date: draft.dueDate }),
    ...(draft.estimate === null ? {} : { estimate: draft.estimate }),
    ...(draft.parentId === null ? {} : { parent_id: draft.parentId }),
  };
}

/** The person's visible projects, in the order of the picker: by team, Triage first. */
function visibleProjects(query: Query, userId: string): SyncRow<'project'>[] {
  return selectMoveTargets(query, userId, '').flatMap(({ projects }) => projects);
}

/** Whether `userId` can see `projectId`, which the project picker and the assignee rule both ask. */
export function canPickProject(query: Query, userId: string, projectId: string): boolean {
  return visibleProjects(query, userId).some((project) => project.id === projectId);
}

/**
 * The project a new issue goes to (F7), in order: the project open now; the last one the person created an issue in;
 * the Triage project of their first team; any project they can see. A project that is no longer visible (access
 * removed, archived) is skipped, so the next rule applies. `null` when the person can see no project: they are in no
 * team (the F7 notice).
 */
export function defaultProject(
  query: Query,
  userId: string,
  { openProjectPrefix, lastProjectId }: { openProjectPrefix?: string | null; lastProjectId?: string | null },
): SyncRow<'project'> | null {
  const projects = visibleProjects(query, userId);
  const open = openProjectPrefix
    ? projects.find((project) => project.prefix.toUpperCase() === openProjectPrefix.toUpperCase())
    : undefined;
  if (open) return open;
  const last = lastProjectId ? projects.find((project) => project.id === lastProjectId) : undefined;
  if (last) return last;
  for (const team of selectSidebarTeams(query, userId)) {
    const triage = projects.find((project) => project.id === team.default_project_id);
    if (triage) return triage;
  }
  return projects[0] ?? null;
}

/** The assignee after the project changed: `null` when they can't see the new project (F6), else unchanged. */
export function assigneeAfterMove(query: Query, projectId: string, assigneeId: string | null): string | null {
  if (assigneeId === null) return null;
  return selectProjectViewers(query, projectId).some((user) => user.id === assigneeId) ? assigneeId : null;
}

const LAST_PROJECT_KEY = 'thrustq:last-issue-project';

/** The project the person last created an issue in, per workspace. `null` when none, or storage is unavailable. */
export function readLastProject(workspaceId: string): string | null {
  try {
    return window.localStorage.getItem(`${LAST_PROJECT_KEY}:${workspaceId}`);
  } catch {
    return null;
  }
}

export function writeLastProject(workspaceId: string, projectId: string): void {
  try {
    window.localStorage.setItem(`${LAST_PROJECT_KEY}:${workspaceId}`, projectId);
  } catch {
    // Private mode or blocked storage: the next issue falls back to Triage.
  }
}

const KEPT_FORM = 'issue';

/** Keeps an open form across a page load the app makes itself (`lib/kept-forms.ts`). */
export function keepCreateDraft(owner: FormOwner, draft: Draft): void {
  keepForm(owner, KEPT_FORM, draft);
}

/** The form kept for this person and workspace, or `null`. */
export function readKeptCreateDraft(owner: FormOwner): Draft | null {
  const value = readKeptForm(owner, KEPT_FORM) as Partial<Draft> | null;
  if (typeof value?.title !== 'string' || typeof value.description !== 'string') return null;
  if (typeof value.projectId !== 'string' || !Array.isArray(value.labelIds)) return null;
  if (value.relations !== undefined && !Array.isArray(value.relations)) return null;
  // Kept by the build before: what it did not know is as a new form has it.
  return { ...emptyDraft(value.projectId), ...value } as Draft;
}

export function forgetCreateDraft(owner: FormOwner): void {
  forgetKeptForm(owner, KEPT_FORM);
}

/** How long the toast waits for the server's number before it says `WEB-?`. */
export const NUMBER_WAIT_MS = 1000;

/**
 * Tells the person the issue exists (F6 step 3): "WEB-43 created" with "Open". Online, the number arrives within the
 * wait; offline or slow, the toast says `WEB-?` (F17) rather than hold the news back. A refusal is announced by the
 * engine (the rollback toast), so nothing is said here.
 */
export async function announceCreated(
  handle: MutationHandle,
  { prefix, open }: { prefix: string; open: (key: string | null) => void },
  wait: number = NUMBER_WAIT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), wait);
  });
  const outcome = await Promise.race([handle.settled, late]);
  clearTimeout(timer);
  if (outcome === 'late') {
    toast(`${issueKey(prefix, { number: UNASSIGNED_ISSUE_NUMBER })} created`, {
      action: { label: 'Open', onClick: () => open(null) },
    });
    return;
  }
  if (outcome.status !== 'applied') return;
  const number = typeof outcome.result.number === 'number' ? outcome.result.number : UNASSIGNED_ISSUE_NUMBER;
  const key = issueKey(prefix, { number });
  toast(`${key} created`, {
    action: { label: 'Open', onClick: () => open(number > UNASSIGNED_ISSUE_NUMBER ? key : null) },
  });
}
