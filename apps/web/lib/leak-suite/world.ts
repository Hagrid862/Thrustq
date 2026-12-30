/**
 * The world of the client leak suite (#212, #135). Tests only.
 *
 * Two or more people run the real sync engine (pull loop, purge, bootstrap, local database, store) against one
 * scripted server. The server answers a pull the way the API does (sync-protocol.md, "What the server does on pull";
 * data-model.md, "Sync scopes"): a row reaches a person only when every scope column it has passes for them. The
 * rule is written out here once, in a few lines; that the real API keeps it is the other half of the proof, in
 * `apps/api/src/leak-suite`. So these tests start where that one ends: given what the server sends, nothing the web
 * client reads, renders, searches, copies or keeps can show what was never sent, or what it was told to drop.
 *
 * Nothing in the world is named for who may see it: the text of a hidden row contains `zq-`, so a leak is a substring.
 */
import {
  type PullRequest,
  type PullResponse,
  pullRequestSchema,
  pullResponseSchema,
  type SyncEntity,
  type SyncRow,
} from '@thrustq/shared';
import { ApiRequestError } from '../api/error';
import { openLocalDatabase } from '../local-db';
import { ANA, BEN, rows as base, id, useFreshIndexedDb } from '../local-db/testing';
import { Query, Store } from '../store';
import { SyncEngine } from '../sync/engine';
import { processLock } from '../sync/lock';

export { useFreshIndexedDb };

export const W = id('1');
export const T = id('b1');
export const T2 = id('b2');
export const OLGA = id('a3'); // owner, in no team
// ANA (a1): in the team and a member of the private project. BEN (a2): in the team, not in the private project.
export { ANA, BEN };
export const CAL = id('a4'); // in the workspace, in no team
export const DEE = id('a5'); // a former member
export const EVE = id('a6'); // a member of another workspace

export const OPEN = id('c1');
export const SECRET = id('c2');
export const ARCHIVED = id('c3');
export const OTHER = id('c4'); // a project of the other team
/** An initiative holding all four projects. */
export const INITIATIVE = id('d1');

export type Person = typeof OLGA | typeof ANA | typeof BEN | typeof CAL | typeof DEE | typeof EVE;
export const PEOPLE = { OLGA, ANA, BEN, CAL, DEE, EVE } as const;
export const NAMES: Readonly<Record<string, string>> = {
  [OLGA]: 'Olga',
  [ANA]: 'Ana',
  [BEN]: 'Ben',
  [CAL]: 'Cal',
  [DEE]: 'Dee',
  [EVE]: 'Eve',
};

const at = '2026-12-08T09:00:00.000Z';
const nid = (n: number) => id(`d${n}`);

export const ISSUES = {
  open: nid(1), // OPEN-1
  secret: nid(2), // SECR-1
  archived: nid(3), // ARCH-1
  other: nid(4), // OTHER-1
  mineSecret: nid(5), // SECR-2, assigned to Ana
  mineOpen: nid(6), // OPEN-2, assigned to Ben
  movedOut: nid(7), // was SECR-3, now OPEN-3
  movedIn: nid(8), // was OPEN-4, now SECR-4
} as const;

/**
 * Saved views. `anaSecret` and `benTeam` are personal (the user scope). The shared ones (#444, P5) are in the team scope:
 * `sharedOpen` is Ben's view of the team, shared with it; `sharedSecret` is Ana's view of the private project, shared
 * with the team, so it also needs the project; `sharedOther` is shared with the other team, whose only reader is the owner.
 */
export const VIEWS = {
  anaSecret: nid(95),
  benTeam: nid(96),
  sharedOpen: nid(101),
  sharedSecret: nid(102),
  sharedOther: nid(103),
} as const;

/** Notifications (#431): Ana's about the private project's issue, Ben's about the open one, and Ana's switches. */
export const NOTIFICATIONS = {
  anaSecret: nid(97),
  benOpen: nid(98),
  anaSubscription: nid(99),
  anaSwitch: nid(100),
  anaReminder: nid(115),
} as const;

/** The collapsed list groups (#449): Ana's own, and Ben's, which Ana never receives. */
export const GROUP_COLLAPSE = {
  ana: nid(110),
  ben: nid(111),
} as const;

/** Favorites (#699): Ana's of an issue of the private project and of one of the open one, and Ben's. */
export const FAVORITES = {
  anaSecret: nid(112),
  anaOpen: nid(113),
  ben: nid(114),
} as const;

/** A row of the world, and where it is: the scope columns the server filters by. */
interface Entry {
  readonly entity: SyncEntity;
  readonly row: SyncRow<SyncEntity>;
  readonly project?: string;
  readonly refProject?: string;
  readonly team?: string;
  readonly user?: string;
  seq: number;
}

type Access = Map<string, Set<string>>;

/** The server: the rows, who may see which project, and an answer to a pull per person. */
export class LeakServer {
  readonly entries = new Map<string, Entry>();
  /** A private project's members. A public project's are the team's. */
  private readonly members: Access = new Map();
  private readonly teams = new Map<string, Set<string>>();
  private readonly projectTeam = new Map<string, string>();
  private readonly publicProjects = new Set<string>();
  private readonly current = new Set<string>();
  private readonly owners = new Set<string>();
  private readonly gone: { entity: SyncEntity; id: string; project?: string; seq: number }[] = [];
  private seq = 0;
  /** The pulls received, per person. */
  readonly pulls: PullRequest[] = [];

  cursor(): string {
    return String(this.seq);
  }

  add(entity: SyncEntity, row: unknown, scope: Pick<Entry, 'project' | 'refProject' | 'team' | 'user'> = {}): void {
    const typed = row as SyncRow<SyncEntity>;
    this.entries.set(`${entity} ${typed.id}`, { entity, row: typed, ...scope, seq: ++this.seq });
  }

  /** A change of a row already there. */
  update(entity: SyncEntity, rowId: string, change: Record<string, unknown>): void {
    const entry = this.entries.get(`${entity} ${rowId}`);
    if (!entry) throw new Error(`no ${entity} ${rowId}`);
    this.entries.set(`${entity} ${rowId}`, { ...entry, row: { ...entry.row, ...change } as never, seq: ++this.seq });
  }

  remove(entity: SyncEntity, rowId: string): void {
    const entry = this.entries.get(`${entity} ${rowId}`);
    if (!entry) return;
    this.entries.delete(`${entity} ${rowId}`);
    this.gone.push({ entity, id: rowId, project: entry.project, seq: ++this.seq });
  }

  setMember(workspaceMember: string, role: 'owner' | 'member', removed = false): void {
    if (removed) this.current.delete(workspaceMember);
    else this.current.add(workspaceMember);
    if (role === 'owner' && !removed) this.owners.add(workspaceMember);
    else this.owners.delete(workspaceMember);
  }

  addToTeam(team: string, person: string): void {
    this.teams.set(team, (this.teams.get(team) ?? new Set()).add(person));
  }

  removeFromTeam(team: string, person: string): void {
    this.teams.get(team)?.delete(person);
    for (const [project, owning] of this.projectTeam) if (owning === team) this.members.get(project)?.delete(person);
    this.seq++;
  }

  defineProject(project: string, team: string, access: 'public' | 'private', members: readonly string[] = []): void {
    this.projectTeam.set(project, team);
    if (access === 'public') this.publicProjects.add(project);
    else this.publicProjects.delete(project);
    this.members.set(project, new Set(members));
  }

  removeFromProject(project: string, person: string): void {
    this.members.get(project)?.delete(person);
    this.seq++;
  }

  /** The projects `person` can see now: the permission rule (data-model.md, "The permission rule"). */
  visibleProjects(person: string): Set<string> {
    const projects = new Set<string>();
    if (!this.current.has(person)) return projects;
    for (const [project, team] of this.projectTeam) {
      if (this.owners.has(person)) projects.add(project);
      else if (!this.teams.get(team)?.has(person)) continue;
      else if (this.publicProjects.has(project) || this.members.get(project)?.has(person)) projects.add(project);
    }
    return projects;
  }

  visibleTeams(person: string): Set<string> {
    if (!this.current.has(person)) return new Set();
    return new Set(
      [...new Set(this.projectTeam.values()), T, T2].filter(
        (team) => this.owners.has(person) || this.teams.get(team)?.has(person),
      ),
    );
  }

  /** Whether the row passes the pull filter for `person` (every scope column it has). */
  passes(person: string, entry: Entry, projects = this.visibleProjects(person), teams = this.visibleTeams(person)) {
    return (
      (!entry.project || projects.has(entry.project)) &&
      (!entry.refProject || projects.has(entry.refProject)) &&
      (!entry.team || teams.has(entry.team)) &&
      (!entry.user || entry.user === person)
    );
  }

  /** The `PullSender` of a person. */
  senderFor(person: string) {
    return async (body: unknown): Promise<unknown> => {
      const request = pullRequestSchema.parse(body);
      this.pulls.push(request);
      // Not a current member: the same answer as for a workspace that does not exist.
      if (request.workspace_id !== W || !this.current.has(person)) {
        throw new ApiRequestError('Not found', { code: 'not_found', status: 404 });
      }
      return pullResponseSchema.parse(this.answer(person, request));
    };
  }

  private answer(person: string, request: PullRequest): PullResponse {
    const projects = this.visibleProjects(person);
    const teams = this.visibleTeams(person);
    const after = request.cursor === null ? null : Number(request.cursor);
    const purge = {
      teams: request.held.teams.filter((team) => !teams.has(team)),
      projects: request.held.projects.filter((project) => !projects.has(project)),
    };
    const bootstrap = {
      workspace: after === null,
      teams: [...teams].filter((team) => !request.held.teams.includes(team)),
      projects: [...projects].filter((project) => !request.held.projects.includes(project)),
    };
    const touches = (entry: Entry) =>
      bootstrap.workspace ||
      [entry.project, entry.refProject].some((project) => project && bootstrap.projects.includes(project)) ||
      (entry.team !== undefined && bootstrap.teams.includes(entry.team));
    const changes: PullResponse extends infer R ? (R extends { changes: infer C } ? C : never) : never = [];
    for (const entry of this.entries.values()) {
      if (!this.passes(person, entry, projects, teams)) continue;
      if (touches(entry) || (after !== null && entry.seq > after)) {
        changes.push({ entity: entry.entity, id: entry.row.id, op: 'upsert', row: entry.row } as never);
      }
    }
    if (after !== null) {
      for (const removed of this.gone) {
        if (removed.seq > after && (!removed.project || projects.has(removed.project))) {
          changes.push({ entity: removed.entity, id: removed.id, op: 'delete' });
        }
      }
    }
    return { type: 'changes', cursor: this.cursor(), purge, bootstrap, changes } as PullResponse;
  }
}

const issue = (
  issueId: string,
  projectId: string,
  number: number,
  title: string,
  extra: Partial<SyncRow<'issue'>> = {},
) => ({
  ...base.issue(issueId, projectId, number),
  title,
  description: `Description of ${title}`,
  creator_id: OLGA,
  ...extra,
});

/** The world, and the server that holds it. */
export function createWorld(): LeakServer {
  const server = new LeakServer();
  server.setMember(OLGA, 'owner');
  for (const person of [ANA, BEN, CAL]) server.setMember(person, 'member');
  server.setMember(DEE, 'member', true);
  for (const person of [ANA, BEN, DEE]) server.addToTeam(T, person);

  const workspaceRows: [SyncEntity, unknown][] = [
    ['workspace', base.workspace()],
    ...Object.entries(NAMES).map(([userId, name]): [SyncEntity, unknown] => ['user', base.user(userId, name)]),
  ];
  for (const [entity, row] of workspaceRows) server.add(entity, row);
  let member = 0;
  for (const [person, role, removed] of [
    [OLGA, 'owner', null],
    [ANA, 'member', null],
    [BEN, 'member', null],
    [CAL, 'member', null],
    [DEE, 'member', at],
  ] as const) {
    server.add('workspace_member', base.workspaceMember(nid(50 + member++), person, role, removed));
  }

  const team = (teamId: string, name: string, defaultProject: string) => ({
    ...base.team(teamId),
    name,
    default_project_id: defaultProject,
  });
  server.add('team', team(T, 'Web', OPEN), { team: T });
  server.add('team', team(T2, 'Zq other team', OTHER), { team: T2 });
  let teamMember = 0;
  for (const person of [ANA, BEN, DEE]) {
    server.add('team_member', { ...base.teamMember(nid(60 + teamMember++), T), user_id: person }, { team: T });
  }

  // Cycles (#419) are in the team scope: only the team's members and the owners receive them.
  server.add('cycle', { ...base.cycle(nid(70), 1, T), name: 'Zq cycle of the team' }, { team: T });
  server.add('cycle', { ...base.cycle(nid(71), 1, T2), name: 'Zq cycle of the other team' }, { team: T2 });

  const project = (
    projectId: string,
    prefix: string,
    name: string,
    access: 'public' | 'private',
    teamId = T,
    archived = false,
  ) =>
    ({
      ...base.project(projectId, prefix),
      name,
      team_id: teamId,
      access,
      archived_at: archived ? at : null,
    }) satisfies SyncRow<'project'>;
  server.defineProject(OPEN, T, 'public');
  server.defineProject(SECRET, T, 'private', [ANA]);
  server.defineProject(ARCHIVED, T, 'private', [ANA]);
  server.defineProject(OTHER, T2, 'public');
  server.add('project', project(OPEN, 'OPEN', 'Open zq-open-project', 'public'), { project: OPEN });
  server.add('project', project(SECRET, 'SECR', 'Secret zq-secret-project', 'private'), { project: SECRET });
  server.add('project', project(ARCHIVED, 'ARCH', 'Archived zq-archived-project', 'private', T, true), {
    project: ARCHIVED,
  });
  server.add('project', project(OTHER, 'OTHR', 'Other zq-other-project', 'public', T2), { project: OTHER });
  for (const projectId of [SECRET, ARCHIVED]) {
    server.add(
      'project_member',
      { ...base.projectMember(nid(70 + (projectId === SECRET ? 0 : 1)), projectId), user_id: ANA },
      { project: projectId },
    );
  }

  /** An issue with its alias, its first Activity entry and a comment: what the server writes under it. */
  let n = 100;
  const family = (issueRow: SyncRow<'issue'>, tag: string) => {
    const projectId = issueRow.project_id;
    server.add('issue', issueRow, { project: projectId });
    server.add('issue_alias', base.alias(nid(n++), issueRow.id, projectId, issueRow.number), { project: projectId });
    const created = nid(n++);
    server.add(
      'activity_event',
      { ...base.event(created, issueRow.id), kind: 'issue_created', actor_id: OLGA },
      { project: projectId },
    );
    server.add(
      'comment',
      { ...base.comment(nid(n++), issueRow.id), author_id: OLGA, body: `Comment zq-${tag}` },
      { project: projectId },
    );
    return created;
  };

  family(issue(ISSUES.open, OPEN, 1, 'Open zq-open-title'), 'open');
  family(issue(ISSUES.secret, SECRET, 1, 'Secret zq-secret-title'), 'secret');
  family(issue(ISSUES.archived, ARCHIVED, 1, 'Archived zq-archived-title'), 'archived');
  family(issue(ISSUES.other, OTHER, 1, 'Other zq-other-title'), 'other');
  family(issue(ISSUES.mineSecret, SECRET, 2, 'Mine zq-mine-secret', { assignee_id: ANA }), 'mine-secret');
  server.add('assignment_marker', base.marker(nid(90), ISSUES.mineSecret), { user: ANA, project: SECRET });
  family(issue(ISSUES.mineOpen, OPEN, 2, 'Mine zq-mine-open', { assignee_id: BEN }), 'mine-open');
  server.add(
    'assignment_marker',
    { ...base.marker(nid(91), ISSUES.mineOpen), user_id: BEN },
    { user: BEN, project: OPEN },
  );
  server.add('issue_label', base.issueLabel(nid(92), ISSUES.secret), { project: SECRET });
  // Relations (#424): one inside OPEN, and one from OPEN to the private project, which reaches only who sees both.
  server.add('issue_relation', base.issueRelation(nid(93), ISSUES.open, ISSUES.mineOpen, 'related'), {
    project: OPEN,
  });
  server.add('issue_relation', base.issueRelation(nid(94), ISSUES.open, ISSUES.secret), {
    project: OPEN,
    refProject: SECRET,
  });
  // An initiative (#709) is the whole workspace's; its link to a project is in that project's scope, so nobody learns
  // of a project through it.
  server.add('initiative', {
    id: INITIATIVE,
    workspace_id: W,
    name: 'Initiative of the workspace',
    description: '',
    icon: null,
    color: null,
    status: 'active',
    owner_id: OLGA,
    creator_id: OLGA,
    target_date: null,
    created_at: at,
    updated_at: at,
  });
  for (const [index, projectId] of [OPEN, SECRET, ARCHIVED, OTHER].entries()) {
    server.add(
      'initiative_project',
      { id: nid(80 + index), workspace_id: W, initiative_id: INITIATIVE, project_id: projectId, created_at: at },
      { project: projectId },
    );
  }
  server.add('label', {
    id: id('f1'),
    workspace_id: W,
    name: 'Bug',
    color: 'red',
    description: '',
    parent_id: null,
    is_group: false,
    created_at: at,
    updated_at: at,
  });

  // Saved views: personal ones in the user scope (Ana's is a view of the private project, Ben's of the team), and ones
  // shared with a team in the team scope (#444).
  const view = (viewId: string, userId: string, name: string, scope: 'project' | 'team', target: string) => ({
    id: viewId,
    user_id: userId,
    workspace_id: W,
    name,
    scope,
    project_id: scope === 'project' ? target : null,
    team_id: scope === 'team' ? target : null,
    shared_with_team_id: null as string | null,
    filters: {},
    layout: 'list' as const,
    created_at: at,
    updated_at: at,
  });
  server.add('saved_view', view(VIEWS.anaSecret, ANA, 'View zq-view-secret', 'project', SECRET), { user: ANA });
  server.add('saved_view', view(VIEWS.benTeam, BEN, 'View zq-view-ben', 'team', T), { user: BEN });
  server.add(
    'saved_view',
    { ...view(VIEWS.sharedOpen, BEN, 'View zq-view-shared-open', 'team', T), shared_with_team_id: T },
    { team: T },
  );
  server.add(
    'saved_view',
    { ...view(VIEWS.sharedSecret, ANA, 'View zq-view-shared-secret', 'project', SECRET), shared_with_team_id: T },
    { team: T, project: SECRET },
  );
  server.add(
    'saved_view',
    { ...view(VIEWS.sharedOther, OLGA, 'View zq-view-shared-other', 'team', T2), shared_with_team_id: T2 },
    { team: T2 },
  );

  // Notifications, subscriptions and switches (P7, P8): personal, in the user scope; the first two also need the issue.
  server.add(
    'notification',
    {
      ...base.notification(NOTIFICATIONS.anaSecret, ISSUES.mineSecret),
      type: 'assigned',
      data: { note: 'zq-note-secret' },
    },
    { user: ANA, project: SECRET },
  );
  server.add(
    'notification',
    { ...base.notification(NOTIFICATIONS.benOpen, ISSUES.mineOpen), user_id: BEN, data: { note: 'zq-note-ben' } },
    { user: BEN, project: OPEN },
  );
  server.add('issue_subscription', base.subscription(NOTIFICATIONS.anaSubscription, ISSUES.mineSecret), {
    user: ANA,
    project: SECRET,
  });
  server.add('issue_reminder', base.reminder(NOTIFICATIONS.anaReminder, ISSUES.mineSecret), {
    user: ANA,
    project: SECRET,
  });
  server.add('notification_preference', base.preference(NOTIFICATIONS.anaSwitch), { user: ANA });
  server.add('group_collapse', base.collapse(GROUP_COLLAPSE.ana), { user: ANA });
  server.add(
    'group_collapse',
    { ...base.collapse(GROUP_COLLAPSE.ben), user_id: BEN, status: 'canceled', collapsed: false },
    { user: BEN },
  );
  server.add('favorite', base.favorite(FAVORITES.anaSecret, ISSUES.secret), { user: ANA });
  server.add('favorite', base.favorite(FAVORITES.anaOpen, ISSUES.open, { position: 2 }), { user: ANA });
  server.add('favorite', { ...base.favorite(FAVORITES.ben, ISSUES.open), user_id: BEN }, { user: BEN });

  // Moves: an issue that left the private project for the open one, and one that went the other way. Its old ID is an
  // alias that names the other project (a reference scope), and its move entry has a reference per side.
  const move = (
    issueId: string,
    from: string,
    fromNumber: number,
    to: string,
    toNumber: number,
    title: string,
    tag: string,
  ) => {
    const fromPrefix = from === SECRET ? 'SECR' : 'OPEN';
    server.add('issue', issue(issueId, to, toNumber, title), { project: to });
    server.add('issue_alias', base.alias(nid(n++), issueId, to, toNumber), { project: to });
    server.add('issue_alias', base.alias(nid(n++), issueId, from, fromNumber), { project: to, refProject: from });
    server.add(
      'activity_event',
      { ...base.event(nid(n++), issueId), kind: 'issue_created', actor_id: OLGA },
      { project: to },
    );
    const moved = nid(n++);
    server.add('activity_event', { ...base.event(moved, issueId), kind: 'moved', actor_id: OLGA }, { project: to });
    server.add(
      'activity_event_ref',
      { ...base.eventRef(nid(n++), moved, from), side: 'from', number: fromNumber },
      { project: to, refProject: from },
    );
    server.add(
      'activity_event_ref',
      { ...base.eventRef(nid(n++), moved, to), side: 'to', number: toNumber },
      { project: to },
    );
    server.add(
      'comment',
      { ...base.comment(nid(n++), issueId), author_id: OLGA, body: `Comment zq-${tag}` },
      { project: to },
    );
    void fromPrefix;
  };
  move(ISSUES.movedOut, SECRET, 3, OPEN, 3, 'Moved out zq-moved-out', 'moved-out');
  move(ISSUES.movedIn, OPEN, 4, SECRET, 4, 'Moved in zq-moved-in', 'moved-in');
  return server;
}

export interface Client {
  readonly person: string;
  readonly store: Store;
  readonly engine: SyncEngine;
  readonly query: () => Query;
  readonly removed: { count: number };
  /** The mutations the sync engine rolled back, per batch (a purge drops what was queued for a lost project). */
  readonly rollbacks: unknown[][];
}

const clients: Client[] = [];

/** Opens the local database of `person`, signs the sync engine in, and pulls once: the client of that person. */
export async function openClient(
  server: LeakServer,
  person: string,
  options: { pull?: boolean } = {},
): Promise<Client> {
  const { db } = await openLocalDatabase(person, W);
  const store = new Store();
  const removed = { count: 0 };
  const rollbacks: unknown[][] = [];
  const engine = new SyncEngine({
    db,
    store,
    userId: person,
    workspaceId: W,
    send: async () => {
      throw new Error('No push in these tests');
    },
    sendPull: server.senderFor(person),
    lock: processLock,
    pushDelay: null,
    pullInterval: 1e9,
    random: () => 0,
    onRollback: (batch) => {
      rollbacks.push(batch);
    },
    onRemoved: () => {
      removed.count++;
    },
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => true,
      onConnectionChange: () => () => {},
      watchServer: () => () => {},
    },
  });
  await engine.load();
  const client: Client = { person, store, engine, query: () => new Query(store), removed, rollbacks };
  clients.push(client);
  if (options.pull !== false) {
    const outcome = await engine.pull();
    if (outcome.status !== 'pulled' && !removed.count)
      throw new Error(`the first pull did not end: ${JSON.stringify(outcome)}`);
    store.batch((tx) => tx.setStatus('ready'));
  }
  return client;
}

export function closeClients(): void {
  for (const client of clients.splice(0)) client.engine.close();
}

/** Every string the world marks as hidden: it all contains `zq-`. */
export const HIDDEN = 'zq-';

/** All the text of the rows a store holds, to look for what must not be there. */
export function textOf(store: Store): string {
  const out: string[] = [];
  for (const table of Object.values(store.confirmed)) for (const row of table.values()) out.push(JSON.stringify(row));
  return out.join('\n');
}
