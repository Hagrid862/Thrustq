import { addDays, type MutationName, utcDate } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { teamStatus, workspace } from '../database/schema.js';
import {
  createCycle,
  createLabel,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../test/factories.js';
import { uuid7, type Viewer, type World } from './world.js';

// The owner actions of the sync push (data-model.md, "Workspace, teams, projects, members: owners only"), one case
// each. `owner-actions.spec.ts` sends every case as every kind of person: the owner's goes through, anyone else's is
// refused and writes nothing. `paths.ts` classifies every registered mutation, and `coverage.spec.ts` fails when an
// `owner` one has no case here.

export interface OwnerCase {
  readonly name: MutationName;
  /**
   * What someone who is not an owner sends: the arguments name rows of the world (a team, a private project, the
   * owner), and a person making themselves an owner or a member names themselves.
   */
  readonly denied: (world: World, viewer: Viewer) => Record<string, unknown>;
  /**
   * Who can see the row `denied` names. They are refused with `forbidden`: they may see it, their role doesn't allow
   * the change. Everyone else gets `not_found`, as if it didn't exist. A mutation that names no row is `forbidden` to
   * every member.
   */
  readonly sees: (world: World) => readonly Viewer[];
  /** What the owner sends: new rows made for it, so that applying it changes nothing the suite counts on. */
  readonly allowed: (world: World) => Promise<Record<string, unknown>>;
  /** Whether `denied` names a row of the workspace, so that the owner of another workspace gets `not_found` for it. */
  readonly namesRow: boolean;
}

const currentMembers: readonly Viewer[] = ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'];
const inTeamT: readonly Viewer[] = ['owner', 'teamMember', 'projectMember'];
const inS: readonly Viewer[] = ['owner', 'projectMember'];

let prefixes = 0;
/** A prefix no other test of the file uses: ZA to ZZ, then more. */
const prefix = () =>
  `ZQ${String.fromCharCode(65 + (Math.floor(prefixes / 26) % 26))}${String.fromCharCode(65 + (prefixes++ % 26))}`;

/** The first status of a team, one of the six it was made with. */
async function statusOf(world: World, teamId: string): Promise<string> {
  const [row] = await world.db.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.teamId, teamId));
  if (!row) throw new Error('The team has no status');
  return row.id;
}

async function spareTeam(world: World) {
  return createTeam(world.db, { workspaceId: world.workspaceId });
}

/** A spare team with cycles on, for the changes that need them. */
async function cyclingTeam(world: World) {
  return createTeam(world.db, { workspaceId: world.workspaceId, cyclesEnabled: true });
}

export const ownerCases: readonly OwnerCase[] = [
  {
    name: 'workspace.rename',
    denied: () => ({ name: 'zq-hijacked workspace' }),
    sees: () => currentMembers,
    allowed: async () => ({ name: 'Leak suite workspace, renamed' }),
    namesRow: false,
  },
  {
    name: 'workspace.delete',
    // The right name, so that the role is what refuses it.
    denied: () => ({ name: 'Leak suite workspace' }),
    sees: () => currentMembers,
    allowed: async (world) => {
      const [row] = await world.db
        .select({ name: workspace.name })
        .from(workspace)
        .where(eq(workspace.id, world.workspaceId));
      return { name: row?.name ?? '' };
    },
    namesRow: false,
  },
  {
    name: 'workspace.restore',
    denied: () => ({}),
    sees: () => currentMembers,
    allowed: async (world) => {
      await world.db
        .update(workspace)
        .set({ deleteAfter: new Date(Date.now() + 86_400_000) })
        .where(eq(workspace.id, world.workspaceId));
      return {};
    },
    namesRow: false,
  },
  {
    name: 'workspace_member.set_role',
    // Someone making themselves an owner.
    denied: (world, viewer) => ({ user_id: world.people[viewer], role: 'owner' }),
    sees: () => currentMembers,
    allowed: async (world) => ({
      user_id: (await createWorkspaceMember(world.db, { workspaceId: world.workspaceId })).userId,
      role: 'owner',
    }),
    namesRow: true,
  },
  {
    name: 'workspace_member.remove',
    // Someone removing the owner.
    denied: (world) => ({ user_id: world.people.owner }),
    sees: () => currentMembers,
    allowed: async (world) => ({
      user_id: (await createWorkspaceMember(world.db, { workspaceId: world.workspaceId })).userId,
    }),
    namesRow: true,
  },
  {
    name: 'team.create',
    denied: () => ({
      id: uuid7(),
      name: 'zq-hijacked team',
      default_project: { id: uuid7(), prefix: prefix() },
      member_ids: [],
    }),
    sees: () => currentMembers,
    allowed: async () => ({
      id: uuid7(),
      name: 'Spare team',
      default_project: { id: uuid7(), prefix: prefix() },
      member_ids: [],
    }),
    namesRow: false,
  },
  {
    name: 'team.set_access',
    denied: (world) => ({ team_id: world.ids.teamT, access: 'public' }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, access: 'public' }),
    namesRow: true,
  },
  {
    name: 'team.set_parent',
    denied: (world) => ({ team_id: world.ids.teamT, parent_id: null }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, parent_id: (await spareTeam(world)).id }),
    namesRow: true,
  },
  {
    name: 'team.rename',
    denied: (world) => ({ team_id: world.ids.teamT, name: 'zq-hijacked team name' }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, name: 'Spare team, renamed' }),
    namesRow: true,
  },
  {
    name: 'team_member.add',
    // Someone adding themselves to a team.
    denied: (world, viewer) => ({ team_id: world.ids.teamT, user_id: world.people[viewer] }),
    sees: () => inTeamT,
    allowed: async (world) => ({
      team_id: (await spareTeam(world)).id,
      user_id: (await createWorkspaceMember(world.db, { workspaceId: world.workspaceId })).userId,
    }),
    namesRow: true,
  },
  {
    name: 'team_member.remove',
    denied: (world) => ({ team_id: world.ids.teamT, user_id: world.people.projectMember }),
    sees: () => inTeamT,
    allowed: async (world) => {
      const team = await spareTeam(world);
      return { team_id: team.id, user_id: (await createTeamMember(world.db, { teamId: team.id })).userId };
    },
    namesRow: true,
  },
  {
    name: 'team_status.create',
    denied: (world) => ({
      id: uuid7(),
      team_id: world.ids.teamT,
      category: 'todo',
      name: 'zq-hijacked status name',
    }),
    sees: () => inTeamT,
    allowed: async (world) => ({ id: uuid7(), team_id: (await spareTeam(world)).id, category: 'todo', name: 'Ready' }),
    namesRow: true,
  },
  {
    name: 'team_status.update',
    denied: (world) => ({ id: world.ids.statusT, name: 'zq-hijacked status name' }),
    sees: () => inTeamT,
    allowed: async (world) => ({ id: await statusOf(world, (await spareTeam(world)).id), name: 'Ready' }),
    namesRow: true,
  },
  {
    name: 'team_status.delete',
    denied: (world) => ({ id: world.ids.statusT }),
    sees: () => inTeamT,
    allowed: async (world) => {
      const { id: teamId } = await spareTeam(world);
      const id = uuid7();
      await world.db
        .insert(teamStatus)
        .values({ id, workspaceId: world.workspaceId, teamId, category: 'todo', name: 'Ready', position: 1 });
      return { id };
    },
    namesRow: true,
  },
  {
    name: 'team_status.reorder',
    denied: (world) => ({ team_id: world.ids.teamT, category: 'todo', ids: [world.ids.statusT] }),
    sees: () => inTeamT,
    allowed: async (world) => {
      const { id: teamId } = await spareTeam(world);
      return { team_id: teamId, category: 'todo', ids: [await statusOf(world, teamId)] };
    },
    namesRow: true,
  },
  {
    name: 'team.set_cycle_settings',
    denied: (world) => ({ team_id: world.ids.teamT, cycles_enabled: true }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, cycles_enabled: true }),
    namesRow: true,
  },
  {
    name: 'team.set_estimate_scale',
    denied: (world) => ({ team_id: world.ids.teamT, scale: 'fibonacci' }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, scale: 'fibonacci' }),
    namesRow: true,
  },
  {
    name: 'team.set_triage',
    denied: (world) => ({ team_id: world.ids.teamT, enabled: true }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, enabled: true }),
    namesRow: true,
  },
  {
    name: 'team.set_sla_rules',
    denied: (world) => ({ team_id: world.ids.teamT, urgent: 1 }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, urgent: 24 }),
    namesRow: true,
  },
  {
    name: 'team.set_lifecycle_settings',
    denied: (world) => ({ team_id: world.ids.teamT, auto_close_months: 1 }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, auto_archive_months: 3 }),
    namesRow: true,
  },
  {
    name: 'label.delete',
    denied: (world) => ({ label_id: world.ids.labelId }),
    sees: () => currentMembers,
    allowed: async (world) => ({
      label_id: (await createLabel(world.db, { workspaceId: world.workspaceId })).id,
    }),
    namesRow: true,
  },
  {
    name: 'label.merge',
    denied: (world) => ({ label_id: world.ids.labelId, into_label_id: world.ids.labelId }),
    sees: () => currentMembers,
    allowed: async (world) => ({
      label_id: (await createLabel(world.db, { workspaceId: world.workspaceId })).id,
      into_label_id: (await createLabel(world.db, { workspaceId: world.workspaceId })).id,
    }),
    namesRow: true,
  },
  {
    name: 'cycle.rename',
    denied: (world) => ({ cycle_id: world.ids.cycleT, name: 'zq-hijacked cycle name' }),
    sees: () => inTeamT,
    allowed: async (world) => ({
      cycle_id: (await createCycle(world.db, { teamId: (await spareTeam(world)).id })).id,
      name: 'Spare cycle, renamed',
    }),
    namesRow: true,
  },
  {
    name: 'team.set_cycle_options',
    denied: (world) => ({ team_id: world.ids.teamT, auto_add: true }),
    sees: () => inTeamT,
    allowed: async (world) => ({ team_id: (await spareTeam(world)).id, auto_add: true }),
    namesRow: true,
  },
  {
    name: 'cycle.set_description',
    denied: (world) => ({ cycle_id: world.ids.cycleT, description: 'zq-hijacked cycle description' }),
    sees: () => inTeamT,
    allowed: async (world) => ({
      cycle_id: (await createCycle(world.db, { teamId: (await spareTeam(world)).id })).id,
      description: 'Spare cycle, described',
    }),
    namesRow: true,
  },
  {
    name: 'cycle.set_dates',
    denied: (world) => ({ cycle_id: world.ids.cycleT, starts_on: '2099-02-02', ends_on: '2099-02-15' }),
    sees: () => inTeamT,
    // Days ahead of whenever the suite runs: only a cycle that has not started can get new dates, at most two years on.
    allowed: async (world) => {
      const ahead = (days: number) => addDays(utcDate(new Date()), days);
      const { id } = await createCycle(world.db, {
        teamId: (await cyclingTeam(world)).id,
        startsOn: ahead(30),
        endsOn: ahead(43),
      });
      return { cycle_id: id, starts_on: ahead(60), ends_on: ahead(73) };
    },
    namesRow: true,
  },
  {
    name: 'cycle.end',
    denied: (world) => ({ cycle_id: world.ids.cycleT }),
    sees: () => inTeamT,
    // A cycle that runs on whatever day the suite does: only the running one can be ended.
    allowed: async (world) => ({
      cycle_id: (
        await createCycle(world.db, {
          teamId: (await cyclingTeam(world)).id,
          startsOn: '2020-01-06',
          endsOn: '2099-01-18',
        })
      ).id,
    }),
    namesRow: true,
  },
  {
    name: 'project.create',
    denied: (world) => ({
      id: uuid7(),
      team_id: world.ids.teamT,
      name: 'zq-hijacked project',
      prefix: prefix(),
      access: 'public',
    }),
    sees: () => inTeamT,
    allowed: async (world) => ({
      id: uuid7(),
      team_id: (await spareTeam(world)).id,
      name: 'Spare project',
      prefix: prefix(),
      access: 'public',
    }),
    namesRow: true,
  },
  {
    name: 'project.rename',
    denied: (world) => ({ project_id: world.ids.projectS, name: 'zq-hijacked project name' }),
    sees: () => inS,
    allowed: async (world) => ({
      project_id: (await createProject(world.db, { teamId: (await spareTeam(world)).id })).id,
      name: 'Spare project, renamed',
    }),
    namesRow: true,
  },
  {
    name: 'project.set_access',
    // Someone opening a private project to the whole team.
    denied: (world) => ({ project_id: world.ids.projectS, access: 'public' }),
    sees: () => inS,
    allowed: async (world) => ({
      project_id: (await createProject(world.db, { teamId: (await spareTeam(world)).id })).id,
      access: 'private',
      member_ids: [],
    }),
    namesRow: true,
  },
  {
    name: 'project.archive',
    denied: (world) => ({ project_id: world.ids.projectS }),
    sees: () => inS,
    allowed: async (world) => ({
      project_id: (await createProject(world.db, { teamId: (await spareTeam(world)).id })).id,
    }),
    namesRow: true,
  },
  {
    name: 'project.unarchive',
    denied: (world) => ({ project_id: world.ids.projectA }),
    sees: () => inS,
    allowed: async (world) => ({
      project_id: (await createProject(world.db, { teamId: (await spareTeam(world)).id, archivedAt: new Date() })).id,
    }),
    namesRow: true,
  },
  {
    name: 'project_member.add',
    // Someone adding themselves to a private project.
    denied: (world, viewer) => ({ project_id: world.ids.projectS, user_id: world.people[viewer] }),
    sees: () => inS,
    allowed: async (world) => {
      const team = await spareTeam(world);
      const project = await createProject(world.db, { teamId: team.id, access: 'private' });
      return {
        project_id: project.id,
        user_id: (await createTeamMember(world.db, { teamId: team.id })).userId,
      };
    },
    namesRow: true,
  },
  {
    name: 'project_member.remove',
    denied: (world) => ({ project_id: world.ids.projectS, user_id: world.people.projectMember }),
    sees: () => inS,
    allowed: async (world) => {
      const project = await createProject(world.db, { teamId: (await spareTeam(world)).id, access: 'private' });
      const member = await createProjectMember(world.db, { projectId: project.id });
      return { project_id: project.id, user_id: member.userId };
    },
    namesRow: true,
  },
];
