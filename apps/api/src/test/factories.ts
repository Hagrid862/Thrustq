import { randomBytes } from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import type { Client } from '../database/database.js';
import {
  type ActivityEvent,
  type ActivityEventRef,
  type AssignmentMarker,
  activityEvent,
  activityEventRef,
  assignmentMarker,
  type Comment,
  type Cycle,
  comment,
  cycle,
  type Dashboard,
  type DocumentCommentRow,
  type DocumentRow,
  dashboard,
  document,
  documentComment,
  documentTemplate,
  type Favorite,
  favorite,
  type GroupCollapse,
  gitSettings,
  groupCollapse,
  type Initiative,
  type InitiativeProject,
  type InitiativeUpdateRow,
  type Invitation,
  type Issue,
  type IssueAlias,
  type IssueGitLink,
  type IssueLabel,
  type IssueRelation,
  type IssueReminder,
  type IssueSubscription,
  type IssueTemplate,
  initiative,
  initiativeProject,
  initiativeUpdate,
  invitation,
  issue,
  issueAlias,
  issueGithub,
  issueGitLink,
  issueLabel,
  issueRelation,
  issueReminder,
  issueSubscription,
  issueTemplate,
  type Label,
  label,
  type Milestone,
  milestone,
  type NewActivityEvent,
  type NewActivityEventRef,
  type NewAssignmentMarker,
  type NewComment,
  type NewCycle,
  type NewDashboard,
  type NewFavorite,
  type NewGroupCollapse,
  type NewInvitation,
  type NewIssue,
  type NewIssueAlias,
  type NewIssueLabel,
  type NewIssueRelation,
  type NewIssueReminder,
  type NewIssueSubscription,
  type NewLabel,
  type NewMilestone,
  type NewNotification,
  type NewNotificationPreference,
  type NewPageNotification,
  type NewPageSubscription,
  type NewProject,
  type NewProjectMember,
  type NewProjectUpdate,
  type NewProjectUpdateComment,
  type NewProjectUpdateReaction,
  type NewSavedView,
  type NewTeam,
  type NewTeamMember,
  type NewUser,
  type NewWorkspace,
  type NewWorkspaceMember,
  type Notification,
  type NotificationPreference,
  notification,
  notificationPreference,
  type PageNotificationRow,
  type PageSubscriptionRow,
  type Project,
  type ProjectMember,
  type ProjectUpdateCommentRow,
  type ProjectUpdateReactionRow,
  type ProjectUpdateRow,
  pageNotification,
  pageSubscription,
  project,
  projectMember,
  projectUpdate,
  projectUpdateComment,
  projectUpdateReaction,
  type SavedView,
  savedView,
  type Team,
  type TeamMember,
  team,
  teamMember,
  type User,
  user,
  type Workspace,
  type WorkspaceMember,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { createWorkspaceCounter } from '../sync/change-writer.js';

type NewInitiative = typeof initiative.$inferInsert;
type NewInitiativeUpdate = typeof initiativeUpdate.$inferInsert;

// Small factories: valid rows with unique defaults, and overrides for what a test cares about.
// One function per table, named `create<Row>`. Add them as tables arrive.
// A parent that isn't passed is created. A person that isn't passed is created with the memberships the data model
// requires of them; a `userId` that is passed is used as it is.
// Rows the data model writes together are created together: an issue gets its alias, marker and Activity.

let sequence = 0;
/** A number unique within the test file, for labels, names and prefixes. */
export const nextSequence = () => ++sequence;

/** A project prefix unique within the test file: `Q` and four letters, so it stays clear of readable ones like `WEB`. */
function nextPrefix(): string {
  let rest = nextSequence();
  let letters = '';
  for (let i = 0; i < 4; i++) {
    letters = String.fromCharCode(65 + (rest % 26)) + letters;
    rest = Math.floor(rest / 26);
  }
  return `Q${letters}`;
}

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error('the query returned no row');
  return row;
}

export async function createUser(db: Client, overrides: Partial<NewUser> = {}): Promise<User> {
  const n = nextSequence();
  return one(
    await db
      .insert(user)
      .values({ email: `person-${n}@example.test`, name: `Person ${n}`, ...overrides })
      .returning(),
  );
}

/** A workspace and its change counter, created together as workspace creation does. */
export async function createWorkspace(db: Client, overrides: Partial<NewWorkspace> = {}): Promise<Workspace> {
  const n = nextSequence();
  return db.transaction(async (tx) => {
    const row = one(
      await tx
        .insert(workspace)
        .values({ name: `Workspace ${n}`, slug: `workspace-${n}`, ...overrides })
        .returning(),
    );
    await createWorkspaceCounter(tx, row.id);
    return row;
  });
}

export async function createWorkspaceMember(
  db: Client,
  overrides: Partial<NewWorkspaceMember> = {},
): Promise<WorkspaceMember> {
  const workspaceId = overrides.workspaceId ?? (await createWorkspace(db)).id;
  const userId = overrides.userId ?? (await createUser(db)).id;
  return one(
    await db
      .insert(workspaceMember)
      .values({ role: 'member', ...overrides, workspaceId, userId })
      .returning(),
  );
}

/**
 * A team with its Triage project (`defaultProjectId`: public, with a unique prefix), in one transaction.
 * Passing `defaultProjectId` sets the `id` of that new project.
 */
export async function createTeam(db: Client, overrides: Partial<NewTeam> = {}): Promise<Team> {
  const workspaceId = overrides.workspaceId ?? (await createWorkspace(db)).id;
  return db.transaction(async (tx) => {
    const row = one(
      await tx
        .insert(team)
        .values({
          name: `Team ${nextSequence()}`,
          ...overrides,
          workspaceId,
          defaultProjectId: overrides.defaultProjectId ?? sql`uuidv7()`,
        })
        .returning(),
    );
    await createProject(tx, { id: row.defaultProjectId, teamId: row.id, workspaceId, name: 'Triage' });
    return row;
  });
}

export async function createTeamMember(db: Client, overrides: Partial<NewTeamMember> = {}): Promise<TeamMember> {
  const teamId = overrides.teamId ?? (await createTeam(db)).id;
  let { userId } = overrides;
  if (!userId) {
    const { workspaceId } = one(await db.select().from(team).where(eq(team.id, teamId)));
    userId = (await createWorkspaceMember(db, { workspaceId })).userId;
  }
  return one(
    await db
      .insert(teamMember)
      .values({ ...overrides, teamId, userId })
      .returning(),
  );
}

/** A cycle of a team (default: the team's next free number, 1 January for one week of 2026). */
export async function createCycle(db: Client, overrides: Partial<NewCycle> = {}): Promise<Cycle> {
  const teamId = overrides.teamId ?? (await createTeam(db, { workspaceId: overrides.workspaceId })).id;
  const workspaceId = overrides.workspaceId ?? one(await db.select().from(team).where(eq(team.id, teamId))).workspaceId;
  const [last] = await db
    .select({ number: cycle.number })
    .from(cycle)
    .where(eq(cycle.teamId, teamId))
    .orderBy(desc(cycle.number))
    .limit(1);
  return one(
    await db
      .insert(cycle)
      .values({
        number: (last?.number ?? 0) + 1,
        startsOn: '2026-01-01',
        endsOn: '2026-01-07',
        ...overrides,
        teamId,
        workspaceId,
      })
      .returning(),
  );
}

/** A public project. Its `workspaceId` is the team's. */
export async function createProject(db: Client, overrides: Partial<NewProject> = {}): Promise<Project> {
  const teamId = overrides.teamId ?? (await createTeam(db, { workspaceId: overrides.workspaceId })).id;
  const workspaceId = overrides.workspaceId ?? one(await db.select().from(team).where(eq(team.id, teamId))).workspaceId;
  return one(
    await db
      .insert(project)
      .values({
        name: `Project ${nextSequence()}`,
        prefix: nextPrefix(),
        access: 'public',
        ...overrides,
        teamId,
        workspaceId,
      })
      .returning(),
  );
}

/** A milestone; without `projectId`, of a new project. */
export async function createMilestone(db: Client, overrides: Partial<NewMilestone> = {}): Promise<Milestone> {
  const projectId = overrides.projectId ?? (await createProject(db)).id;
  const { workspaceId } = one(await db.select().from(project).where(eq(project.id, projectId)));
  return one(
    await db
      .insert(milestone)
      .values({ name: `Milestone ${nextSequence()}`, ...overrides, projectId, workspaceId })
      .returning(),
  );
}

/**
 * A document (#710), of the workspace unless a team or a project is given; without `workspaceId`, of a new one, and
 * without `creatorId`, by a new owner of it.
 */
export async function createDocument(
  db: Client,
  overrides: Partial<typeof document.$inferInsert> = {},
): Promise<DocumentRow> {
  const workspaceId = overrides.workspaceId ?? (await createWorkspace(db)).id;
  const creatorId = overrides.creatorId ?? (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
  return one(
    await db
      .insert(document)
      .values({ title: `Document ${nextSequence()}`, updatedBy: creatorId, ...overrides, workspaceId, creatorId })
      .returning(),
  );
}

/** A comment on a document; `documentId` is needed, and without `authorId` it is the document's creator. */
export async function createDocumentComment(
  db: Client,
  { documentId, ...overrides }: Partial<typeof documentComment.$inferInsert> & { documentId: string },
): Promise<DocumentCommentRow> {
  const target = one(await db.select().from(document).where(eq(document.id, documentId)));
  return one(
    await db
      .insert(documentComment)
      .values({
        body: `Comment ${nextSequence()}`,
        authorId: target.creatorId,
        ...overrides,
        documentId,
        workspaceId: target.workspaceId,
      })
      .returning(),
  );
}

/** A project update; without `projectId`, of a new project, and without `authorId`, by a new owner of its workspace. */
export async function createProjectUpdate(
  db: Client,
  overrides: Partial<NewProjectUpdate> = {},
): Promise<ProjectUpdateRow> {
  const projectId = overrides.projectId ?? (await createProject(db)).id;
  const { workspaceId } = one(await db.select().from(project).where(eq(project.id, projectId)));
  const authorId = overrides.authorId ?? (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
  return one(
    await db
      .insert(projectUpdate)
      .values({ health: 'on_track', body: `Update ${nextSequence()}`, ...overrides, projectId, workspaceId, authorId })
      .returning(),
  );
}

/** An initiative of `workspaceId`; without `creatorId`, made by a new owner of the workspace. */
export async function createInitiative(
  db: Client,
  overrides: Partial<NewInitiative> & { workspaceId: string },
): Promise<Initiative> {
  const { workspaceId } = overrides;
  const creatorId = overrides.creatorId ?? (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
  return one(
    await db
      .insert(initiative)
      .values({ name: `Initiative ${nextSequence()}`, ...overrides, creatorId })
      .returning(),
  );
}

/** A project of an initiative, both of one workspace. */
export async function createInitiativeProject(
  db: Client,
  { initiativeId, projectId }: { initiativeId: string; projectId: string },
): Promise<InitiativeProject> {
  const { workspaceId } = one(await db.select().from(initiative).where(eq(initiative.id, initiativeId)));
  return one(await db.insert(initiativeProject).values({ workspaceId, initiativeId, projectId }).returning());
}

export async function createInitiativeUpdate(
  db: Client,
  overrides: Partial<NewInitiativeUpdate> & { initiativeId: string; authorId: string },
): Promise<InitiativeUpdateRow> {
  const { workspaceId } = one(await db.select().from(initiative).where(eq(initiative.id, overrides.initiativeId)));
  return one(
    await db
      .insert(initiativeUpdate)
      .values({ health: 'on_track', body: `Update ${nextSequence()}`, ...overrides, workspaceId })
      .returning(),
  );
}

/** A comment on a project update; without `projectUpdateId`, on a new one. In the update's project. */
export async function createProjectUpdateComment(
  db: Client,
  overrides: Partial<NewProjectUpdateComment> = {},
): Promise<ProjectUpdateCommentRow> {
  const updateId = overrides.projectUpdateId ?? (await createProjectUpdate(db)).id;
  const update = one(await db.select().from(projectUpdate).where(eq(projectUpdate.id, updateId)));
  const { workspaceId, projectId } = update;
  return one(
    await db
      .insert(projectUpdateComment)
      .values({
        body: `Comment ${nextSequence()}`,
        authorId: update.authorId,
        ...overrides,
        projectUpdateId: updateId,
        workspaceId,
        projectId,
      })
      .returning(),
  );
}

/** A reaction on a project update, or with `commentId` on a comment of it; without `projectUpdateId`, on a new one. */
export async function createProjectUpdateReaction(
  db: Client,
  overrides: Partial<NewProjectUpdateReaction> = {},
): Promise<ProjectUpdateReactionRow> {
  const updateId = overrides.projectUpdateId ?? (await createProjectUpdate(db)).id;
  const update = one(await db.select().from(projectUpdate).where(eq(projectUpdate.id, updateId)));
  const { workspaceId, projectId } = update;
  return one(
    await db
      .insert(projectUpdateReaction)
      .values({
        emoji: '👍',
        userId: update.authorId,
        ...overrides,
        projectUpdateId: updateId,
        workspaceId,
        projectId,
      })
      .returning(),
  );
}

/** A member of a private project; without `projectId`, of a new private one. */
export async function createProjectMember(
  db: Client,
  overrides: Partial<NewProjectMember> = {},
): Promise<ProjectMember> {
  const projectId = overrides.projectId ?? (await createProject(db, { access: 'private' })).id;
  let { userId } = overrides;
  if (!userId) {
    const { teamId } = one(await db.select().from(project).where(eq(project.id, projectId)));
    userId = (await createTeamMember(db, { teamId })).userId;
  }
  return one(
    await db
      .insert(projectMember)
      .values({ ...overrides, projectId, userId })
      .returning(),
  );
}

/**
 * A pending invitation, by email unless `kind` is `link` (which then gets a random token hash). Without a
 * `workspaceId` it is in a new workspace, invited by one of its owners; with one, by a new owner of it.
 */
export async function createInvitation(db: Client, overrides: Partial<NewInvitation> = {}): Promise<Invitation> {
  const workspaceId = overrides.workspaceId ?? (await createWorkspace(db)).id;
  const invitedById = overrides.invitedById ?? (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
  const kind = overrides.kind ?? 'email';
  return one(
    await db
      .insert(invitation)
      .values({
        kind,
        email: kind === 'email' ? `invited-${nextSequence()}@example.test` : null,
        tokenHash: kind === 'link' ? randomBytes(32) : null,
        expiresAt: sql`now() + interval '7 days'`,
        ...overrides,
        workspaceId,
        invitedById,
      })
      .returning(),
  );
}

async function findProject(db: Client, id: string): Promise<Project> {
  return one(await db.select().from(project).where(eq(project.id, id)));
}

async function findIssue(db: Client, id: string): Promise<Issue> {
  return one(await db.select().from(issue).where(eq(issue.id, id)));
}

/** A new person who can see the project: in its team, and one of its members when it is private. */
async function createViewer(db: Client, projectId: string): Promise<string> {
  const { teamId, access } = await findProject(db, projectId);
  const member =
    access === 'private' ? await createProjectMember(db, { projectId }) : await createTeamMember(db, { teamId });
  return member.userId;
}

/** Takes a number from the project's issue counter, or moves the counter past `wanted`. */
export async function takeIssueNumber(db: Client, projectId: string, wanted?: number): Promise<number> {
  const { next } = one(
    await db
      .update(project)
      .set({
        nextIssueNumber:
          wanted === undefined
            ? sql`${project.nextIssueNumber} + 1`
            : sql`greatest(${project.nextIssueNumber}, ${wanted + 1}::integer)`,
      })
      .where(eq(project.id, projectId))
      .returning({ next: project.nextIssueNumber }),
  );
  return wanted ?? next - 1;
}

/**
 * An issue as `issue.create` leaves it: its number from the project's counter, the alias for that ID, an
 * `issue_created` entry and, with an `assigneeId`, the assignment marker. A sub-issue is in its parent's project.
 */
export async function createIssue(db: Client, overrides: Partial<NewIssue> = {}): Promise<Issue> {
  return db.transaction(async (tx) => {
    const projectId =
      overrides.projectId ??
      (overrides.parentId ? (await findIssue(tx, overrides.parentId)).projectId : (await createProject(tx)).id);
    const creatorId = overrides.creatorId ?? (await createViewer(tx, projectId));
    const number = await takeIssueNumber(tx, projectId, overrides.number);
    const row = one(
      await tx
        .insert(issue)
        .values({ title: `Issue ${nextSequence()}`, ...overrides, projectId, creatorId, number })
        .returning(),
    );
    await tx.insert(issueAlias).values({ issueId: row.id, projectId, number });
    await tx.insert(activityEvent).values({ issueId: row.id, actorId: creatorId, kind: 'issue_created', data: {} });
    if (row.assigneeId) await createAssignmentMarker(tx, { issueId: row.id, userId: row.assigneeId });
    return row;
  });
}

/**
 * A further ID of an issue, such as one from before a move (`createIssue` already writes the current one).
 * Without `projectId`, it is in another project of the issue's workspace.
 */
export async function createIssueAlias(db: Client, overrides: Partial<NewIssueAlias> = {}): Promise<IssueAlias> {
  const issueId = overrides.issueId ?? (await createIssue(db)).id;
  let { projectId } = overrides;
  if (!projectId) {
    const { workspaceId } = await findProject(db, (await findIssue(db, issueId)).projectId);
    projectId = (await createProject(db, { workspaceId })).id;
  }
  const number = await takeIssueNumber(db, projectId, overrides.number);
  return one(
    await db
      .insert(issueAlias)
      .values({ ...overrides, issueId, projectId, number })
      .returning(),
  );
}

export async function createLabel(db: Client, overrides: Partial<NewLabel> = {}): Promise<Label> {
  const workspaceId = overrides.workspaceId ?? (await createWorkspace(db)).id;
  return one(
    await db
      .insert(label)
      .values({ name: `Label ${nextSequence()}`, color: 'blue', ...overrides, workspaceId })
      .returning(),
  );
}

/** A label on an issue, both in the same workspace. */
export async function createIssueLabel(db: Client, overrides: Partial<NewIssueLabel> = {}): Promise<IssueLabel> {
  let { issueId, labelId } = overrides;
  if (!issueId) {
    const workspaceId = labelId
      ? one(await db.select().from(label).where(eq(label.id, labelId))).workspaceId
      : undefined;
    issueId = (await createIssue(db, { projectId: (await createProject(db, { workspaceId })).id })).id;
  }
  if (!labelId) {
    const { workspaceId } = await findProject(db, (await findIssue(db, issueId)).projectId);
    labelId = (await createLabel(db, { workspaceId })).id;
  }
  return one(
    await db
      .insert(issueLabel)
      .values({ ...overrides, issueId, labelId })
      .returning(),
  );
}

/**
 * A relation between two issues. Without `issueId` and `relatedIssueId`, between two new issues in the same workspace;
 * with only one, to a new issue in that issue's workspace. A `related` pair is put in id order, as the handler does.
 */
export async function createIssueRelation(
  db: Client,
  overrides: Partial<NewIssueRelation> = {},
): Promise<IssueRelation> {
  const type = overrides.type ?? 'blocks';
  let { issueId, relatedIssueId } = overrides;
  const known = issueId ?? relatedIssueId;
  const workspaceId = known
    ? (await findProject(db, (await findIssue(db, known)).projectId)).workspaceId
    : (await createWorkspace(db)).id;
  const newIssue = async () => (await createIssue(db, { projectId: (await createProject(db, { workspaceId })).id })).id;
  issueId ??= await newIssue();
  relatedIssueId ??= await newIssue();
  if (type === 'related' && issueId > relatedIssueId) [issueId, relatedIssueId] = [relatedIssueId, issueId];
  return one(
    await db
      .insert(issueRelation)
      .values({
        workspaceId,
        createdBy: (await createUser(db)).id,
        ...overrides,
        issueId,
        relatedIssueId,
        type,
      })
      .returning(),
  );
}

/** A comment and its `comment_created` entry. */
export async function createComment(db: Client, overrides: Partial<NewComment> = {}): Promise<Comment> {
  return db.transaction(async (tx) => {
    const issueId = overrides.issueId ?? (await createIssue(tx)).id;
    const authorId = overrides.authorId ?? (await createViewer(tx, (await findIssue(tx, issueId)).projectId));
    const row = one(
      await tx
        .insert(comment)
        .values({ body: `Comment ${nextSequence()}`, ...overrides, issueId, authorId })
        .returning(),
    );
    await tx
      .insert(activityEvent)
      .values({ issueId, actorId: authorId, kind: 'comment_created', data: {}, commentId: row.id });
    return row;
  });
}

/** A status change, unless `kind` says otherwise (then `data` is empty unless passed). */
export async function createActivityEvent(
  db: Client,
  overrides: Partial<NewActivityEvent> = {},
): Promise<ActivityEvent> {
  const issueId = overrides.issueId ?? (await createIssue(db)).id;
  const actorId = overrides.actorId ?? (await createViewer(db, (await findIssue(db, issueId)).projectId));
  const data: Record<string, unknown> = overrides.kind ? {} : { from: 'backlog', to: 'todo' };
  return one(
    await db
      .insert(activityEvent)
      .values({ kind: 'status_changed', data, ...overrides, issueId, actorId })
      .returning(),
  );
}

/**
 * One side of a move; without `activityEventId`, of a new `moved` entry. Unless both `projectId` and `number` are
 * passed, `to` names the issue's current ID and `from` a new earlier one (with its alias).
 */
export async function createActivityEventRef(
  db: Client,
  overrides: Partial<NewActivityEventRef> = {},
): Promise<ActivityEventRef> {
  const activityEventId = overrides.activityEventId ?? (await createActivityEvent(db, { kind: 'moved' })).id;
  const side = overrides.side ?? 'from';
  let { projectId, number } = overrides;
  if (projectId === undefined || number === undefined) {
    const { issueId } = one(await db.select().from(activityEvent).where(eq(activityEvent.id, activityEventId)));
    const named =
      side === 'to' ? await findIssue(db, issueId) : await createIssueAlias(db, { issueId, projectId, number });
    ({ projectId, number } = named);
  }
  return one(
    await db
      .insert(activityEventRef)
      .values({ ...overrides, activityEventId, side, projectId, number })
      .returning(),
  );
}

/**
 * The "new" marker of an issue's assignee. Assigns the issue to `userId` if it isn't already; without `userId`,
 * to its assignee or a new person who can see it. Seen already when people assign themselves (the creator here).
 */
export async function createAssignmentMarker(
  db: Client,
  overrides: Partial<NewAssignmentMarker> = {},
): Promise<AssignmentMarker> {
  const issueId = overrides.issueId ?? (await createIssue(db)).id;
  const target = await findIssue(db, issueId);
  const userId = overrides.userId ?? target.assigneeId ?? (await createViewer(db, target.projectId));
  if (target.assigneeId !== userId) await db.update(issue).set({ assigneeId: userId }).where(eq(issue.id, issueId));
  const assignedAt = overrides.assignedAt ?? new Date();
  return one(
    await db
      .insert(assignmentMarker)
      .values({
        assignmentSeenAt: userId === target.creatorId ? assignedAt : null,
        ...overrides,
        issueId,
        userId,
        assignedAt,
      })
      .returning(),
  );
}

/** A "My issues" view of a person in a workspace, list layout, no filters. Pass `scope` and its target for another. */
export async function createSavedView(
  db: Client,
  overrides: Partial<NewSavedView> & Pick<NewSavedView, 'userId' | 'workspaceId'>,
): Promise<SavedView> {
  return one(
    await db
      .insert(savedView)
      .values({ name: `View ${nextSequence()}`, scope: 'my_issues', filters: {}, layout: 'list', ...overrides })
      .returning(),
  );
}

/** An empty personal dashboard of a person in a workspace. */
export async function createDashboard(
  db: Client,
  overrides: Partial<NewDashboard> & Pick<NewDashboard, 'userId' | 'workspaceId'>,
): Promise<Dashboard> {
  return one(
    await db
      .insert(dashboard)
      .values({ name: `Dashboard ${nextSequence()}`, charts: [], ...overrides })
      .returning(),
  );
}

/**
 * A notification of a person about an issue: of type `assigned`, unread, made by another new person. Without `userId` it
 * is for a new person who can see the issue's project. The workspace is the issue's.
 */
export async function createNotification(db: Client, overrides: Partial<NewNotification> = {}): Promise<Notification> {
  const issueId = overrides.issueId ?? (await createIssue(db)).id;
  const target = await findIssue(db, issueId);
  const { workspaceId } = await findProject(db, target.projectId);
  return one(
    await db
      .insert(notification)
      .values({
        workspaceId,
        userId: overrides.userId ?? (await createViewer(db, target.projectId)),
        actorId: (await createUser(db)).id,
        type: 'assigned',
        ...overrides,
        issueId,
      })
      .returning(),
  );
}

/** A manual subscribe of a person to an issue (`subscribed: false` for an unsubscribe). */
export async function createIssueSubscription(
  db: Client,
  overrides: Partial<NewIssueSubscription> = {},
): Promise<IssueSubscription> {
  const issueId = overrides.issueId ?? (await createIssue(db)).id;
  const target = await findIssue(db, issueId);
  return one(
    await db
      .insert(issueSubscription)
      .values({
        userId: overrides.userId ?? (await createViewer(db, target.projectId)),
        subscribed: true,
        ...overrides,
        issueId,
      })
      .returning(),
  );
}

/** A notification about an initiative or a document: an initiative update, unless overridden. */
export async function createPageNotification(
  db: Client,
  overrides: Partial<NewPageNotification> & Pick<NewPageNotification, 'userId' | 'workspaceId'>,
): Promise<PageNotificationRow> {
  return one(
    await db
      .insert(pageNotification)
      .values({ type: 'initiative_updated', actorId: (await createUser(db)).id, ...overrides })
      .returning(),
  );
}

/** A person's own choice to follow (or not) an initiative or a document. */
export async function createPageSubscription(
  db: Client,
  overrides: Partial<NewPageSubscription> & Pick<NewPageSubscription, 'userId' | 'workspaceId'>,
): Promise<PageSubscriptionRow> {
  return one(
    await db
      .insert(pageSubscription)
      .values({ subscribed: true, ...overrides })
      .returning(),
  );
}

/** The switches of a person for one type in a workspace: in-app on, email off, for `commented`. */
export async function createNotificationPreference(
  db: Client,
  overrides: Partial<NewNotificationPreference> & Pick<NewNotificationPreference, 'userId' | 'workspaceId'>,
): Promise<NotificationPreference> {
  return one(
    await db
      .insert(notificationPreference)
      .values({ type: 'commented', inApp: true, email: false, ...overrides })
      .returning(),
  );
}

/** Whether a person closed the group of one status in a workspace: `backlog` closed, unless overridden. */
export async function createGroupCollapse(
  db: Client,
  overrides: Partial<NewGroupCollapse> & Pick<NewGroupCollapse, 'userId' | 'workspaceId'>,
): Promise<GroupCollapse> {
  return one(
    await db
      .insert(groupCollapse)
      .values({ status: 'backlog', collapsed: true, ...overrides })
      .returning(),
  );
}

/** A reminder of a person on an issue, far in the future unless overridden. */
export async function createIssueReminder(
  db: Client,
  overrides: Partial<NewIssueReminder> = {},
): Promise<IssueReminder> {
  const issueId = overrides.issueId ?? (await createIssue(db)).id;
  const target = await findIssue(db, issueId);
  const { workspaceId } = await findProject(db, target.projectId);
  return one(
    await db
      .insert(issueReminder)
      .values({
        workspaceId,
        userId: overrides.userId ?? (await createViewer(db, target.projectId)),
        remindAt: new Date('2099-01-01T09:00:00.000Z'),
        ...overrides,
        issueId,
      })
      .returning(),
  );
}

/** A favorite of a person: an issue first in their list, unless overridden. */
export async function createFavorite(
  db: Client,
  overrides: Partial<NewFavorite> & Pick<NewFavorite, 'userId' | 'workspaceId' | 'targetId'>,
): Promise<Favorite> {
  return one(
    await db
      .insert(favorite)
      .values({ kind: 'issue', position: 1, ...overrides })
      .returning(),
  );
}

/** A workspace template with nothing preset, unless overridden. */
export async function createDocumentTemplate(
  db: Client,
  overrides: Partial<typeof documentTemplate.$inferInsert> &
    Pick<typeof documentTemplate.$inferInsert, 'workspaceId' | 'createdBy'>,
) {
  return one(
    await db
      .insert(documentTemplate)
      .values({ name: `Template ${nextSequence()}`, title: 'Untitled', ...overrides })
      .returning(),
  );
}

export async function createIssueTemplate(
  db: Client,
  overrides: Partial<typeof issueTemplate.$inferInsert> &
    Pick<typeof issueTemplate.$inferInsert, 'workspaceId' | 'createdBy'>,
): Promise<IssueTemplate> {
  return one(
    await db
      .insert(issueTemplate)
      .values({
        name: `Template ${nextSequence()}`,
        title: '',
        description: '',
        labelIds: [],
        subIssues: [],
        ...overrides,
      })
      .returning(),
  );
}

/** The GitHub issue a synced issue mirrors. */
export async function createIssueGithub(
  db: Client,
  overrides: Partial<typeof issueGithub.$inferInsert> & Pick<typeof issueGithub.$inferInsert, 'issueId'>,
): Promise<typeof issueGithub.$inferSelect> {
  const { workspaceId } = await findProject(db, (await findIssue(db, overrides.issueId)).projectId);
  const number = nextSequence();
  return one(
    await db
      .insert(issueGithub)
      .values({
        workspaceId,
        repository: 'acme/app',
        number,
        url: `https://github.com/acme/app/issues/${number}`,
        twoWay: true,
        ...overrides,
      })
      .returning(),
  );
}

/** A pull request linked to an issue, open and closing it unless overridden. */
export async function createIssueGitLink(
  db: Client,
  overrides: Partial<typeof issueGitLink.$inferInsert> & Pick<typeof issueGitLink.$inferInsert, 'issueId'>,
): Promise<IssueGitLink> {
  const { workspaceId } = await findProject(db, (await findIssue(db, overrides.issueId)).projectId);
  const number = nextSequence();
  return one(
    await db
      .insert(issueGitLink)
      .values({
        workspaceId,
        kind: 'pull_request',
        relation: 'closes',
        repository: 'acme/app',
        number: overrides.kind === 'commit' ? null : number,
        title: `Pull request ${number}`,
        url: `https://github.com/acme/app/pull/${number}`,
        state: 'open',
        ...overrides,
      })
      .returning(),
  );
}

/** The branch name format of a workspace. */
export async function createGitSettings(db: Client, overrides: { workspaceId: string; branchFormat?: string }) {
  return one(
    await db
      .insert(gitSettings)
      .values({ branchFormat: '{key}-{title}', ...overrides })
      .returning(),
  );
}
