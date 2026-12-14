import type { IssuePriority, IssueStatus, LabelColor, ProjectAccess, WorkspaceRole } from '@thrustq/shared';
import { createRandom, type Random } from '../common/random.js';
import type {
  NewActivityEvent,
  NewAssignmentMarker,
  NewComment,
  NewIssue,
  NewIssueAlias,
  NewIssueLabel,
  NewLabel,
  NewProject,
  NewProjectMember,
  NewTeam,
  NewTeamMember,
  NewUser,
  NewWorkspace,
  NewWorkspaceMember,
} from '../database/schema.js';

// The data of the seed script (#219): one workspace with several people, teams, public and private projects, labels,
// 1,000 issues and their comments and Activity, made from a seed number and nothing else (no clock, no database), so
// the same options give the same rows, ids included. `seed.ts` writes them.

export interface SeedOptions {
  /** The seed of the random source. The same number gives the same workspace. */
  readonly seed: number;
  /** How many issues across all projects. The success criteria are measured with at least 1,000. */
  readonly issues: number;
}

export const DEFAULT_SEED_OPTIONS: SeedOptions = { seed: 1, issues: 1000 };

export interface SeedData {
  readonly workspace: NewWorkspace & { id: string };
  readonly users: readonly (NewUser & { id: string })[];
  readonly workspaceMembers: readonly (NewWorkspaceMember & { id: string })[];
  readonly teams: readonly (NewTeam & { id: string })[];
  readonly teamMembers: readonly (NewTeamMember & { id: string })[];
  readonly projects: readonly (NewProject & { id: string })[];
  readonly projectMembers: readonly (NewProjectMember & { id: string })[];
  readonly labels: readonly (NewLabel & { id: string })[];
  readonly issues: readonly (NewIssue & { id: string })[];
  readonly issueAliases: readonly (NewIssueAlias & { id: string })[];
  readonly issueLabels: readonly (NewIssueLabel & { id: string })[];
  readonly assignmentMarkers: readonly (NewAssignmentMarker & { id: string })[];
  readonly comments: readonly (NewComment & { id: string })[];
  readonly activityEvents: readonly (NewActivityEvent & { id: string })[];
}

/** The first moment of the seeded history. Nothing reads the clock, so the rows are the same on every run. */
const START = Date.UTC(2026, 0, 5, 9, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
/** The history ends here (about 11 months). */
const SPAN = 330 * DAY;

export const SEED_WORKSPACE_SLUG = 'seed';

interface PersonSpec {
  readonly name: string;
  readonly role: WorkspaceRole;
}

const PEOPLE: readonly PersonSpec[] = [
  { name: 'Ada Lovelace', role: 'owner' },
  { name: 'Ben Okafor', role: 'member' },
  { name: 'Chloe Martin', role: 'member' },
  { name: 'Dev Patel', role: 'member' },
  { name: 'Eli Nowak', role: 'member' },
  { name: 'Fay Tanaka', role: 'member' },
  { name: 'Gus Moreno', role: 'member' },
  { name: 'Hana Berg', role: 'member' },
];

/** The sign-in address of the person at `index` (0 is the owner). Printed by the command. */
export const seedEmail = (index: number): string =>
  `${(PEOPLE[index]?.name ?? '').split(' ')[0]?.toLowerCase()}@seed.example.test`;

interface ProjectSpec {
  readonly name: string;
  readonly prefix: string;
  readonly access: ProjectAccess;
  /** For a private project: who is a member (indexes into `PEOPLE`, all of them in the team). Public: none. */
  readonly members?: readonly number[];
  /** How many issues it gets relative to the others. */
  readonly weight: number;
  readonly nouns: readonly string[];
}

interface TeamSpec {
  readonly name: string;
  readonly members: readonly number[];
  /** The Triage project, then the others. */
  readonly projects: readonly ProjectSpec[];
}

// Together they make the three setups of success criterion 3: a private project with only the owner (SEC), a private
// project with half the team (DS, INF) and public projects for the whole team.
const TEAMS: readonly TeamSpec[] = [
  {
    name: 'Web',
    members: [0, 1, 2, 3, 4],
    projects: [
      {
        name: 'Triage',
        prefix: 'WEB',
        access: 'public',
        weight: 3,
        nouns: ['signup form', 'landing page', 'billing page', 'password reset', 'cookie banner', 'footer links'],
      },
      {
        name: 'Web app',
        prefix: 'APP',
        access: 'public',
        weight: 14,
        nouns: [
          'issue list',
          'board',
          'command menu',
          'filter panel',
          'sidebar',
          'keyboard shortcuts',
          'inline editing',
          'sync indicator',
          'search results',
        ],
      },
      {
        name: 'Design system',
        prefix: 'DS',
        access: 'private',
        members: [0, 1, 2],
        weight: 6,
        nouns: ['button', 'avatar', 'picker', 'tooltip', 'focus ring', 'color tokens', 'spacing scale', 'icon set'],
      },
      {
        name: 'Marketing site',
        prefix: 'MKT',
        access: 'public',
        weight: 5,
        nouns: ['pricing table', 'hero section', 'blog index', 'changelog page', 'open graph image', 'newsletter form'],
      },
    ],
  },
  {
    name: 'Platform',
    members: [0, 3, 5, 6, 7],
    projects: [
      {
        name: 'Triage',
        prefix: 'PLT',
        access: 'public',
        weight: 3,
        nouns: ['deploy', 'rate limit', 'session cookie', 'health check', 'log line', 'migration'],
      },
      {
        name: 'API',
        prefix: 'API',
        access: 'public',
        weight: 13,
        nouns: [
          'pull endpoint',
          'push endpoint',
          'change log',
          'permission check',
          'invitation',
          'export',
          'mutation handler',
          'comment handler',
          'cursor',
        ],
      },
      {
        name: 'Infrastructure',
        prefix: 'INF',
        access: 'private',
        members: [0, 5, 6],
        weight: 6,
        nouns: [
          'database backup',
          'worker queue',
          'staging environment',
          'dns record',
          'container image',
          'alert rule',
        ],
      },
      {
        name: 'Security',
        prefix: 'SEC',
        access: 'private',
        members: [0],
        weight: 3,
        nouns: ['content security policy', 'dependency audit', 'token hash', 'origin check', 'access review'],
      },
    ],
  },
  {
    name: 'Mobile',
    members: [1, 4, 7],
    projects: [
      {
        name: 'Triage',
        prefix: 'MOB',
        access: 'public',
        weight: 2,
        nouns: ['crash report', 'store listing', 'push token', 'deep link'],
      },
      {
        name: 'iOS',
        prefix: 'IOS',
        access: 'public',
        weight: 6,
        nouns: ['widget', 'swipe gesture', 'offline queue', 'haptics', 'share sheet', 'dark mode'],
      },
      {
        name: 'Android',
        prefix: 'AND',
        access: 'public',
        weight: 6,
        nouns: ['back gesture', 'notification channel', 'offline queue', 'splash screen', 'share intent'],
      },
    ],
  },
];

const LABELS: readonly { readonly name: string; readonly color: LabelColor }[] = [
  { name: 'bug', color: 'red' },
  { name: 'feature', color: 'blue' },
  { name: 'improvement', color: 'purple' },
  { name: 'docs', color: 'green' },
  { name: 'performance', color: 'orange' },
  { name: 'design', color: 'purple' },
  { name: 'security', color: 'red' },
  { name: 'tech debt', color: 'orange' },
  { name: 'accessibility', color: 'green' },
  { name: 'customer', color: 'blue' },
  { name: 'regression', color: 'red' },
  { name: 'good first issue', color: 'green' },
];

const VERBS = [
  'Fix',
  'Add',
  'Remove',
  'Rework',
  'Speed up',
  'Document',
  'Test',
  'Clean up',
  'Investigate',
  'Support',
  'Simplify',
  'Move',
  'Rename',
  'Handle errors in',
  'Add keyboard support to',
  'Show a loading state for',
  'Migrate',
];

const PROBLEMS = [
  'flickers on a slow connection',
  'does not update after a refresh',
  'breaks on a narrow screen',
  'is slow with many items',
  'loses focus after saving',
  'shows the wrong count',
  'needs a better empty state',
  'ignores the keyboard',
  'fails when offline',
  'takes two clicks too many',
  'has no error message',
  'jumps while scrolling',
];

const SENTENCES = [
  'I could reproduce this on the latest build.',
  'Looks like a race between the pull and the local edit.',
  'We should cover this with a test before touching it.',
  'This needs a decision from design first.',
  'Fixed in the branch, waiting for review.',
  'Not sure this is worth doing before the release.',
  'I checked the logs and nothing stands out.',
  'Can you add the steps to reproduce?',
  'Same thing happens in the other project.',
  'The cause is the order of the two updates.',
  'This got worse after the last migration.',
  'Agreed, let us do the small version first.',
  'I will take this one.',
  'Moving it to the next week, it is blocked.',
  'Works on my machine now, please check again.',
  'Duplicate of an older issue, but this one has more detail.',
];

const STATUS_WEIGHTS: readonly (readonly [number, IssueStatus])[] = [
  [20, 'backlog'],
  [20, 'todo'],
  [15, 'in_progress'],
  [8, 'in_review'],
  [30, 'done'],
  [7, 'canceled'],
];

const PRIORITY_WEIGHTS: readonly (readonly [number, IssuePriority])[] = [
  [35, 'none'],
  [15, 'low'],
  [25, 'medium'],
  [17, 'high'],
  [8, 'urgent'],
];

const iso = (ms: number) => new Date(ms);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function title(random: Random, nouns: readonly string[]): string {
  const noun = random.pick(nouns);
  return random.chance(0.5) ? `${random.pick(VERBS)} ${noun}` : `The ${noun} ${random.pick(PROBLEMS)}`;
}

function description(random: Random, heading: string): string {
  if (random.chance(0.35)) return '';
  const parts = [`${random.pick(SENTENCES)} ${random.pick(SENTENCES)}`];
  if (random.chance(0.5)) {
    parts.push(`## Steps\n\n1. Open the ${heading.toLowerCase()}\n2. ${random.pick(SENTENCES)}\n3. Look at the result`);
  }
  if (random.chance(0.3)) parts.push(`- ${random.pick(SENTENCES)}\n- ${random.pick(SENTENCES)}`);
  if (random.chance(0.15)) parts.push('```ts\nawait sync.pull();\n```');
  return parts.join('\n\n');
}

function commentBody(random: Random): string {
  const sentences = Array.from({ length: random.between(1, 3) }, () => random.pick(SENTENCES));
  return sentences.join(' ');
}

/** Who gets how many comments: half the issues none, a few a long thread. */
function commentCount(random: Random): number {
  return random.weighted<number>([
    [50, 0],
    [20, 1],
    [12, 2],
    [8, 3],
    [7, random.between(4, 6)],
    [3, random.between(7, 12)],
  ]);
}

function labelCount(random: Random): number {
  return random.weighted<number>([
    [40, 0],
    [35, 1],
    [20, 2],
    [5, 3],
  ]);
}

/**
 * The whole seed. Rows come in the order the database needs them (parents before the rows that name them), and every
 * list is in a stable order, so the output is a function of `options` alone.
 */
export function generateSeed(options: SeedOptions = DEFAULT_SEED_OPTIONS): SeedData {
  const random = createRandom(options.seed);
  const id = () => random.uuid7();
  const people = PEOPLE.map((person, index) => ({ ...person, id: id(), email: seedEmail(index) }));
  const workspaceId = id();

  const users = people.map(({ id: userId, email, name }) => ({
    id: userId,
    email,
    name,
    createdAt: iso(START),
    updatedAt: iso(START),
  }));
  const workspaceMembers = people.map(({ id: userId, role }) => ({
    id: id(),
    workspaceId,
    userId,
    role,
    createdAt: iso(START),
    updatedAt: iso(START),
  }));

  const teams: SeedData['teams'][number][] = [];
  const teamMembers: SeedData['teamMembers'][number][] = [];
  const projects: SeedData['projects'][number][] = [];
  const projectMembers: SeedData['projectMembers'][number][] = [];
  /** Per project: the people who may see it (the permission rule: owners, the team of a public project, the members of a private one). */
  const viewers = new Map<string, string[]>();
  const specs: { projectId: string; spec: ProjectSpec }[] = [];
  for (const teamSpec of TEAMS) {
    const teamId = id();
    const triageSpec = teamSpec.projects[0] as ProjectSpec;
    const triageId = id();
    teams.push({
      id: teamId,
      workspaceId,
      name: teamSpec.name,
      defaultProjectId: triageId,
      createdAt: iso(START),
      updatedAt: iso(START),
    });
    for (const index of teamSpec.members) {
      teamMembers.push({
        id: id(),
        teamId,
        userId: (people[index] as (typeof people)[number]).id,
        createdAt: iso(START),
      });
    }
    for (const spec of teamSpec.projects) {
      const projectId = spec === triageSpec ? triageId : id();
      projects.push({
        id: projectId,
        workspaceId,
        teamId,
        name: spec.name,
        prefix: spec.prefix,
        access: spec.access,
        createdAt: iso(START),
        updatedAt: iso(START),
      });
      const seeing = new Set<number>(people.flatMap((person, index) => (person.role === 'owner' ? [index] : [])));
      for (const index of spec.access === 'public' ? teamSpec.members : (spec.members ?? [])) seeing.add(index);
      for (const index of spec.members ?? []) {
        projectMembers.push({
          id: id(),
          projectId,
          userId: (people[index] as (typeof people)[number]).id,
          createdAt: iso(START),
        });
      }
      viewers.set(
        projectId,
        [...seeing].sort((a, b) => a - b).map((index) => (people[index] as (typeof people)[number]).id),
      );
      specs.push({ projectId, spec });
    }
  }

  const labels = LABELS.map((entry) => ({
    id: id(),
    workspaceId,
    ...entry,
    createdAt: iso(START),
    updatedAt: iso(START),
  }));

  const issues: SeedData['issues'][number][] = [];
  const issueAliases: SeedData['issueAliases'][number][] = [];
  const issueLabels: SeedData['issueLabels'][number][] = [];
  const assignmentMarkers: SeedData['assignmentMarkers'][number][] = [];
  const comments: SeedData['comments'][number][] = [];
  const activityEvents: SeedData['activityEvents'][number][] = [];
  const counters = new Map<string, number>();
  /** Top-level issues per project: what a sub-issue can hang under (one level only). */
  const topLevel = new Map<string, string[]>();
  const weighted = specs.map(({ projectId, spec }) => [spec.weight, { projectId, spec }] as const);

  for (let index = 0; index < options.issues; index++) {
    const { projectId, spec } = random.weighted(weighted);
    const number = (counters.get(projectId) ?? 0) + 1;
    counters.set(projectId, number);
    const issueId = id();
    // Chronological: issue `index` is created a little after the one before it.
    const createdMs = START + Math.floor(((index + random.next()) / options.issues) * SPAN);
    const seeing = viewers.get(projectId) as string[];
    const creatorId = random.pick(seeing);
    const status = random.weighted(STATUS_WEIGHTS);
    const priority = random.weighted(PRIORITY_WEIGHTS);
    const assigneeId = random.chance(0.7) ? random.pick(seeing) : null;
    const siblings = topLevel.get(projectId) ?? [];
    const parentId = random.chance(0.08) && siblings.length > 0 ? random.pick(siblings) : null;
    if (parentId === null) topLevel.set(projectId, [...siblings, issueId]);
    const worked = status === 'backlog' ? createdMs : createdMs + random.between(1, 40) * DAY;
    const updatedMs = Math.min(worked, START + SPAN);

    issues.push({
      id: issueId,
      projectId,
      number,
      title: title(random, spec.nouns),
      description: description(random, spec.name),
      descriptionVersion: 0,
      status,
      priority,
      assigneeId,
      creatorId,
      parentId,
      dueDate:
        status !== 'done' && status !== 'canceled' && random.chance(0.15)
          ? day(createdMs + random.between(-20, 60) * DAY)
          : null,
      createdAt: iso(createdMs),
      updatedAt: iso(updatedMs),
    });
    issueAliases.push({ id: id(), issueId, projectId, number, createdAt: iso(createdMs) });

    const event = (
      actorId: string,
      kind: NewActivityEvent['kind'],
      data: Record<string, unknown>,
      at: number,
      commentId?: string,
    ) =>
      activityEvents.push({ id: id(), issueId, actorId, kind, data, commentId: commentId ?? null, createdAt: iso(at) });
    event(creatorId, 'issue_created', {}, createdMs);

    if (assigneeId !== null) {
      // As `issue.create` does: the assignee's marker shows until they see it; assigning yourself leaves none that shows.
      const seen = assigneeId === creatorId || random.chance(0.7);
      assignmentMarkers.push({
        id: id(),
        issueId,
        userId: assigneeId,
        assignedAt: iso(createdMs),
        assignmentSeenAt: seen ? iso(createdMs + random.between(1, 3) * 60 * 60 * 1000) : null,
      });
    }
    for (const labelId of random.sample(labels, labelCount(random)).map((entry) => entry.id)) {
      issueLabels.push({ id: id(), issueId, labelId, createdAt: iso(createdMs) });
      event(creatorId, 'label_added', { label_id: labelId }, createdMs);
    }
    if (status !== 'backlog')
      event(assigneeId ?? creatorId, 'status_changed', { from: 'backlog', to: status }, updatedMs);

    const total = commentCount(random);
    for (let n = 0; n < total; n++) {
      const commentId = id();
      const authorId = random.pick(seeing);
      const at = Math.min(createdMs + (n + 1) * random.between(1, 30) * 60 * 60 * 1000, START + SPAN);
      comments.push({
        id: commentId,
        issueId,
        authorId,
        body: commentBody(random),
        editedAt: random.chance(0.08) ? iso(at + 10 * 60 * 1000) : null,
        createdAt: iso(at),
      });
      event(authorId, 'comment_created', {}, at, commentId);
    }
  }

  // The next number of each project: one more than the highest alias (`project.next_issue_number`).
  const projectsWithCounters = projects.map((row) => ({ ...row, nextIssueNumber: (counters.get(row.id) ?? 0) + 1 }));

  return {
    workspace: {
      id: workspaceId,
      name: 'Seed workspace',
      slug: SEED_WORKSPACE_SLUG,
      createdAt: iso(START),
      updatedAt: iso(START),
    },
    users,
    workspaceMembers,
    teams,
    teamMembers,
    projects: projectsWithCounters,
    projectMembers,
    labels,
    issues,
    issueAliases,
    issueLabels,
    assignmentMarkers,
    comments,
    activityEvents,
  };
}
