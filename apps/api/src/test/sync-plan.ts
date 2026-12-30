import {
  addDays,
  DEFAULT_DISPLAY_OPTIONS,
  DISPLAY_GROUPINGS,
  DISPLAY_ORDERINGS,
  estimateScaleSchema,
  formatMention,
  syncEntities,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../database/database.js';
import { label, project } from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { syncTableOf } from '../sync/sync-rows.js';
import {
  createComment,
  createFavorite,
  createGitSettings,
  createInitiative,
  createInitiativeProject,
  createInitiativeUpdate,
  createIssue,
  createIssueGitLink,
  createIssueLabel,
  createIssueReminder,
  createIssueSubscription,
  createIssueTemplate,
  createLabel,
  createMilestone,
  createNotification,
  createNotificationPreference,
  createProject,
  createProjectMember,
  createProjectUpdate,
  createProjectUpdateComment,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from './factories.js';
import type { Random } from './random.js';
import { currentMembership, knownPeople, visibleProjectIds, visibleTeamIds, type World } from './sync-world.js';

// The "what could a person do next" half of the property-based sync tests: a random starting workspace, and a
// planner that turns the database as it is now (a `World`) and a seed into the next mutation. The planner mostly
// plans what is valid, so the interesting paths run, and sometimes what is stale, forbidden, in another workspace or
// malformed, so the rejections are exercised too. `mustReject` marks the plans that must never be applied.

/** What a person edits of a document template. */
function documentTemplateFields(p: { rng: Random }) {
  return {
    name: `Doc template ${p.rng.hex(3)}`,
    title: `Title ${p.rng.hex(3)}`,
    content: `Preset ${p.rng.hex(5)}`,
    icon: p.rng.pick([null, 'rocket', 'bug']),
    color: null,
  };
}

/** A second workspace that nobody in the first one may see or touch. */
export interface Decoy {
  readonly workspaceId: string;
  readonly ownerId: string;
  readonly teamId: string;
  readonly projectId: string;
  readonly issueId: string;
  readonly commentId: string;
  readonly labelId: string;
}

export interface Cast {
  readonly workspaceId: string;
  readonly decoy: Decoy;
}

/**
 * The change of every row the factories made, as the mutations that make rows in the running app write it: the pull
 * reads the log to know whether a client may hold a row that is gone (sync-protocol.md, decision 55).
 */
async function logEverything(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    for (const entity of syncEntities) {
      const rows = (await tx.select().from(syncTableOf(entity))) as { id: string }[];
      await changes.upsert(
        tx,
        entity,
        rows.map((row) => row.id),
      );
    }
  });
}

/**
 * A workspace of 2 owners, an admin, 5 members and a guest, 2 or 3 teams (some public, now and then one a sub-team of
 * the first) of random members, each with its Triage project and one or two
 * more (public or private, with random project members), a few issues, comments and labels, and the decoy workspace.
 * Made with the factories and then logged (`logEverything`). A first pull is a snapshot, so it reads none of the log.
 */
export async function buildWorkspace(db: Db, rng: Random): Promise<Cast> {
  const workspace = await createWorkspace(db);
  const workspaceId = workspace.id;
  const owners = [];
  for (let i = 0; i < 2; i++) owners.push((await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId);
  const members = [];
  for (let i = 0; i < 5; i++) members.push((await createWorkspaceMember(db, { workspaceId, role: 'member' })).userId);
  // An admin sees what a member sees; a guest only their teams (#715).
  members.push((await createWorkspaceMember(db, { workspaceId, role: 'admin' })).userId);
  const guest = (await createWorkspaceMember(db, { workspaceId, role: 'guest' })).userId;

  const labels: string[] = [];
  for (let i = 0; i < 3; i++) labels.push((await createLabel(db, { workspaceId })).id);
  // A group with one of them in it (#697); it is never put on an issue.
  const group = await createLabel(db, { workspaceId, isGroup: true });
  await db
    .update(label)
    .set({ parentId: group.id })
    .where(eq(label.id, labels[0] as string));

  const issueIds: string[] = [];

  const teamCount = rng.between(2, 3);
  let first: { id: string; open: boolean } | undefined;
  for (let t = 0; t < teamCount; t++) {
    const open = rng.chance(0.35);
    // The second team is now and then a sub-team of the first, private when the first is.
    const parent: { id: string; open: boolean } | undefined = t === 1 && rng.chance(0.5) ? first : undefined;
    const access = open && (parent?.open ?? true) ? 'public' : 'private';
    const team = await createTeam(db, { workspaceId, access, parentId: parent?.id ?? null });
    first ??= { id: team.id, open: access === 'public' };
    const inTeam = [...rng.subset(members, 0.55), ...rng.subset(owners, 0.3), ...rng.subset([guest], 0.6)];
    for (const userId of inTeam) await createTeamMember(db, { teamId: team.id, userId });
    const projects = [team.defaultProjectId];
    // A template of each team (#703), so the runs have some to edit, delete and lose. Not drawn from `rng`.
    await createIssueTemplate(db, { workspaceId, teamId: team.id, createdBy: owners[0] as string });
    for (let p = rng.between(1, 2); p > 0; p--) {
      const access = rng.chance(0.5) ? 'private' : 'public';
      const created = await createProject(db, { teamId: team.id, access });
      if (access === 'private') {
        for (const userId of rng.subset(inTeam, 0.5)) await createProjectMember(db, { projectId: created.id, userId });
      }
      projects.push(created.id);
    }
    for (const projectId of projects) {
      // Milestones and updates (#696), so the runs have some to edit, delete and lose.
      if (rng.chance(0.7)) await createMilestone(db, { projectId });
      if (rng.chance(0.7)) await createProjectUpdate(db, { projectId, authorId: rng.pick(owners) });
      for (let n = rng.between(1, 3); n > 0; n--) {
        // An owner sees every project, so one of them can always create here.
        const issue = await createIssue(db, { projectId, creatorId: rng.pick(owners) });
        issueIds.push(issue.id);
        if (rng.chance(0.4)) await createComment(db, { issueId: issue.id, authorId: rng.pick(owners) });
        if (rng.chance(0.3)) await createIssueLabel(db, { issueId: issue.id, labelId: rng.pick(labels) });
        // Not drawn from `rng`, so the fixed seeds still cover what they covered.
        if (n === 1) await createIssueGitLink(db, { issueId: issue.id });
        // Notifications and subscriptions of members, whether or not they can see the issue: made by the server
        // (#434) and not by a mutation, so the runs have some to read, mark and lose.
        for (const userId of rng.subset(members, 0.25)) {
          await createNotification(db, {
            issueId: issue.id,
            userId,
            type: rng.pick(NOTIFICATION_TYPES),
            readAt: rng.chance(0.4) ? new Date() : null,
          });
        }
        for (const userId of rng.subset(members, 0.2)) {
          await createIssueSubscription(db, { issueId: issue.id, userId, subscribed: rng.chance(0.6) });
        }
        // Not drawn from `rng` either: a reminder of one owner to remove, move and lose.
        if (n === 1) await createIssueReminder(db, { issueId: issue.id, userId: owners[0] as string });
      }
    }
  }

  // Initiatives (#709) over the projects, so the runs have links and updates to change, delete and lose from the start.
  // Not drawn from `rng`.
  const allProjects = await db.select({ id: project.id }).from(project).where(eq(project.workspaceId, workspaceId));
  for (const [index, creatorId] of [owners[0], members[0]].entries()) {
    const goal = await createInitiative(db, { workspaceId, creatorId: creatorId as string });
    for (const [n, { id: projectId }] of allProjects.entries()) {
      if (n % 2 === index) await createInitiativeProject(db, { initiativeId: goal.id, projectId });
    }
    await createInitiativeUpdate(db, { initiativeId: goal.id, authorId: creatorId as string });
  }
  // A comment on a project update in every run, so its author has one to edit whatever the run draws.
  const [reported] = allProjects;
  if (reported) {
    const report = await createProjectUpdate(db, { projectId: reported.id, authorId: owners[0] as string });
    await createProjectUpdateComment(db, { projectUpdateId: report.id, authorId: owners[0] as string });
  }

  for (const userId of rng.subset(members, 0.4)) {
    await createNotificationPreference(db, {
      userId,
      workspaceId,
      type: rng.pick(NOTIFICATION_TYPES),
      inApp: rng.chance(0.7),
      email: rng.chance(0.5),
    });
  }

  // Favorites (#699) to reorder and remove from the start, whether or not each person sees the target.
  for (const userId of [...owners, ...members, guest]) {
    for (const [index, targetId] of issueIds.slice(0, 2).entries()) {
      await createFavorite(db, { userId, workspaceId, targetId, position: index + 1 });
    }
  }
  await createGitSettings(db, { workspaceId });

  const other = await createWorkspace(db);
  await createGitSettings(db, { workspaceId: other.id });
  const otherOwner = await createWorkspaceMember(db, { workspaceId: other.id, role: 'owner' });
  const otherTeam = await createTeam(db, { workspaceId: other.id });
  const otherIssue = await createIssue(db, {
    projectId: otherTeam.defaultProjectId,
    creatorId: otherOwner.userId,
  });
  const otherComment = await createComment(db, { issueId: otherIssue.id, authorId: otherOwner.userId });
  const otherLabel = await createLabel(db, { workspaceId: other.id });
  await logEverything(db);
  return {
    workspaceId,
    decoy: {
      workspaceId: other.id,
      ownerId: otherOwner.userId,
      teamId: otherTeam.id,
      projectId: otherTeam.defaultProjectId,
      issueId: otherIssue.id,
      commentId: otherComment.id,
      labelId: otherLabel.id,
    },
  };
}

/** One planned mutation: who sends it and what. */
export interface Planned {
  readonly userId: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** The mutation names something that is not the sender's to touch: applying it is a bug. */
  readonly mustReject?: boolean;
}

/** A maker may name the sender itself, for a mutation that only one person can make: an author, a view's owner. */
type Maker = (p: Planner, userId: string) => (Omit<Planned, 'userId'> & { userId?: string }) | null;

const WORKFLOW_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
const STATUSES = ['triage', ...WORKFLOW_STATUSES, 'duplicate'] as const;
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
const ESTIMATES = [1, 2, 3, 4, 5, 8, 16] as const;
const RELATION_TYPES = ['blocks', 'related', 'duplicate_of'] as const;
const PROJECT_STATUSES = ['backlog', 'planned', 'in_progress', 'paused', 'completed', 'canceled'] as const;
const PROJECT_ICONS = ['folder', 'rocket', 'target'] as const;
const HEALTH = ['on_track', 'at_risk', 'off_track'] as const;
const NOTIFICATION_TYPES = ['assigned', 'mentioned', 'commented', 'status_changed'] as const;
const COLORS = ['red', 'blue', 'purple', 'orange', 'green'] as const;
const LABEL_NAMES = ['bug', 'Bug', 'feature', 'chore', 'Docs', 'docs'] as const;

class Planner {
  readonly members: string[];
  readonly owners: string[];
  readonly admins: string[];
  private readonly visible = new Map<string, Set<string>>();

  constructor(
    readonly rng: Random,
    readonly world: World,
    readonly workspaceId: string,
    readonly decoy: Decoy,
  ) {
    const current = world.rows.workspace_member.filter(
      (row) => row.workspace_id === workspaceId && row.removed_at === null,
    );
    this.members = current.map((row) => row.user_id);
    this.owners = current.filter((row) => row.role === 'owner').map((row) => row.user_id);
    this.admins = current.filter((row) => row.role === 'owner' || row.role === 'admin').map((row) => row.user_id);
  }

  projects() {
    return this.world.rows.project.filter((row) => row.workspace_id === this.workspaceId);
  }

  teams() {
    return this.world.rows.team.filter((row) => row.workspace_id === this.workspaceId);
  }

  statuses() {
    const teams = new Set(this.teams().map((row) => row.id));
    return this.world.rows.team_status.filter((row) => teams.has(row.team_id));
  }

  cycles() {
    const teams = new Set(this.teams().map((row) => row.id));
    return this.world.rows.cycle.filter((row) => teams.has(row.team_id));
  }

  issues() {
    const projects = new Set(this.projects().map((row) => row.id));
    return this.world.rows.issue.filter((row) => projects.has(row.project_id));
  }

  labels() {
    return this.world.rows.label.filter((row) => row.workspace_id === this.workspaceId);
  }

  initiative() {
    return this.rng.maybePick(this.world.rows.initiative.filter((row) => row.workspace_id === this.workspaceId));
  }

  reports() {
    return this.world.rows.initiative_update.filter((row) => row.workspace_id === this.workspaceId);
  }

  /** A row of a project the person can see (nine times in ten), else any such row of the workspace. */
  inProjectFor<T extends { workspace_id: string; project_id: string }>(userId: string, rows: readonly T[]) {
    const seen = this.sees(userId);
    const all = rows.filter((row) => row.workspace_id === this.workspaceId);
    const own = all.filter((row) => seen.has(row.project_id));
    return this.rng.maybePick(this.rng.chance(0.9) && own.length > 0 ? own : all);
  }

  date() {
    return `2027-0${this.rng.between(1, 9)}-1${this.rng.between(0, 9)}`;
  }

  sees(userId: string): Set<string> {
    let seen = this.visible.get(userId);
    if (!seen) {
      seen = visibleProjectIds(this.world, this.workspaceId, userId);
      this.visible.set(userId, seen);
    }
    return seen;
  }

  teamMembers(teamId: string): string[] {
    return this.world.rows.team_member.filter((row) => row.team_id === teamId).map((row) => row.user_id);
  }

  /** The documents of the workspace whose place the person sees, in the trash (`trashed`) or not. */
  documents(userId: string, trashed = false) {
    const projects = this.sees(userId);
    const teams = visibleTeamIds(this.world, this.workspaceId, userId);
    const guest = knownPeople(this.world, this.workspaceId, userId) !== null;
    return this.world.rows.document.filter(
      (row) =>
        row.workspace_id === this.workspaceId &&
        this.world.goneDocumentRowIds.has(row.id) === trashed &&
        (row.project_id !== null
          ? projects.has(row.project_id)
          : row.team_id === null
            ? !guest
            : teams.has(row.team_id)),
    );
  }

  /** A comment that is there, on a document the person sees. */
  documentComment(userId: string) {
    const seen = new Set(this.documents(userId).map((row) => row.id));
    return this.rng.maybePick(
      this.world.rows.document_comment.filter(
        (row) => seen.has(row.document_id) && !this.world.goneDocumentRowIds.has(row.id),
      ),
    );
  }

  /** Where a new or moved document goes: the workspace, a team or a project the person mostly sees. */
  documentPlace(userId: string): { team_id: string | null; project_id: string | null } {
    const roll = this.rng.int(3);
    if (roll === 0) return { team_id: null, project_id: null };
    if (roll === 1) return { team_id: this.rng.maybePick(this.teams())?.id ?? null, project_id: null };
    return { team_id: null, project_id: this.projectFor(userId)?.id ?? null };
  }

  /** A document of the place to put one under, or none. */
  documentParent(userId: string, place: { team_id: string | null; project_id: string | null }): string | null {
    if (!this.rng.chance(0.4)) return null;
    const there = this.documents(userId).filter(
      (row) => row.team_id === place.team_id && row.project_id === place.project_id,
    );
    return this.rng.maybePick(there)?.id ?? null;
  }

  /** The issues that are not in the trash: what a client holds. */
  live() {
    return this.issues().filter((row) => !this.world.deletedIssueIds.has(row.id));
  }

  /** An issue the person can see and that is not in the trash (nine times in ten), else any issue of the workspace. */
  issueFor(userId: string) {
    const seen = this.sees(userId);
    const own = this.live().filter((row) => seen.has(row.project_id));
    return this.rng.maybePick(this.rng.chance(0.9) && own.length > 0 ? own : this.issues());
  }

  /** A project the person can see, mostly one that is not archived (nine times in ten), else any project. */
  projectFor(userId: string) {
    const seen = this.sees(userId);
    const own = this.projects().filter((row) => seen.has(row.id));
    const open = own.filter((row) => row.archived_at === null);
    return this.rng.maybePick(this.rng.chance(0.9) && open.length > 0 ? open : this.projects());
  }

  /** Someone who can see the project (seven times in ten), else any current member. */
  assigneeFor(projectId: string): string | undefined {
    const seeing = this.members.filter((userId) => this.sees(userId).has(projectId));
    return this.rng.maybePick(this.rng.chance(0.7) && seeing.length > 0 ? seeing : this.members);
  }

  /** An owner or admin (nine times in ten), else any member, who is refused. */
  admin(): string | undefined {
    const pool = this.rng.chance(0.3) ? this.admins : this.owners;
    return this.rng.maybePick(this.rng.chance(0.9) && pool.length > 0 ? pool : this.members);
  }

  title() {
    return `Title ${this.rng.hex(6)}`;
  }

  /** The one who owns the row (eight times in ten), if a current member; else whoever was going to send. */
  asOwner(ownerId: string, userId: string): string {
    return this.rng.chance(0.8) && this.members.includes(ownerId) ? ownerId : userId;
  }

  /** A current owner of the workspace eight times in ten, else whoever was going to send. */
  anOwner(userId: string): string {
    const owners = this.world.rows.workspace_member
      .filter((row) => row.workspace_id === this.workspaceId && row.role === 'owner' && row.removed_at === null)
      .map((row) => row.user_id);
    return this.rng.chance(0.8) ? (this.rng.maybePick(owners) ?? userId) : userId;
  }
}

const field =
  (name: string, args: (p: Planner, issueId: string) => Record<string, unknown>): Maker =>
  (p, userId) => {
    const target = p.issueFor(userId);
    return target ? { name, args: { issue_id: target.id, ...args(p, target.id) } } : null;
  };

/** A change to a dashboard there is: mostly one of the person's own, sometimes another's, which is refused. */
function dashboardChange(
  p: Planner,
  userId: string,
  name: string,
  args: (target: { charts: string[] }) => Record<string, unknown>,
) {
  const all = p.world.rows.dashboard.filter((row) => row.workspace_id === p.workspaceId);
  const target = p.rng.maybePick(all);
  if (!target) return null;
  return {
    userId: p.rng.chance(0.85) ? p.asOwner(target.user_id, userId) : userId,
    name,
    args: { dashboard_id: target.id, ...args(target) },
  };
}

const makers: readonly (readonly [weight: number, maker: Maker])[] = [
  // Joining and leaving (#715): a team they see for the first, mostly one of theirs for the second.
  [
    2,
    (p) => {
      const team = p.rng.maybePick(p.teams());
      return team ? { name: 'team.join', args: { team_id: team.id } } : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const own = p.teams().filter((row) => p.teamMembers(row.id).includes(userId));
      const team = p.rng.maybePick(p.rng.chance(0.85) && own.length > 0 ? own : p.teams());
      return team ? { name: 'team.leave', args: { team_id: team.id } } : null;
    },
  ],
  [
    9,
    (p, userId) => {
      const target = p.projectFor(userId);
      if (!target) return null;
      const { rng } = p;
      const inProject = p.issues().filter((row) => row.project_id === target.id);
      const args: Record<string, unknown> = {
        id: rng.chance(0.03) && p.issues().length > 0 ? rng.pick(p.issues()).id : rng.uuid7(),
        project_id: target.id,
        title: p.title(),
      };
      if (rng.chance(0.4)) args.status = rng.pick(STATUSES);
      if (rng.chance(0.4)) args.priority = rng.pick(PRIORITIES);
      if (rng.chance(0.4)) args.assignee_id = rng.chance(0.85) ? p.assigneeFor(target.id) : null;
      if (rng.chance(0.25)) args.label_ids = rng.sample(p.labels(), rng.between(1, 2)).map((row) => row.id);
      if (rng.chance(0.2)) args.due_date = '2027-03-14';
      if (rng.chance(0.15)) args.estimate = rng.pick(ESTIMATES);
      if (rng.chance(0.2)) args.parent_id = rng.maybePick(inProject)?.id ?? null;
      return { name: 'issue.create', args };
    },
  ],
  [4, field('issue.set_title', (p) => ({ title: p.title() }))],
  // The life of an issue (#697): deleted and restored, archived and unarchived. Restore mostly names one in the trash,
  // and unarchive one that is archived.
  [3, field('issue.delete', () => ({}))],
  [
    4,
    (p, userId) => {
      const seen = p.sees(userId);
      const trashed = p.issues().filter((row) => p.world.deletedIssueIds.has(row.id) && seen.has(row.project_id));
      const target = p.rng.chance(0.9) && trashed.length > 0 ? p.rng.pick(trashed) : p.issueFor(userId);
      return target ? { name: 'issue.restore', args: { issue_id: target.id } } : null;
    },
  ],
  [3, field('issue.archive', () => ({}))],
  [
    2,
    (p, userId) => {
      const seen = p.sees(userId);
      const archived = p.issues().filter((row) => row.archived_at !== null && seen.has(row.project_id));
      const target = p.rng.chance(0.85) && archived.length > 0 ? p.rng.pick(archived) : p.issueFor(userId);
      return target ? { name: 'issue.unarchive', args: { issue_id: target.id } } : null;
    },
  ],
  [
    4,
    field('issue.set_description', (p, issueId) => {
      const issue = p.world.rows.issue.find((row) => row.id === issueId);
      const stale = p.rng.chance(0.2);
      return {
        description: `Description ${p.rng.hex(6)}`,
        base_version: (issue?.description_version ?? 0) + (stale ? p.rng.between(1, 2) : 0),
      };
    }),
  ],
  [6, field('issue.set_status', (p) => ({ status: p.rng.pick(STATUSES) }))],
  // A status by id: one of the issue's team, or of another, which falls back to the category.
  [
    3,
    field('issue.set_status', (p) => ({ status: p.rng.pick(STATUSES), status_id: p.rng.maybePick(p.statuses())?.id })),
  ],
  [4, field('issue.set_priority', (p) => ({ priority: p.rng.pick(PRIORITIES) }))],
  // Out of the triage queue for a while, or back in it: an issue not in triage is left as it is.
  [3, field('issue.snooze', (p) => ({ until: p.rng.chance(0.3) ? null : '2027-03-14T09:00:00.000Z' }))],
  [
    3,
    field('issue.mark_duplicate', (p, issueId) => ({
      duplicate_of_id: p.rng.maybePick(p.issues().filter((row) => row.id !== issueId))?.id ?? issueId,
    })),
  ],
  [
    5,
    field('issue.set_assignee', (p, issueId) => {
      const issue = p.world.rows.issue.find((row) => row.id === issueId);
      const assignee = p.rng.chance(0.2) || !issue ? null : p.assigneeFor(issue.project_id);
      return { assignee_id: assignee ?? null };
    }),
  ],
  [4, field('issue.add_label', (p) => ({ label_id: p.rng.pick(p.labels()).id }))],
  [
    3,
    field('issue.remove_label', (p, issueId) => {
      const own = p.world.rows.issue_label.filter((row) => row.issue_id === issueId);
      return { label_id: p.rng.chance(0.8) && own.length > 0 ? p.rng.pick(own).label_id : p.rng.pick(p.labels()).id };
    }),
  ],
  // On a team without estimates, or off its scale, `validation_failed`.
  [5, field('issue.set_estimate', (p) => ({ estimate: p.rng.chance(0.2) ? null : p.rng.pick(ESTIMATES) }))],
  [
    2,
    field('issue.set_due_date', (p) => ({
      due_date: p.rng.chance(0.3) ? null : `2027-0${p.rng.between(1, 9)}-1${p.rng.between(0, 9)}`,
    })),
  ],
  [
    3,
    field('issue.set_parent', (p, issueId) => {
      const issue = p.world.rows.issue.find((row) => row.id === issueId);
      const siblings = p.issues().filter((row) => row.project_id === issue?.project_id && row.id !== issueId);
      const other = p.issues().filter((row) => row.id !== issueId);
      const parent = p.rng.chance(0.2)
        ? null
        : p.rng.maybePick(p.rng.chance(0.8) && siblings.length > 0 ? siblings : other);
      return { parent_id: parent?.id ?? null };
    }),
  ],
  // Relations (#424): add between two issues (a person can see both nine times in ten), remove an existing one (mostly).
  [
    4,
    (p, userId) => {
      const first = p.issueFor(userId);
      const second = p.issueFor(userId);
      if (!first || !second) return null;
      // Sometimes the same issue twice: refused as `validation_failed`.
      return {
        name: 'issue_relation.add',
        args: { issue_id: first.id, related_issue_id: second.id, type: p.rng.pick(RELATION_TYPES) },
      };
    },
  ],
  [
    2,
    (p, userId) => {
      const existing = p.world.rows.issue_relation;
      const row = p.rng.maybePick(existing);
      if (row && p.rng.chance(0.85)) {
        // Either order for `related`: both name the one row.
        const swap = row.type === 'related' && p.rng.chance(0.5);
        return {
          name: 'issue_relation.remove',
          args: {
            issue_id: swap ? row.related_issue_id : row.issue_id,
            related_issue_id: swap ? row.issue_id : row.related_issue_id,
            type: row.type,
          },
        };
      }
      const first = p.issueFor(userId);
      const second = p.issueFor(userId);
      return first && second
        ? {
            name: 'issue_relation.remove',
            args: { issue_id: first.id, related_issue_id: second.id, type: p.rng.pick(RELATION_TYPES) },
          }
        : null;
    },
  ],
  [
    4,
    field('issue.set_cycle', (p, issueId) => {
      const issue = p.world.rows.issue.find((row) => row.id === issueId);
      const teamId = p.world.rows.project.find((row) => row.id === issue?.project_id)?.team_id;
      const ofTeam = p.world.rows.cycle.filter((row) => row.team_id === teamId);
      const elsewhere = p.world.rows.cycle.filter((row) => row.team_id !== teamId);
      // Mostly a cycle of the issue's team; some clears, some a cycle of another team (invalid_cycle or not_found).
      const cycle = p.rng.chance(0.15)
        ? null
        : p.rng.maybePick(p.rng.chance(0.85) && ofTeam.length > 0 ? ofTeam : elsewhere.length > 0 ? elsewhere : ofTeam);
      return { cycle_id: cycle?.id ?? null };
    }),
  ],
  [
    5,
    (p, userId) => {
      const target = p.issueFor(userId);
      const to = p.projectFor(userId);
      return target && to ? { name: 'issue.move', args: { issue_id: target.id, project_id: to.id } } : null;
    },
  ],
  [
    5,
    (p, userId) => {
      const target = p.issueFor(userId);
      return target
        ? { name: 'comment.create', args: { id: p.rng.uuid7(), issue_id: target.id, body: `Comment ${p.rng.hex(6)}` } }
        : null;
    },
  ],
  [
    3,
    (p, userId) => {
      const comments = p.world.rows.comment.filter((row) => p.live().some((issue) => issue.id === row.issue_id));
      const own = comments.filter((row) => row.author_id === userId);
      const target = p.rng.maybePick(p.rng.chance(0.7) && own.length > 0 ? own : comments);
      return target
        ? {
            userId: p.asOwner(target.author_id, userId),
            name: 'comment.edit',
            args: { comment_id: target.id, body: `Edited ${p.rng.hex(6)}` },
          }
        : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const comments = p.world.rows.comment.filter((row) => p.live().some((issue) => issue.id === row.issue_id));
      const own = comments.filter((row) => row.author_id === userId);
      const target = p.rng.maybePick(p.rng.chance(0.7) && own.length > 0 ? own : comments);
      return target ? { name: 'comment.delete', args: { comment_id: target.id } } : null;
    },
  ],
  // Replies, resolving and reactions (#695). A reply goes to a thread's first comment, now and then to a reply, which
  // the server refuses.
  [
    3,
    (p) => {
      const comments = p.world.rows.comment.filter((row) => p.issues().some((issue) => issue.id === row.issue_id));
      const target = p.rng.maybePick(comments);
      if (!target) return null;
      const parent_id = p.rng.chance(0.9) ? (target.parent_id ?? target.id) : target.id;
      return {
        name: 'comment.create',
        args: { id: p.rng.uuid7(), issue_id: target.issue_id, body: `Reply ${p.rng.hex(6)}`, parent_id },
      };
    },
  ],
  [
    2,
    (p) => {
      const comments = p.world.rows.comment.filter((row) => p.live().some((issue) => issue.id === row.issue_id));
      const target = p.rng.maybePick(comments.filter((row) => row.parent_id === null));
      return target
        ? { name: 'comment.set_resolved', args: { comment_id: target.id, resolved: p.rng.chance(0.7) } }
        : null;
    },
  ],
  [
    6,
    (p) => {
      const target = p.rng.maybePick(p.issues());
      if (!target) return null;
      const comment = p.rng.maybePick(p.world.rows.comment.filter((row) => row.issue_id === target.id));
      const comment_id = comment && p.rng.chance(0.6) ? comment.id : null;
      return {
        name: 'reaction.add',
        args: { id: p.rng.uuid7(), issue_id: target.id, comment_id, emoji: p.rng.pick(['👍', '🎉'] as const) },
      };
    },
  ],
  [
    5,
    (p, userId) => {
      const reactions = p.world.rows.reaction.filter((row) => p.issues().some((issue) => issue.id === row.issue_id));
      const own = reactions.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(p.rng.chance(0.8) && own.length > 0 ? own : reactions);
      // With no reaction to take off, one that is not there: a no-op.
      const bare = p.rng.maybePick(p.issues());
      if (!target) return bare ? { name: 'reaction.remove', args: { issue_id: bare.id, emoji: '👍' } } : null;
      const { issue_id, comment_id, emoji } = target;
      return { name: 'reaction.remove', args: { issue_id, comment_id, emoji } };
    },
  ],
  [
    2,
    (p) => {
      const groups = p.labels().filter((row) => row.is_group);
      const args: Record<string, unknown> = {
        id: p.rng.uuid7(),
        name: p.rng.chance(0.6) ? p.rng.pick(LABEL_NAMES) : `L ${p.rng.hex(4)}`,
        color: p.rng.pick(COLORS),
      };
      if (p.rng.chance(0.15)) args.is_group = true;
      else if (p.rng.chance(0.3)) args.parent_id = p.rng.maybePick(groups)?.id ?? null;
      return { name: 'label.create', args };
    },
  ],
  [
    3,
    (p) => {
      const target = p.rng.maybePick(p.labels());
      if (!target) return null;
      const groups = p.labels().filter((row) => row.is_group);
      const args: Record<string, unknown> = { label_id: target.id };
      if (p.rng.chance(0.3)) args.name = `L ${p.rng.hex(4)}`;
      if (p.rng.chance(0.3)) args.color = p.rng.pick(COLORS);
      if (p.rng.chance(0.3)) args.description = `About ${p.rng.hex(3)}`;
      if (p.rng.chance(0.5) || Object.keys(args).length === 1) {
        args.parent_id = p.rng.chance(0.3) ? null : (p.rng.maybePick(groups)?.id ?? null);
      }
      return { name: 'label.update', args };
    },
  ],
  [
    3,
    (p, userId) => {
      // Not the last few: the other label mutations need something to work on.
      const target = p.labels().length > 3 ? p.rng.maybePick(p.labels()) : undefined;
      return target ? { userId: p.anOwner(userId), name: 'label.delete', args: { label_id: target.id } } : null;
    },
  ],
  [
    4,
    (p, userId) => {
      const plain = p.labels().filter((row) => !row.is_group);
      const source = plain.length > 2 ? p.rng.maybePick(plain) : undefined;
      const into = source ? p.rng.maybePick(plain.filter((row) => row.id !== source.id)) : undefined;
      return source && into
        ? {
            userId: p.anOwner(userId),
            name: 'label.merge',
            args: { label_id: source.id, into_label_id: into.id },
          }
        : null;
    },
  ],
  // The "new" marker (#196): the server answers `unknown_mutation` until it has handlers, then these run for real.
  [
    2,
    (p, userId) => {
      const marked = p.world.rows.assignment_marker.filter((row) => row.user_id === userId).map((row) => row.issue_id);
      const issueId = p.rng.maybePick(
        marked.length > 0 && p.rng.chance(0.8) ? marked : p.issues().map((row) => row.id),
      );
      return issueId ? { name: 'assignment.mark_seen', args: { issue_id: issueId } } : null;
    },
  ],
  [2, () => ({ name: 'assignment.mark_all_seen', args: {} })],
  // Notifications (#431): mostly the person's own, sometimes another's (not_found) or one that does not exist.
  [
    8,
    (p, userId) => {
      const all = p.world.rows.notification;
      const own = all.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(p.rng.chance(0.85) && own.length > 0 ? own : all);
      const name = p.rng.pick(['notification.mark_read', 'notification.mark_unread'] as const);
      return { name, args: { notification_id: target?.id ?? p.rng.uuid7() } };
    },
  ],
  [2, () => ({ name: 'notification.mark_all_read', args: {} })],
  // Snooze, delete and reminders (#704): mostly the person's own rows, as above.
  [
    3,
    (p, userId) => {
      const own = p.world.rows.notification.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(own);
      const until = p.rng.chance(0.3) ? null : p.rng.pick(['2001-01-01T09:00:00.000Z', '2099-01-01T09:00:00.000Z']);
      return target ? { name: 'notification.snooze', args: { notification_id: target.id, until } } : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const own = p.world.rows.notification.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(own);
      return { name: 'notification.delete', args: { notification_id: target?.id ?? p.rng.uuid7() } };
    },
  ],
  [
    1,
    (p) => ({
      name: 'notification.delete_all',
      args: { read_only: p.rng.chance(0.6), before: '2099-01-01T00:00:00.000Z' },
    }),
  ],
  [
    2,
    (p, userId) => {
      const own = p.world.rows.notification.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(own);
      const archived = p.rng.chance(0.7);
      return { name: 'notification.set_archived', args: { notification_id: target?.id ?? p.rng.uuid7(), archived } };
    },
  ],
  [
    1,
    (p) => ({
      name: 'notification.archive_all',
      args: { read_only: p.rng.chance(0.6), before: '2099-01-01T00:00:00.000Z' },
    }),
  ],
  [
    3,
    (p, userId) => {
      const target = p.issueFor(userId);
      const remindAt = p.rng.chance(0.3) ? null : p.rng.pick(['2099-01-01T09:00:00.000Z', '2099-06-01T09:00:00.000Z']);
      return target ? { name: 'issue.set_reminder', args: { issue_id: target.id, remind_at: remindAt } } : null;
    },
  ],
  [
    3,
    (p, userId) => {
      const target = p.issueFor(userId);
      const name = p.rng.pick(['issue.subscribe', 'issue.unsubscribe'] as const);
      return target ? { name, args: { issue_id: target.id } } : null;
    },
  ],
  [
    2,
    (p) => {
      const args: Record<string, unknown> = { type: p.rng.pick(NOTIFICATION_TYPES) };
      if (p.rng.chance(0.6)) args.in_app = p.rng.chance(0.5);
      if (p.rng.chance(0.6) || args.in_app === undefined) args.email = p.rng.chance(0.5);
      return { name: 'notification_preference.set', args };
    },
  ],
  [
    2,
    (p) => ({
      name: 'preference.set_group_collapsed',
      args: { status: p.rng.pick(STATUSES), collapsed: p.rng.chance(0.5) },
    }),
  ],
  // Favorites (#699): add what the person sees (mostly), then remove and reorder what is there.
  [
    3,
    (p, userId) => {
      const { rng } = p;
      const kind = rng.pick(['issue', 'project', 'view', 'cycle', 'initiative'] as const);
      const target =
        kind === 'issue'
          ? p.issueFor(userId)
          : kind === 'project'
            ? p.projectFor(userId)
            : kind === 'initiative'
              ? p.initiative()
              : rng.maybePick<{ id: string }>(kind === 'view' ? p.world.rows.saved_view : p.world.rows.cycle);
      return target ? { name: 'favorite.add', args: { kind, target_id: target.id } } : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const own = p.world.rows.favorite.filter((row) => row.user_id === userId && row.workspace_id === p.workspaceId);
      const row = p.rng.maybePick(own);
      return row ? { name: 'favorite.remove', args: { kind: row.kind, target_id: row.target_id } } : null;
    },
  ],
  [
    3,
    (p, userId) => {
      const own = p.world.rows.favorite.filter((row) => row.user_id === userId && row.workspace_id === p.workspaceId);
      const row = p.rng.maybePick(own);
      if (!row) return null;
      const before = p.rng.chance(0.2) ? null : (p.rng.maybePick(own)?.target_id ?? null);
      return { name: 'favorite.move', args: { kind: row.kind, target_id: row.target_id, before_target_id: before } };
    },
  ],
  [1, (p) => ({ name: 'user.set_name', args: { name: `Person ${p.rng.hex(4)}` } })],
  [
    9,
    (p, userId) => {
      const { rng } = p;
      const scope = rng.pick(['my_issues', 'project', 'team'] as const);
      const base = {
        id: rng.uuid7(),
        name: `View ${rng.hex(4)}`,
        filters: rng.chance(0.5) ? { status: [rng.pick(STATUSES)] } : {},
        layout: rng.pick(['list', 'board'] as const),
        scope,
      };
      if (scope === 'project')
        return { name: 'saved_view.create', args: { ...base, project_id: p.projectFor(userId)?.id } };
      if (scope === 'team')
        return { name: 'saved_view.create', args: { ...base, team_id: rng.maybePick(p.teams())?.id } };
      return { name: 'saved_view.create', args: base };
    },
  ],
  [
    14,
    (p, userId) => {
      const views = p.world.rows.saved_view.filter((row) => row.workspace_id === p.workspaceId);
      const own = views.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(p.rng.chance(0.85) && own.length > 0 ? own : views);
      if (!target) return null;
      const args: Record<string, unknown> = { saved_view_id: target.id };
      if (p.rng.chance(0.5)) args.name = `Renamed ${p.rng.hex(4)}`;
      if (p.rng.chance(0.4)) args.layout = p.rng.pick(['list', 'board'] as const);
      if (p.rng.chance(0.4)) args.filters = { priority: [p.rng.pick(PRIORITIES)] };
      if (Object.keys(args).length === 1) args.name = `Renamed ${p.rng.hex(4)}`;
      return { name: 'saved_view.update', args };
    },
  ],
  [
    14,
    (p, userId) => {
      const views = p.world.rows.saved_view.filter((row) => row.workspace_id === p.workspaceId);
      const own = views.filter((row) => row.user_id === userId);
      const target = p.rng.maybePick(p.rng.chance(0.85) && own.length > 0 ? own : views);
      return target ? { name: 'saved_view.delete', args: { saved_view_id: target.id } } : null;
    },
  ],
  // Display options (#694): set, or cleared with `null`. Now and then on another person's view, which is refused.
  [
    12,
    (p, userId) => {
      const views = p.world.rows.saved_view.filter((row) => row.workspace_id === p.workspaceId);
      const own = views.filter((row) => row.user_id === userId);
      // Without a view of their own, mostly something else: another's is `not_found`.
      const target = p.rng.maybePick(p.rng.chance(0.9) ? own : views);
      if (!target) return null;
      const display = p.rng.chance(0.2)
        ? null
        : {
            ...DEFAULT_DISPLAY_OPTIONS,
            group_by: p.rng.pick(DISPLAY_GROUPINGS),
            order_by: p.rng.pick(DISPLAY_ORDERINGS),
            reverse: p.rng.chance(0.5),
          };
      return { name: 'saved_view.set_display', args: { saved_view_id: target.id, display } };
    },
  ],
  // Sharing (#444): mostly with the view's own team, sometimes with another or none, so refusals are planned too.
  [
    9,
    (p, userId) => {
      const views = p.world.rows.saved_view.filter((row) => row.workspace_id === p.workspaceId);
      const own = views.filter((row) => row.user_id === userId);
      // Mostly one with a team of its own to share with: a my_issues view has none.
      const homed = own.filter((row) => row.scope !== 'my_issues');
      const target = p.rng.maybePick(
        p.rng.chance(0.8) && homed.length > 0 ? homed : p.rng.chance(0.5) && own.length > 0 ? own : views,
      );
      if (!target) return null;
      const projectTeam = p.world.rows.project.find((row) => row.id === target.project_id)?.team_id;
      const home = target.scope === 'team' ? target.team_id : projectTeam;
      const team = p.rng.chance(0.85) ? home : p.rng.maybePick(p.teams())?.id;
      return {
        userId: p.asOwner(target.user_id, userId),
        name: 'saved_view.set_sharing',
        args: { saved_view_id: target.id, team_id: p.rng.chance(0.3) ? null : (team ?? null) },
      };
    },
  ],
  // Dashboards (#777): made, changed, shared with any team and deleted, mostly by their creator.
  [
    9,
    (p) => ({
      name: 'dashboard.create',
      args: { id: p.rng.uuid7(), name: `Dashboard ${p.rng.hex(4)}`, charts: p.rng.chance(0.5) ? [''] : [] },
    }),
  ],
  [6, (p, userId) => dashboardChange(p, userId, 'dashboard.rename', () => ({ name: `Renamed ${p.rng.hex(4)}` }))],
  [
    9,
    (p, userId) =>
      dashboardChange(p, userId, 'dashboard.add_chart', () => ({
        chart: `measure=age&slice=${p.rng.pick(['status', 'team', 'priority'] as const)}`,
      })),
  ],
  [
    9,
    (p, userId) =>
      dashboardChange(p, userId, 'dashboard.remove_chart', (target) => ({
        chart: p.rng.maybePick(target.charts.map((chart) => ({ chart })))?.chart ?? '',
      })),
  ],
  [
    9,
    (p, userId) =>
      dashboardChange(p, userId, 'dashboard.set_sharing', () => ({
        team_id: p.rng.chance(0.3) ? null : (p.rng.maybePick(p.teams())?.id ?? null),
      })),
  ],
  [6, (p, userId) => dashboardChange(p, userId, 'dashboard.delete', () => ({}))],
  // Project overview, milestones and updates (#696).
  [
    2,
    (p, userId) => {
      const target = p.projectFor(userId);
      if (!target) return null;
      const { rng } = p;
      const args: Record<string, unknown> = { project_id: target.id };
      if (rng.chance(0.4)) args.description = `About ${rng.hex(6)}`;
      if (rng.chance(0.3)) args.icon = rng.chance(0.8) ? rng.pick(PROJECT_ICONS) : null;
      if (rng.chance(0.3)) args.color = rng.chance(0.8) ? rng.pick(COLORS) : null;
      if (rng.chance(0.3)) args.status = rng.pick(PROJECT_STATUSES);
      if (rng.chance(0.3)) args.priority = rng.pick(PRIORITIES);
      if (rng.chance(0.4)) args.lead_id = rng.chance(0.8) ? (p.assigneeFor(target.id) ?? null) : null;
      // Sometimes a target before the start: refused as `validation_failed`.
      if (rng.chance(0.3)) args.start_date = rng.chance(0.8) ? p.date() : null;
      if (rng.chance(0.3)) args.target_date = rng.chance(0.8) ? p.date() : null;
      if (Object.keys(args).length === 1) args.status = rng.pick(PROJECT_STATUSES);
      return { name: 'project.set_overview', args };
    },
  ],
  [
    3,
    (p, userId) => {
      const target = p.projectFor(userId);
      if (!target) return null;
      const args: Record<string, unknown> = { id: p.rng.uuid7(), project_id: target.id, name: `M ${p.rng.hex(4)}` };
      if (p.rng.chance(0.5)) args.target_date = p.date();
      return { name: 'milestone.create', args };
    },
  ],
  [
    4,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.milestone);
      if (!target) return null;
      const args: Record<string, unknown> = { milestone_id: target.id };
      if (p.rng.chance(0.6)) args.name = `M ${p.rng.hex(4)}`;
      if (p.rng.chance(0.4) || args.name === undefined) args.target_date = p.rng.chance(0.8) ? p.date() : null;
      return { name: 'milestone.update', args };
    },
  ],
  [
    3,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.milestone);
      return target ? { name: 'milestone.delete', args: { milestone_id: target.id } } : null;
    },
  ],
  [
    3,
    field('issue.set_milestone', (p, issueId) => {
      const issue = p.world.rows.issue.find((row) => row.id === issueId);
      const ofProject = p.world.rows.milestone.filter((row) => row.project_id === issue?.project_id);
      // Mostly a milestone of the issue's project; some clears, some one of another project (not_found).
      const picked = p.rng.chance(0.15)
        ? null
        : p.rng.maybePick(p.rng.chance(0.85) && ofProject.length > 0 ? ofProject : p.world.rows.milestone);
      return { milestone_id: picked?.id ?? null };
    }),
  ],
  [
    3,
    (p, userId) => {
      const target = p.projectFor(userId);
      return target
        ? {
            name: 'project_update.create',
            args: { id: p.rng.uuid7(), project_id: target.id, health: p.rng.pick(HEALTH), body: `U ${p.rng.hex(6)}` },
          }
        : null;
    },
  ],
  [
    4,
    (p, userId) => {
      // Mostly the person's own: only the author edits one.
      const own = p.world.rows.project_update.filter((row) => row.author_id === userId);
      const target = p.inProjectFor(userId, p.rng.chance(0.8) && own.length > 0 ? own : p.world.rows.project_update);
      if (!target) return null;
      return {
        name: 'project_update.edit',
        args: { project_update_id: target.id, health: p.rng.pick(HEALTH), body: `Edited ${p.rng.hex(6)}` },
      };
    },
  ],
  [
    5,
    (p, userId) => {
      // Mostly the person's own: another's is for owners.
      const own = p.world.rows.project_update.filter((row) => row.author_id === userId);
      const target = p.inProjectFor(userId, p.rng.chance(0.8) && own.length > 0 ? own : p.world.rows.project_update);
      return target ? { name: 'project_update.delete', args: { project_update_id: target.id } } : null;
    },
  ],
  // Initiatives (#709): the initiative is everyone's, each link is its project's.
  [
    2,
    (p, userId) => ({
      name: 'initiative.create',
      args: {
        id: p.rng.uuid7(),
        name: `Initiative ${p.rng.hex(6)}`,
        ...(p.rng.chance(0.5) && { owner_id: p.rng.maybePick(p.members) ?? userId }),
        ...(p.rng.chance(0.3) && { parent_id: p.initiative()?.id ?? null }),
      },
    }),
  ],
  [
    2,
    (p, userId) => {
      const target = p.initiative();
      return target
        ? {
            name: 'initiative.update',
            args: {
              initiative_id: target.id,
              name: `Initiative ${p.rng.hex(6)}`,
              status: p.rng.pick(['planned', 'active', 'completed'] as const),
              owner_id: p.rng.chance(0.5) ? null : (p.rng.maybePick(p.members) ?? userId),
              ...(p.rng.chance(0.4) && { parent_id: p.rng.chance(0.3) ? null : (p.initiative()?.id ?? null) }),
            },
          }
        : null;
    },
  ],
  [
    2,
    (p) => {
      const target = p.initiative();
      return target ? { name: 'initiative.subscribe', args: { initiative_id: target.id } } : null;
    },
  ],
  [
    2,
    (p) => {
      const target = p.initiative();
      return target ? { name: 'initiative.unsubscribe', args: { initiative_id: target.id } } : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const target = p.initiative();
      return target
        ? {
            userId: p.asOwner(target.creator_id, userId),
            name: 'initiative.delete',
            args: { initiative_id: target.id },
          }
        : null;
    },
  ],
  [
    5,
    (p, userId) => {
      const target = p.initiative();
      const project = p.projectFor(userId);
      return target && project
        ? { name: 'initiative.add_project', args: { initiative_id: target.id, project_id: project.id } }
        : null;
    },
  ],
  [
    3,
    (p, userId) => {
      const link = p.inProjectFor(userId, p.world.rows.initiative_project);
      return link
        ? {
            name: 'initiative.remove_project',
            args: { initiative_id: link.initiative_id, project_id: link.project_id },
          }
        : null;
    },
  ],
  [
    2,
    (p) => {
      const target = p.initiative();
      return target
        ? {
            name: 'initiative_update.create',
            args: {
              id: p.rng.uuid7(),
              initiative_id: target.id,
              health: p.rng.pick(HEALTH),
              body: `I ${p.rng.hex(6)}`,
            },
          }
        : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const target = p.rng.maybePick(p.reports());
      return target
        ? {
            userId: p.asOwner(target.author_id, userId),
            name: 'initiative_update.edit',
            args: { initiative_update_id: target.id, health: p.rng.pick(HEALTH), body: `Edited ${p.rng.hex(6)}` },
          }
        : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const target = p.rng.maybePick(p.reports());
      return target
        ? {
            userId: p.asOwner(target.author_id, userId),
            name: 'initiative_update.delete',
            args: { initiative_update_id: target.id },
          }
        : null;
    },
  ],
  // Comments and reactions on project updates (#775).
  [
    3,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.project_update);
      return target
        ? {
            name: 'project_update_comment.create',
            args: { id: p.rng.uuid7(), project_update_id: target.id, body: `C ${p.rng.hex(6)}` },
          }
        : null;
    },
  ],
  [
    4,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.project_update_comment);
      return target
        ? {
            // Only the author edits one.
            userId: p.asOwner(target.author_id, userId),
            name: 'project_update_comment.edit',
            args: { comment_id: target.id, body: `Edited ${p.rng.hex(6)}` },
          }
        : null;
    },
  ],
  [
    2,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.project_update_comment);
      return target
        ? {
            userId: p.asOwner(target.author_id, userId),
            name: 'project_update_comment.delete',
            args: { comment_id: target.id },
          }
        : null;
    },
  ],
  [
    5,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.project_update);
      if (!target) return null;
      const comment = p.rng.maybePick(
        p.world.rows.project_update_comment.filter((row) => row.project_update_id === target.id),
      );
      return {
        name: 'project_update_reaction.add',
        args: {
          id: p.rng.uuid7(),
          project_update_id: target.id,
          comment_id: comment && p.rng.chance(0.6) ? comment.id : null,
          emoji: p.rng.pick(['👍', '🎉'] as const),
        },
      };
    },
  ],
  [
    4,
    (p, userId) => {
      const target = p.inProjectFor(userId, p.world.rows.project_update_reaction);
      if (!target) return null;
      const { project_update_id, comment_id, emoji } = target;
      return {
        userId: p.asOwner(target.user_id, userId),
        name: 'project_update_reaction.remove',
        args: { project_update_id, comment_id, emoji },
      };
    },
  ],
  // Issue templates (#703): one's scope follows the project it names, so updates move rows between scopes.
  [
    4,
    (p, userId) => {
      const project = p.rng.chance(0.4) ? p.projectFor(userId) : undefined;
      const team = project ? project.team_id : p.rng.chance(0.5) ? p.rng.maybePick(p.teams())?.id : undefined;
      return {
        name: 'issue_template.create',
        args: { id: p.rng.uuid7(), team_id: team ?? null, ...templateFields(p, project?.id ?? null) },
      };
    },
  ],
  [
    4,
    (p, userId) => {
      const target = p.rng.maybePick(p.world.rows.issue_template);
      if (!target) return null;
      const project = p.rng.chance(0.5) ? p.projectFor(userId) : undefined;
      const projectId = project && project.team_id === target.team_id ? project.id : null;
      return { name: 'issue_template.update', args: { template_id: target.id, ...templateFields(p, projectId) } };
    },
  ],
  [
    2,
    (p) => {
      const target = p.rng.maybePick(p.world.rows.issue_template);
      return target ? { name: 'issue_template.delete', args: { template_id: target.id } } : null;
    },
  ],
  // Following a document and document templates (#810).
  [
    6,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      if (!target) return null;
      const name = p.rng.chance(0.6) ? 'document.subscribe' : 'document.unsubscribe';
      return { name, args: { document_id: target.id } };
    },
  ],
  [
    4,
    (p) => {
      const team = p.rng.chance(0.5) ? p.rng.maybePick(p.teams())?.id : undefined;
      return {
        name: 'document_template.create',
        args: { id: p.rng.uuid7(), team_id: team ?? null, ...documentTemplateFields(p) },
      };
    },
  ],
  [
    10,
    (p, userId) => {
      const target = p.rng.maybePick(p.world.rows.document_template);
      if (!target) return null;
      return {
        // A workspace template is the admins' to change.
        userId: target.team_id === null ? (p.rng.maybePick(p.admins) ?? userId) : userId,
        name: 'document_template.update',
        args: { template_id: target.id, ...documentTemplateFields(p) },
      };
    },
  ],
  [
    // As often as the rest of the templates' ops: there is rarely one to delete, and no run reached it on some days.
    10,
    (p, userId) => {
      const target = p.rng.maybePick(p.world.rows.document_template);
      if (!target) return null;
      return {
        userId: target.team_id === null ? (p.rng.maybePick(p.admins) ?? userId) : userId,
        name: 'document_template.delete',
        args: { template_id: target.id },
      };
    },
  ],
  // Documents (#710): their scope follows their place, and a move takes the tree and its comments along.
  [
    9,
    (p, userId) => {
      const place = p.documentPlace(userId);
      return {
        name: 'document.create',
        args: {
          id: p.rng.uuid7(),
          title: `Doc ${p.rng.hex(4)}`,
          content: `Text ${p.rng.hex(6)}`,
          ...place,
          parent_id: p.documentParent(userId, place),
        },
      };
    },
  ],
  [
    4,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      if (!target) return null;
      const base = p.rng.chance(0.85) ? target.title : 'another title';
      return {
        name: 'document.set_title',
        args: { document_id: target.id, title: `Doc ${p.rng.hex(4)}`, base_title: base },
      };
    },
  ],
  [
    6,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      if (!target) return null;
      const base = target.content_version + (p.rng.chance(0.85) ? 0 : 1);
      return {
        name: 'document.set_content',
        args: { document_id: target.id, content: `Text ${p.rng.hex(6)}`, base_version: base },
      };
    },
  ],
  [
    12,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      if (!target) return null;
      const place = p.rng.chance(0.5)
        ? { team_id: target.team_id, project_id: target.project_id }
        : p.documentPlace(userId);
      return {
        name: 'document.move',
        args: { document_id: target.id, ...place, parent_id: p.documentParent(userId, place) },
      };
    },
  ],
  [
    5,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      return target ? { name: 'document.delete', args: { document_id: target.id } } : null;
    },
  ],
  [
    6,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      if (!target) return null;
      return {
        name: 'document.set_appearance',
        args: {
          document_id: target.id,
          icon: p.rng.pick([null, 'rocket', 'bug']),
          color: p.rng.pick([null, 'red', 'blue']),
        },
      };
    },
  ],
  [
    7,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      return target
        ? {
            name: 'document.react',
            args: { document_id: target.id, emoji: p.rng.pick(['👍', '🎉']), reacted: p.rng.chance(0.7) },
          }
        : null;
    },
  ],
  [
    8,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId, true));
      return target ? { name: 'document.restore', args: { document_id: target.id } } : null;
    },
  ],
  [
    10,
    (p, userId) => {
      const target = p.rng.maybePick(p.documents(userId));
      if (!target) return null;
      const roots = p.world.rows.document_comment.filter(
        (row) => row.document_id === target.id && row.parent_id === null && !p.world.goneDocumentRowIds.has(row.id),
      );
      const parent = p.rng.chance(0.3) ? p.rng.maybePick(roots)?.id : undefined;
      // Sometimes with a mention, of anyone: one who can't see the document hears nothing (#810).
      const someone = p.rng.chance(0.4) ? p.rng.maybePick(p.world.rows.workspace_member)?.user_id : undefined;
      const body = `C ${p.rng.hex(5)}${someone ? ` ${formatMention('them', someone)}` : ''}`;
      return {
        name: 'document_comment.create',
        args: { id: p.rng.uuid7(), document_id: target.id, body, parent_id: parent ?? null },
      };
    },
  ],
  [
    14,
    (p, userId) => {
      const target = p.documentComment(userId);
      return target
        ? {
            userId: p.asOwner(target.author_id, userId),
            name: 'document_comment.edit',
            args: { document_comment_id: target.id, body: `E ${p.rng.hex(5)}` },
          }
        : null;
    },
  ],
  [
    9,
    (p, userId) => {
      const target = p.documentComment(userId);
      return target
        ? {
            userId: p.asOwner(target.author_id, userId),
            name: 'document_comment.delete',
            args: { document_comment_id: target.id },
          }
        : null;
    },
  ],
  [
    6,
    (p, userId) => {
      const target = p.documentComment(userId);
      return target
        ? {
            name: 'document_comment.set_resolved',
            args: { document_comment_id: target.id, resolved: p.rng.chance(0.7) },
          }
        : null;
    },
  ],
  [
    7,
    (p, userId) => {
      const target = p.documentComment(userId);
      return target
        ? {
            name: 'document_comment.react',
            args: { document_comment_id: target.id, emoji: p.rng.pick(['👍', '🎉']), reacted: p.rng.chance(0.7) },
          }
        : null;
    },
  ],
];

/** Everything a person edits of a template; a schedule only with a project. */
function templateFields(p: Planner, projectId: string | null) {
  return {
    name: `Template ${p.rng.hex(4)}`,
    title: '',
    description: '',
    status: null,
    priority: null,
    assignee_id: null,
    label_ids: [],
    project_id: projectId,
    due_in_days: null,
    estimate: null,
    sub_issues: [],
    repeat: projectId !== null && p.rng.chance(0.3) ? { unit: 'week', every: 1, from: '2030-01-01' } : null,
  };
}

/** Owner-only mutations: planned for an owner nine times in ten. */
const adminMakers: readonly (readonly [weight: number, maker: Maker])[] = [
  [
    3,
    (p) => {
      const team = p.rng.maybePick(p.teams());
      if (!team) return null;
      const priv = p.rng.chance(0.5);
      const args: Record<string, unknown> = {
        id: p.rng.uuid7(),
        team_id: team.id,
        name: `Project ${p.rng.hex(4)}`,
        prefix: p.rng.letters(p.rng.between(2, 5)),
        access: priv ? 'private' : 'public',
      };
      if (priv && p.rng.chance(0.7)) {
        const pool = p.rng.chance(0.85) ? p.teamMembers(team.id) : p.members;
        args.member_ids = p.rng.subset(pool, 0.5);
      }
      return { name: 'project.create', args };
    },
  ],
  [
    1,
    (p) => ({
      name: 'project.rename',
      args: { project_id: p.rng.pick(p.projects()).id, name: `Renamed ${p.rng.hex(4)}` },
    }),
  ],
  [
    3,
    (p) => {
      const triage = new Set(p.teams().map((row) => row.default_project_id));
      const candidates = p.projects().filter((row) => p.rng.chance(0.15) || !triage.has(row.id));
      const target = p.rng.maybePick(candidates);
      if (!target) return null;
      if (p.rng.chance(0.5)) return { name: 'project.set_access', args: { project_id: target.id, access: 'public' } };
      const pool = p.rng.chance(0.85) ? p.teamMembers(target.team_id) : p.members;
      return {
        name: 'project.set_access',
        args: { project_id: target.id, access: 'private', member_ids: p.rng.subset(pool, 0.5) },
      };
    },
  ],
  [
    1,
    (p) => {
      const target = p.rng.maybePick(p.projects());
      return target ? { name: 'project.archive', args: { project_id: target.id } } : null;
    },
  ],
  [
    2,
    (p) => {
      const archived = p.projects().filter((row) => row.archived_at !== null || p.rng.chance(0.05));
      const target = p.rng.maybePick(archived);
      return target ? { name: 'project.unarchive', args: { project_id: target.id } } : null;
    },
  ],
  [
    3,
    (p) => {
      const target = p.rng.maybePick(p.projects().filter((row) => row.access === 'private' || p.rng.chance(0.1)));
      const userId = p.rng.maybePick(target ? (p.rng.chance(0.85) ? p.teamMembers(target.team_id) : p.members) : []);
      return target && userId ? { name: 'project_member.add', args: { project_id: target.id, user_id: userId } } : null;
    },
  ],
  [
    3,
    (p) => {
      const target = p.rng.maybePick(p.world.rows.project_member);
      const wanted = target && p.projects().some((row) => row.id === target.project_id);
      return wanted
        ? { name: 'project_member.remove', args: { project_id: target.project_id, user_id: target.user_id } }
        : null;
    },
  ],
  [
    1,
    (p) => ({
      name: 'team.create',
      args: {
        id: p.rng.uuid7(),
        name: `Team ${p.rng.hex(4)}`,
        default_project: { id: p.rng.uuid7(), prefix: p.rng.letters(p.rng.between(2, 5)) },
        member_ids: p.rng.subset(p.members, 0.4),
        access: p.rng.chance(0.4) ? 'public' : 'private',
        parent_id: p.rng.chance(0.2) ? (p.rng.maybePick(p.teams())?.id ?? null) : null,
      },
    }),
  ],
  [
    4,
    (p) => {
      const team = p.rng.maybePick(p.teams());
      return team
        ? { name: 'team.set_access', args: { team_id: team.id, access: p.rng.pick(['public', 'private'] as const) } }
        : null;
    },
  ],
  [
    3,
    (p) => {
      const team = p.rng.maybePick(p.teams());
      const parent = p.rng.chance(0.7) ? p.rng.maybePick(p.teams()) : undefined;
      return team ? { name: 'team.set_parent', args: { team_id: team.id, parent_id: parent?.id ?? null } } : null;
    },
  ],
  [
    3,
    (p) => ({
      name: 'team_status.create',
      args: {
        id: p.rng.uuid7(),
        team_id: p.rng.pick(p.teams()).id,
        category: p.rng.pick(WORKFLOW_STATUSES),
        name: p.rng.chance(0.2) ? 'Todo' : `Status ${p.rng.hex(4)}`,
      },
    }),
  ],
  [
    1,
    (p) => {
      const target = p.rng.maybePick(p.statuses());
      return target ? { name: 'team_status.update', args: { id: target.id, name: `Status ${p.rng.hex(4)}` } } : null;
    },
  ],
  [
    5,
    (p, userId) => {
      // Mostly an owner, who may, or the run has too few that apply.
      if (!p.owners.includes(userId) && p.rng.chance(0.8)) return null;
      // Mostly one that can go: its category has another.
      const all = p.statuses();
      const spare = all.filter((row) =>
        all.some((other) => other.id !== row.id && other.team_id === row.team_id && other.category === row.category),
      );
      const target = p.rng.maybePick(spare.length > 0 ? spare : all);
      return target ? { name: 'team_status.delete', args: { id: target.id } } : null;
    },
  ],
  [
    1,
    (p) => {
      const target = p.rng.maybePick(p.statuses());
      if (!target) return null;
      const { team_id, category } = target;
      const ids = p.statuses().filter((row) => row.team_id === team_id && row.category === category);
      return { name: 'team_status.reorder', args: { team_id, category, ids: ids.map((row) => row.id).reverse() } };
    },
  ],
  [1, (p) => ({ name: 'team.rename', args: { team_id: p.rng.pick(p.teams()).id, name: `Team ${p.rng.hex(4)}` } })],
  [2, (p) => ({ name: 'team.set_triage', args: { team_id: p.rng.pick(p.teams()).id, enabled: p.rng.chance(0.6) } })],
  [
    2,
    (p) => ({
      name: 'team.set_sla_rules',
      args: { team_id: p.rng.pick(p.teams()).id, urgent: p.rng.chance(0.2) ? null : p.rng.between(1, 72), high: 24 },
    }),
  ],
  [
    3,
    (p) => ({
      name: 'team.set_estimate_scale',
      args: { team_id: p.rng.pick(p.teams()).id, scale: p.rng.pick(estimateScaleSchema.options) },
    }),
  ],
  [
    4,
    (p) => ({
      name: 'team.set_cycle_settings',
      args: {
        team_id: p.rng.pick(p.teams()).id,
        cycles_enabled: p.rng.chance(0.6),
        cycle_length_weeks: p.rng.between(1, 8),
        cycle_start_weekday: p.rng.between(0, 6),
      },
    }),
  ],
  [
    5,
    (p) => {
      const target = p.rng.maybePick(p.cycles());
      return target
        ? {
            name: 'cycle.rename',
            args: { cycle_id: target.id, name: p.rng.chance(0.3) ? null : `Cycle ${p.rng.hex(3)}` },
          }
        : null;
    },
  ],
  [
    2,
    (p) => ({
      name: 'team.set_cycle_options',
      args: {
        team_id: p.rng.pick(p.teams()).id,
        cooldown_weeks: p.rng.between(0, 4),
        auto_add: p.rng.chance(0.5),
      },
    }),
  ],
  [
    3,
    (p) => {
      const target = p.rng.maybePick(p.cycles());
      return target
        ? {
            name: 'cycle.set_description',
            args: { cycle_id: target.id, description: p.rng.chance(0.2) ? '' : `About ${p.rng.hex(4)}` },
          }
        : null;
    },
  ],
  // Mostly a cycle that has not started, with dates from its own first day on; some a cycle that has (invalid_cycle).
  [
    3,
    (p) => {
      const today = new Date().toISOString().slice(0, 10);
      const upcoming = p.cycles().filter((row) => row.starts_on > today);
      const target = p.rng.maybePick(p.rng.chance(0.85) ? upcoming : p.cycles());
      if (!target) return null;
      const starts_on = addDays(target.starts_on, p.rng.between(0, 3));
      return {
        name: 'cycle.set_dates',
        args: { cycle_id: target.id, starts_on, ends_on: addDays(starts_on, p.rng.between(0, 20)) },
      };
    },
  ],
  // Mostly the running cycle; some another one, and on a cycle's first day it can't be ended (invalid_cycle). Weighted
  // up: there is one to end only after an owner turned cycles on, and only on a start day other than today.
  [
    6,
    (p) => {
      const today = new Date().toISOString().slice(0, 10);
      const on = new Set(
        p
          .teams()
          .filter((row) => row.cycles_enabled)
          .map((row) => row.id),
      );
      const running = p.cycles().filter((row) => on.has(row.team_id) && row.starts_on < today && row.ends_on >= today);
      const target = p.rng.maybePick(p.rng.chance(0.85) ? running : p.cycles());
      return target ? { name: 'cycle.end', args: { cycle_id: target.id } } : null;
    },
  ],
  [
    3,
    (p) => {
      const team = p.rng.maybePick(p.teams());
      const userId = p.rng.maybePick(p.members);
      return team && userId ? { name: 'team_member.add', args: { team_id: team.id, user_id: userId } } : null;
    },
  ],
  [
    3,
    (p) => {
      const target = p.rng.maybePick(p.world.rows.team_member);
      const wanted = target && p.teams().some((row) => row.id === target.team_id);
      return wanted ? { name: 'team_member.remove', args: { team_id: target.team_id, user_id: target.user_id } } : null;
    },
  ],
  [
    3,
    (p) => {
      const userId = p.rng.maybePick(p.members);
      return userId
        ? {
            name: 'workspace_member.set_role',
            args: { user_id: userId, role: p.rng.pick(['owner', 'admin', 'member', 'member', 'guest'] as const) },
          }
        : null;
    },
  ],
  [
    1.5,
    (p) => {
      const userId = p.rng.maybePick(p.members);
      return userId ? { name: 'workspace_member.remove', args: { user_id: userId } } : null;
    },
  ],
  [2, (p) => ({ name: 'workspace.rename', args: { name: `Workspace ${p.rng.hex(4)}` } })],
  [
    1,
    (p) => {
      const team = p.rng.maybePick(p.teams());
      if (!team) return null;
      const months = () => p.rng.pick([null, 1, 3, 6] as const);
      return {
        name: 'team.set_lifecycle_settings',
        args: { team_id: team.id, auto_close_months: months(), auto_archive_months: months() },
      };
    },
  ],
  [1, () => ({ name: 'workspace.leave', args: {} })],
  [
    2,
    (p) => ({
      name: 'workspace.delete',
      args: { name: p.world.rows.workspace.find((row) => row.id === p.workspaceId)?.name ?? '' },
    }),
  ],
  [2, () => ({ name: 'workspace.restore', args: {} })],
];

/** Things that name rows of another workspace, or are not valid at all. None may ever be applied. */
const hostileMakers: readonly (readonly [weight: number, maker: Maker])[] = [
  // Someone else's notification: not_found, as for one that does not exist.
  [
    1,
    (p, userId) => {
      const theirs = p.world.rows.notification.filter((row) => row.user_id !== userId);
      const target = p.rng.maybePick(theirs);
      const name = p.rng.pick(['notification.mark_read', 'notification.mark_unread'] as const);
      return target ? { name, args: { notification_id: target.id } } : null;
    },
  ],
  [1, (p) => ({ name: 'issue.set_title', args: { issue_id: p.decoy.issueId, title: 'taken over' } })],
  [1, (p) => ({ name: 'issue.create', args: { id: p.rng.uuid7(), project_id: p.decoy.projectId, title: 'smuggled' } })],
  [1, (p) => ({ name: 'comment.create', args: { id: p.rng.uuid7(), issue_id: p.decoy.issueId, body: 'smuggled' } })],
  [1, (p) => ({ name: 'comment.edit', args: { comment_id: p.decoy.commentId, body: 'taken over' } })],
  [
    1,
    (p, userId) => {
      const target = p.issueFor(userId);
      return target ? { name: 'issue.add_label', args: { issue_id: target.id, label_id: p.decoy.labelId } } : null;
    },
  ],
  [
    1,
    (p, userId) => {
      const target = p.issueFor(userId);
      return target
        ? { name: 'issue.set_assignee', args: { issue_id: target.id, assignee_id: p.decoy.ownerId } }
        : null;
    },
  ],
  [
    1,
    (p, userId) => {
      const target = p.issueFor(userId);
      return target ? { name: 'issue.move', args: { issue_id: target.id, project_id: p.decoy.projectId } } : null;
    },
  ],
  [1, (p) => ({ name: 'team_member.add', args: { team_id: p.decoy.teamId, user_id: p.rng.pick(p.members) } })],
  [1, (p) => ({ name: 'team.set_cycle_settings', args: { team_id: p.decoy.teamId, cycles_enabled: true } })],
  [1, (p) => ({ name: 'team.set_cycle_options', args: { team_id: p.decoy.teamId, auto_add: true } })],
  [1, (p) => ({ name: 'project_member.add', args: { project_id: p.decoy.projectId, user_id: p.decoy.ownerId } })],
  [1, (p) => ({ name: 'workspace_member.set_role', args: { user_id: p.decoy.ownerId, role: 'member' } })],
  [1, (p) => ({ name: 'workspace_member.remove', args: { user_id: p.decoy.ownerId } })],
  [1, (p) => ({ name: 'project.archive', args: { project_id: p.decoy.projectId } })],
  [1, (p) => ({ name: 'project.set_overview', args: { project_id: p.decoy.projectId, description: 'taken' } })],
  [1, (p) => ({ name: 'milestone.create', args: { id: p.rng.uuid7(), project_id: p.decoy.projectId, name: 'x' } })],
  [
    1,
    (p) => ({
      name: 'saved_view.create',
      args: {
        id: p.rng.uuid7(),
        name: 'x',
        scope: 'project',
        project_id: p.decoy.projectId,
        filters: {},
        layout: 'list',
      },
    }),
  ],
  [1, (p) => ({ name: 'issue.set_title', args: { issue_id: p.rng.uuid7(), title: '   ' } })],
  [1, (p) => ({ name: 'issue.set_status_v9', args: { issue_id: p.rng.uuid7(), status: 'done' } })],
  [1, (p) => ({ name: 'issue.set_status', args: { issue_id: p.rng.uuid7(), status: 'done', extra: true } })],
];

const mustReject = (entries: typeof hostileMakers): typeof hostileMakers =>
  entries.map(([weight, maker]) => [
    weight,
    (p, userId) => {
      const made = maker(p, userId);
      return made ? { ...made, mustReject: true } : null;
    },
  ]);

/** The plans of one "out and back" sequence (#577). */
export interface Away {
  /** The person whose copy holds the rows before they are removed. */
  readonly viewer: string;
  /** Adds rows under the issue: a comment, a label, a relation, the person as assignee. */
  readonly setUp: readonly Planned[];
  readonly leave: Planned;
  /** Removes rows while the issue is out of the person's sight. The move itself removes the assignment. */
  readonly strip: readonly Planned[];
  readonly back: Planned;
}

/**
 * An issue goes to a project a person can't see, loses rows there and comes back: a sequence single random plans
 * almost never make. An owner does all of it. Null when the workspace has no such person, issue and pair of projects.
 */
export function planAway(rng: Random, world: World, workspaceId: string, decoy: Decoy): Away | null {
  const p = new Planner(rng, world, workspaceId, decoy);
  const owner = rng.maybePick(p.owners);
  const viewer = rng.maybePick(p.members.filter((userId) => !p.owners.includes(userId)));
  if (!owner || !viewer) return null;
  const open = p.projects().filter((row) => row.archived_at === null);
  const hidden = rng.maybePick(open.filter((row) => !p.sees(viewer).has(row.id)));
  const own = p.issues().filter((row) => p.sees(viewer).has(row.project_id));
  const issue = rng.maybePick(own.filter((row) => open.some((project) => project.id === row.project_id)));
  if (!hidden || !issue) return null;

  const by = (name: string, args: Record<string, unknown>): Planned => ({ userId: owner, name, args });
  const ofIssue = { issue_id: issue.id };
  const comment = rng.uuid7();
  const label = rng.pick(p.labels()).id;
  const other = rng.maybePick(own.filter((row) => row.id !== issue.id));
  const relation = other && { ...ofIssue, related_issue_id: other.id, type: rng.pick(RELATION_TYPES) };
  return {
    viewer,
    setUp: [
      by('comment.create', { ...ofIssue, id: comment, body: `Comment ${rng.hex(6)}` }),
      by('issue.add_label', { ...ofIssue, label_id: label }),
      ...(relation ? [by('issue_relation.add', relation)] : []),
      by('issue.set_assignee', { ...ofIssue, assignee_id: viewer }),
    ],
    leave: by('issue.move', { ...ofIssue, project_id: hidden.id }),
    strip: rng.subset(
      [
        by('comment.delete', { comment_id: comment }),
        by('issue.remove_label', { ...ofIssue, label_id: label }),
        ...(relation ? [by('issue_relation.remove', relation)] : []),
      ],
      0.8,
    ),
    back: by('issue.move', { ...ofIssue, project_id: issue.project_id }),
  };
}

/**
 * The next mutation, or null when nothing fits (an empty workspace). `pinned` makes it the same person's, for a batch
 * of several mutations in one push.
 */
export function planMutation(
  rng: Random,
  world: World,
  workspaceId: string,
  decoy: Decoy,
  pinned?: string,
): Planned | null {
  const p = new Planner(rng, world, workspaceId, decoy);
  const kind = rng.weighted([
    [60, 'member'],
    [35, 'admin'],
    [5, 'hostile'],
  ] as const);
  const table = kind === 'member' ? makers : kind === 'admin' ? adminMakers : mustReject(hostileMakers);
  const userId = pinned ?? (kind === 'admin' ? p.admin() : rng.maybePick(p.members));
  if (userId === undefined || !currentMembership(world, workspaceId, userId)) return null;
  const made = rng.weighted(table)(p, userId);
  return made ? { userId, ...made } : null;
}
