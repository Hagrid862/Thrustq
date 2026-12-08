import { eq, sql } from 'drizzle-orm';
import type { Db, Transaction } from '../database/database.js';
import {
  type NewProject,
  type NewProjectMember,
  type NewTeam,
  type NewTeamMember,
  type NewUser,
  type NewWorkspace,
  type NewWorkspaceMember,
  type Project,
  type ProjectMember,
  project,
  projectMember,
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

// Small factories: valid rows with unique defaults, and overrides for what a test cares about.
// One function per table, named `create<Row>`. Add them as tables arrive.
// A parent that isn't passed is created. A person that isn't passed is created with the memberships the data model
// requires of them; a `userId` that is passed is used as it is.

type Client = Db | Transaction;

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

export async function createWorkspace(db: Client, overrides: Partial<NewWorkspace> = {}): Promise<Workspace> {
  const n = nextSequence();
  return one(
    await db
      .insert(workspace)
      .values({ name: `Workspace ${n}`, slug: `workspace-${n}`, ...overrides })
      .returning(),
  );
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
