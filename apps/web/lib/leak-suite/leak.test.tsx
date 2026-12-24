// @vitest-environment jsdom
/**
 * Success criterion 2, the client's half (#212, #135): two or more people run the real sync engine against one server,
 * and a person who may not see a private project never gets its issues out of the web client, through list, board, My
 * issues, search, `⌘K`, a direct URL, an old-ID redirect, Activity, comments or a copied prompt. And a person who loses
 * access, or is removed, keeps nothing.
 *
 * `world.ts` explains what the scripted server is and how it meets the API's suite (`apps/api/src/leak-suite`): that
 * one proves what the server sends, this one proves what the client does with it. Paths that are not shipped are
 * marked `it.todo` at the end, so they can't be skipped silently.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IssueJumpCommands } from '../../components/command-menu-issues';
import { CommandMenuProvider } from '../../components/command-menu-provider';
import { InitiativePage } from '../../components/initiative-page';
import { InitiativesPage } from '../../components/initiatives-page';
import { IssueView } from '../../components/issue-view';
import { loadIssueBoard } from '../../components/lazy-issue-board';
import { fakeEngine, ListProviders, pulled } from '../../components/list-view-testing';
import { MyIssuesView } from '../../components/my-issues-view';
import { ProjectView } from '../../components/project-view';
import { SavedViewPage } from '../../components/saved-view-page';
import { TimelinePage } from '../../components/timeline-page';
import { selectFavorites } from '../favorite/select';
import { selectActivityLine, selectThread } from '../issue/activity';
import { buildIssuePrompt } from '../issue/prompt';
import { searchIssues } from '../issue/search';
import { deleteLocalDatabase, listLocalDatabases, openLocalDatabase } from '../local-db';
import {
  type IssueScope,
  selectIssueByKey,
  selectIssueGroups,
  selectNewAssignmentCount,
  WORKFLOW_STATUS_ORDER,
} from '../store';
import { StoreProvider } from '../store/hooks';
import { SyncEngineProvider, SyncIdentityProvider } from '../sync/provider';
import { setViewportWidth } from '../testing/viewport';
import {
  ANA,
  ARCHIVED,
  BEN,
  CAL,
  type Client,
  closeClients,
  createWorld,
  DEE,
  EVE,
  FAVORITES,
  GROUP_COLLAPSE,
  INITIATIVE,
  ISSUES,
  type LeakServer,
  NOTIFICATIONS,
  OLGA,
  OPEN,
  OTHER,
  openClient,
  SECRET,
  T,
  textOf,
  useFreshIndexedDb,
  VIEWS,
  W,
} from './world';

vi.mock('next/navigation', async () => (await import('../testing/search-params')).navigationMock());
vi.mock('../../components/create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

/** Strings only the rows of one group have. A person who may not see the group must hold, show and find none. */
const IN_SECRET = ['zq-secret', 'zq-mine-secret', 'zq-moved-in', 'SECR'];
const IN_ARCHIVED = ['zq-archived', 'ARCH'];
const IN_OTHER_TEAM = ['zq-other', 'OTHR'];
const IN_OPEN = ['zq-open', 'zq-mine-open', 'zq-moved-out', 'OPEN'];
/** Views shared with a team (#444): the other team's, and the one of the private project, which also needs the project. */
const SHARED_OTHER = ['zq-view-shared-other'];
const SHARED_SECRET = ['zq-view-shared-secret'];
const SHARED_OPEN = ['zq-view-shared-open'];

/** What each person may not hold. The owner may hold everything. */
const HIDDEN: Record<string, string[]> = {
  [OLGA]: [],
  [ANA]: [...IN_OTHER_TEAM, ...SHARED_OTHER],
  [BEN]: [...IN_SECRET, ...IN_ARCHIVED, ...IN_OTHER_TEAM, ...SHARED_OTHER, ...SHARED_SECRET],
  [CAL]: [
    ...IN_SECRET,
    ...IN_ARCHIVED,
    ...IN_OTHER_TEAM,
    ...IN_OPEN,
    ...SHARED_OTHER,
    ...SHARED_SECRET,
    ...SHARED_OPEN,
  ],
};
const NAME: Record<string, string> = { [OLGA]: 'the owner', [ANA]: 'Ana', [BEN]: 'Ben', [CAL]: 'Cal' };
/** What the person may hold, so that a copy that holds nothing at all can't pass. */
const VISIBLE: Record<string, string> = {
  [OLGA]: 'zq-secret',
  [ANA]: 'zq-secret',
  [BEN]: 'zq-open',
  [CAL]: 'Acme',
};

let server: LeakServer;

async function everyone() {
  const clients: Client[] = [];
  for (const person of [OLGA, ANA, BEN, CAL]) clients.push(await openClient(server, person));
  return clients;
}

/** The projects whose link to an initiative the copy holds (#709). */
const linkedIn = (client: Client) =>
  [...client.store.confirmed.initiative_project.values()].map((link) => link.project_id).sort();

/** The titles of the issues of groups, to read what a list or a board shows. */
const titlesIn = (client: Client, scope: IssueScope, order = WORKFLOW_STATUS_ORDER) =>
  selectIssueGroups(client.query(), scope, order)
    .flatMap((group) => group.issueIds)
    .map((issueId) => client.store.confirmed.issue.get(issueId)?.title ?? '');

function expectNothingHidden(text: string, client: Client, where: string) {
  for (const needle of HIDDEN[client.person] ?? []) {
    expect(text.includes(needle), `${NAME[client.person]}: "${needle}" in ${where}`).toBe(false);
  }
}

// The board is loaded on demand; the board's case is about what it shows once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

beforeEach(() => {
  useFreshIndexedDb();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  setViewportWidth(1440);
  server = createWorld();
});
afterEach(() => {
  cleanup();
  closeClients();
});

const renderIn = (client: Client, node: React.ReactNode) =>
  render(
    <ListProviders store={client.store} userId={client.person} engine={fakeEngine(pulled)}>
      {node}
    </ListProviders>,
  );

describe('client leak suite: the local copy', () => {
  it('holds only the rows the server sent a person: a first sync as each kind of person', async () => {
    for (const client of await everyone()) {
      const text = textOf(client.store);
      expectNothingHidden(text, client, 'the local copy');
      expect(text.includes(VISIBLE[client.person] as string), `${NAME[client.person]} holds their own rows`).toBe(true);
    }
  });

  it('holds every row the person may see, and what the server calls bootstrap is what they hold', async () => {
    const [olga, ana, ben, cal] = await everyone();
    const projects = (client?: Client) => [...(client?.store.confirmed.project.keys() ?? [])].sort();
    expect(projects(olga)).toEqual([OPEN, SECRET, ARCHIVED, OTHER].sort());
    expect(projects(ana)).toEqual([OPEN, SECRET, ARCHIVED].sort());
    expect(projects(ben)).toEqual([OPEN]);
    expect(projects(cal)).toEqual([]);
  });
});

describe('client leak suite: list, board and My issues', () => {
  it('list: the issues of a project, and of a team through its projects, are only the ones the person may see', async () => {
    for (const client of await everyone()) {
      for (const scope of [
        { projectId: OPEN },
        { projectId: SECRET },
        { projectId: ARCHIVED },
        { projectId: OTHER },
        { teamId: T, viewerId: client.person },
      ]) {
        expectNothingHidden(titlesIn(client, scope).join('\n'), client, `the list of ${JSON.stringify(scope)}`);
      }
    }
    const [, ana, ben] = await everyone();
    expect(titlesIn(ana as Client, { projectId: SECRET })).toContain('Secret zq-secret-title');
    expect(titlesIn(ben as Client, { projectId: SECRET })).toEqual([]);
    expect(titlesIn(ben as Client, { teamId: T, viewerId: BEN })).not.toContain('Secret zq-secret-title');
  });

  it('list: the page of a private project is Not found for someone outside it, the same as a project that does not exist', async () => {
    const ben = await openClient(server, BEN);
    renderIn(ben, <ProjectView workspace="acme" prefix="SECR" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Not found' })).toBeTruthy();
    cleanup();
    renderIn(ben, <ProjectView workspace="acme" prefix="NOPE" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Not found' })).toBeTruthy();
    cleanup();
    const ana = await openClient(server, ANA);
    renderIn(ana, <ProjectView workspace="acme" prefix="SECR" />);
    expect(await screen.findByText('Secret zq-secret-title')).toBeTruthy();
  });

  it('board: the columns of a private project hold nothing for someone outside it, and the cards are the same issues as the list', async () => {
    const ana = await openClient(server, ANA);
    window.localStorage.setItem(`thrustq:project-layout:${SECRET}`, 'board');
    renderIn(ana, <ProjectView workspace="acme" prefix="SECR" />);
    expect(await screen.findByText('Secret zq-secret-title')).toBeTruthy();
    cleanup();
    const ben = await openClient(server, BEN);
    window.localStorage.setItem(`thrustq:project-layout:${OPEN}`, 'board');
    renderIn(ben, <ProjectView workspace="acme" prefix="OPEN" />);
    expect(await screen.findByText('Open zq-open-title')).toBeTruthy();
    expectNothingHidden(document.body.textContent ?? '', ben, 'the board of the open project');
    for (const client of await everyone()) {
      for (const projectId of [SECRET, ARCHIVED, OTHER]) {
        expectNothingHidden(
          titlesIn(client, { projectId }, WORKFLOW_STATUS_ORDER).join('\n'),
          client,
          'a board column',
        );
      }
    }
  });

  it('My issues: only the issues assigned to the person that they may see, and the new-assignment count follows', async () => {
    const [, ana, ben, cal] = await everyone();
    expect(titlesIn(ana as Client, { assigneeId: ANA })).toEqual(['Mine zq-mine-secret']);
    expect(titlesIn(ben as Client, { assigneeId: BEN })).toEqual(['Mine zq-mine-open']);
    // Asking for someone else's issues is asking the local copy, which holds nothing hidden.
    expectNothingHidden(
      titlesIn(ben as Client, { assigneeId: ANA }).join('\n'),
      ben as Client,
      'Ana’s My issues, in Ben’s copy',
    );
    expect(titlesIn(cal as Client, { assigneeId: CAL })).toEqual([]);
    expect(selectNewAssignmentCount((ana as Client).query(), ANA)).toBe(1);
    expect(selectNewAssignmentCount((ben as Client).query(), BEN)).toBe(1);
    expect(selectNewAssignmentCount((cal as Client).query(), CAL)).toBe(0);

    renderIn(ben as Client, <MyIssuesView workspace="acme" />);
    expect(await screen.findByText('Mine zq-mine-open')).toBeTruthy();
    expectNothingHidden(document.body.textContent ?? '', ben as Client, 'My issues of Ben');
    expect(screen.queryByText('Mine zq-mine-secret')).toBeNull();
  });

  it('My issues: an issue whose person lost the project is gone from the list and the count at the next pull', async () => {
    const ana = await openClient(server, ANA);
    expect(selectNewAssignmentCount(ana.query(), ANA)).toBe(1);
    server.removeFromProject(SECRET, ANA);
    await ana.engine.pull();
    expect(titlesIn(ana, { assigneeId: ANA })).toEqual([]);
    expect(selectNewAssignmentCount(ana.query(), ANA)).toBe(0);
  });
});

describe('client leak suite: initiatives and the timeline', () => {
  it('shows, counts and draws only the projects the person may see', async () => {
    const visible: Record<string, string[]> = {
      [OLGA]: [OPEN, SECRET, ARCHIVED, OTHER],
      [ANA]: [OPEN, SECRET, ARCHIVED],
      [BEN]: [OPEN],
      [CAL]: [],
    };
    for (const client of await everyone()) {
      const links = [...client.store.confirmed.initiative_project.values()].map((link) => link.project_id);
      expect(links.sort(), `${NAME[client.person]} holds the links`).toEqual(
        [...(visible[client.person] ?? [])].sort(),
      );
      for (const [where, page] of [
        ['the list of initiatives', <InitiativesPage key="list" workspace="acme" />],
        ['the initiative', <InitiativePage key="page" workspace="acme" initiativeId={INITIATIVE} />],
        ['the timeline', <TimelinePage key="timeline" workspace="acme" />],
      ] as const) {
        renderIn(client, page);
        const text = `${document.body.textContent}${document.body.innerHTML}`;
        expectNothingHidden(text, client, where);
        cleanup();
      }
      renderIn(client, <InitiativesPage workspace="acme" />);
      const row = screen.getByRole('row', { name: /Initiative of the workspace/ });
      expect(within(row).getByText(String(visible[client.person]?.length))).toBeTruthy();
      cleanup();
    }
  });
});

describe('client leak suite: search and the command menu', () => {
  const PROBES = [
    'zq-secret',
    'secret',
    'SECR-1',
    'secr-4',
    'zq-mine-secret',
    'zq-moved-in',
    'Comment zq-secret',
    'Description of Secret',
    'zq-archived',
    'ARCH-1',
    'zq-other',
    'OTHR-1',
    // The old ID of an issue that left a project they can't see.
    'SECR-3',
  ];

  it('search: no query finds an issue of a project the person may not see, by title, ID, old ID, description or comment', async () => {
    for (const client of await everyone()) {
      for (const probe of PROBES) {
        const hits = searchIssues(client.query(), client.person, probe);
        const text = hits.map((hit) => `${hit.key} ${hit.issue.title} ${hit.issue.description}`).join('\n');
        expectNothingHidden(text, client, `search for "${probe}"`);
      }
    }
    const [, ana, ben] = await everyone();
    expect(searchIssues((ana as Client).query(), ANA, 'zq-secret').length).toBeGreaterThan(0);
    expect(searchIssues((ben as Client).query(), BEN, 'zq-secret')).toEqual([]);
    expect(searchIssues((ben as Client).query(), BEN, 'SECR-1')).toEqual([]);
  });

  it('⌘K: the issue jump lists nothing hidden for someone who may not see it, whatever they type', async () => {
    const ben = await openClient(server, BEN);
    const user = userEvent.setup();
    renderIn(
      ben,
      <CommandMenuProvider>
        <IssueJumpCommands workspace="acme" />
        <button type="button">Page</button>
      </CommandMenuProvider>,
    );
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    for (const probe of ['zq-secret', 'SECR-1', 'zq-archived', 'zq-open']) {
      await user.clear(screen.getByRole('combobox'));
      await user.keyboard(probe);
      expectNothingHidden(dialog.textContent ?? '', ben, `the command menu for "${probe}"`);
    }
    expect(within(dialog).getAllByRole('option').length).toBeGreaterThan(0);
  });

  it('⌘K: the same menu, for someone who may see the private project, does find its issues', async () => {
    const ana = await openClient(server, ANA);
    const user = userEvent.setup();
    renderIn(
      ana,
      <CommandMenuProvider>
        <IssueJumpCommands workspace="acme" />
        <button type="button">Page</button>
      </CommandMenuProvider>,
    );
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('zq-secret-title');
    // The typed word is marked in the title (#460), so the title is in several nodes: the option's name is the whole.
    expect(await screen.findByRole('option', { name: /Secret zq-secret-title/ })).toBeTruthy();
  });
});

describe('client leak suite: direct URL and old-ID redirect', () => {
  const issueView = (client: Client, issueRef: string) =>
    render(
      <StoreProvider store={client.store}>
        <SyncIdentityProvider value={{ userId: client.person, workspaceId: W }}>
          <SyncEngineProvider value={client.engine}>
            <IssueView workspace="acme" issueRef={issueRef} />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
  const notFound = () => screen.queryByRole('heading', { level: 1, name: 'Not found' });

  it('direct URL: a private issue by its ID or its UUID is Not found for someone outside the project, and opens for a member', async () => {
    const ben = await openClient(server, BEN);
    for (const ref of [
      'SECR-1',
      ISSUES.secret,
      'ARCH-1',
      ISSUES.archived,
      'OTHR-1',
      ISSUES.other,
      'SECR-2',
      'NOPE-1',
    ]) {
      cleanup();
      issueView(ben, ref);
      await waitFor(() => expect(notFound(), ref).not.toBeNull());
      expectNothingHidden(document.body.textContent ?? '', ben, `the page of ${ref}`);
    }
    cleanup();
    issueView(ben, 'OPEN-1');
    expect(await screen.findByDisplayValue('Open zq-open-title')).toBeTruthy();

    const ana = await openClient(server, ANA);
    for (const ref of ['SECR-1', ISSUES.secret]) {
      cleanup();
      issueView(ana, ref);
      expect(await screen.findByDisplayValue('Secret zq-secret-title'), ref).toBeTruthy();
    }
  });

  it('direct URL: someone in no team sees Not found even for the open project, and nothing in the workspace', async () => {
    const cal = await openClient(server, CAL);
    for (const ref of ['OPEN-1', ISSUES.open, 'SECR-1']) {
      cleanup();
      issueView(cal, ref);
      await waitFor(() => expect(notFound(), ref).not.toBeNull());
    }
  });

  it('old-ID redirect: the old ID of an issue that left a private project, and the one that went into it, are Not found for someone outside it', async () => {
    const ben = await openClient(server, BEN);
    const query = ben.query();
    // SECR-3 was the issue that now is OPEN-3; OPEN-4 is the one that now is SECR-4.
    expect(selectIssueByKey(query, 'SECR-3')).toBeNull();
    expect(selectIssueByKey(query, 'OPEN-4')).toBeNull();
    expect(selectIssueByKey(query, 'SECR-4')).toBeNull();
    // The issue he may see is found by its current ID, and not by the old one that names the private project.
    expect(selectIssueByKey(query, 'OPEN-3')?.issue.id).toBe(ISSUES.movedOut);
    for (const ref of ['SECR-3', 'OPEN-4']) {
      cleanup();
      issueView(ben, ref);
      await waitFor(() => expect(notFound(), ref).not.toBeNull());
    }
    // A member of the private project follows both old IDs.
    const ana = await openClient(server, ANA);
    expect(selectIssueByKey(ana.query(), 'SECR-3')).toMatchObject({ moved: true, issue: { id: ISSUES.movedOut } });
    expect(selectIssueByKey(ana.query(), 'OPEN-4')).toMatchObject({ moved: true, issue: { id: ISSUES.movedIn } });
  });
});

describe('client leak suite: Activity, comments and the copied prompt', () => {
  /** The Activity lines of an issue, in the words the page shows. */
  const lines = (client: Client, issueId: string) =>
    selectThread(client.query(), issueId)
      .filter((item) => item.type === 'event')
      .map((item) => selectActivityLine(client.query(), item.id)?.text ?? '');

  it('Activity: the move entry of an issue that left a private project says "another project" to someone who may not see it', async () => {
    const ben = await openClient(server, BEN);
    const text = lines(ben, ISSUES.movedOut).join('\n');
    expect(text).toContain('moved the issue from another project');
    expectNothingHidden(text, ben, 'the Activity of the moved issue');
    const ana = await openClient(server, ANA);
    expect(lines(ana, ISSUES.movedOut).join('\n')).toMatch(/SECR-3/);
  });

  it('Activity: the entries of an issue in a private project are not in the copy of someone outside it, nor in what they read', async () => {
    for (const client of await everyone()) {
      for (const issueId of [ISSUES.secret, ISSUES.archived, ISSUES.other, ISSUES.mineSecret, ISSUES.movedIn]) {
        const hidden = !client.store.confirmed.issue.has(issueId);
        const thread = selectThread(client.query(), issueId);
        if (hidden) expect(thread, `${NAME[client.person]} has a thread of a hidden issue`).toEqual([]);
        expectNothingHidden(lines(client, issueId).join('\n'), client, 'Activity');
      }
    }
  });

  it('comments: the comments of a private issue are not in the copy of someone outside the project', async () => {
    for (const client of await everyone()) {
      const comments = [...client.store.confirmed.comment.values()].map((comment) => comment.body).join('\n');
      expectNothingHidden(comments, client, 'comments');
    }
    const ben = await openClient(server, BEN);
    expect(ben.query().ids('commentsByIssue', ISSUES.secret)).toEqual([]);
    const ana = await openClient(server, ANA);
    expect(ana.query().ids('commentsByIssue', ISSUES.secret).length).toBe(1);
  });

  it('copied prompt: nothing to copy for an issue of a private project, and no old ID or project of one in a prompt that can be built', async () => {
    const link = 'https://app.example/acme/issue/x';
    const ben = await openClient(server, BEN);
    for (const issueId of [ISSUES.secret, ISSUES.archived, ISSUES.other, ISSUES.mineSecret, ISSUES.movedIn]) {
      expect(buildIssuePrompt(ben.query(), { issueId, userId: BEN, link }), 'a hidden issue').toBeNull();
    }
    for (const issueId of [ISSUES.open, ISSUES.movedOut, ISSUES.mineOpen]) {
      const prompt = buildIssuePrompt(ben.query(), { issueId, userId: BEN, link });
      expect(prompt, 'a visible issue').not.toBeNull();
      expectNothingHidden(prompt ?? '', ben, 'the prompt');
    }
    // The open issue has a relation to a private issue (#430): Ben's prompt lists the one he sees both ends of, and the
    // one to the private issue is nowhere in it. Ana, who sees both, reads both.
    const benOpen = buildIssuePrompt(ben.query(), { issueId: ISSUES.open, userId: BEN, link }) ?? '';
    expect(benOpen).toContain('## Relations');
    expect(benOpen).toContain('- Related to: ');
    expect(benOpen).not.toContain('- Blocks: ');
    const ana = await openClient(server, ANA);
    const anaOpen = buildIssuePrompt(ana.query(), { issueId: ISSUES.open, userId: ANA, link }) ?? '';
    expect(anaOpen).toContain('- Blocks: ');
    expect(anaOpen).toContain('zq-secret-title');
    expect(buildIssuePrompt(ana.query(), { issueId: ISSUES.secret, userId: ANA, link })).toContain('zq-secret-title');
    // The same copy, asked in the name of someone who may not see the project, builds nothing.
    expect(buildIssuePrompt(ana.query(), { issueId: ISSUES.secret, userId: BEN, link })).toBeNull();
  });
});

describe('client leak suite: saved views', () => {
  const viewPage = (client: Client, viewId: string) =>
    renderIn(client, <SavedViewPage workspace="acme" viewId={viewId} />);
  const notFound = () => screen.queryByRole('heading', { level: 1, name: 'Not found' });

  it('a personal view is its owner’s only: nobody else holds it, and its address is Not found for everyone else, the owner of the workspace too', async () => {
    const personal = new Set<string>([VIEWS.anaSecret, VIEWS.benTeam]);
    for (const client of await everyone()) {
      const holds = [...client.store.confirmed.saved_view.keys()].filter((viewId) => personal.has(viewId));
      const mine = client.person === ANA ? [VIEWS.anaSecret] : client.person === BEN ? [VIEWS.benTeam] : [];
      expect(holds.sort(), NAME[client.person]).toEqual(mine);
      expect(textOf(client.store).includes('zq-view-secret')).toBe(client.person === ANA);
    }
    for (const person of [BEN, CAL, OLGA]) {
      cleanup();
      viewPage(await openClient(server, person), VIEWS.anaSecret);
      await waitFor(() => expect(notFound(), NAME[person]).not.toBeNull());
      expect(document.body.textContent?.includes('zq-view-secret')).toBe(false);
    }
  });

  // Shared with a team (#444, P5): the team's people receive it, the owners too, and nobody else.
  it('a view shared with a team is held by the team and the owners only, and the one of the private project by those who also see the project', async () => {
    const shared = [VIEWS.sharedOpen, VIEWS.sharedSecret, VIEWS.sharedOther];
    const held = async (person: string) =>
      [...(await openClient(server, person)).store.confirmed.saved_view.keys()]
        .filter((viewId) => shared.includes(viewId as never))
        .sort();
    expect(await held(OLGA), 'the owner').toEqual([...shared].sort());
    expect(await held(ANA), 'Ana, in the team and the private project').toEqual(
      [VIEWS.sharedOpen, VIEWS.sharedSecret].sort(),
    );
    expect(await held(BEN), 'Ben, in the team, not in the private project').toEqual([VIEWS.sharedOpen]);
    expect(await held(CAL), 'Cal, in no team').toEqual([]);
  });

  it('a person outside the team has no address for a shared view: Not found, and nothing of it on the page', async () => {
    for (const [person, viewId, hidden] of [
      [CAL, VIEWS.sharedOpen, 'zq-view-shared-open'],
      [BEN, VIEWS.sharedSecret, 'zq-view-shared-secret'],
      [ANA, VIEWS.sharedOther, 'zq-view-shared-other'],
    ] as const) {
      cleanup();
      viewPage(await openClient(server, person), viewId);
      await waitFor(() => expect(notFound(), NAME[person]).not.toBeNull());
      expect(document.body.textContent?.includes(hidden)).toBe(false);
    }
  });

  it('a shared view lists only the issues its reader can see, whatever its creator sees', async () => {
    // Ana made the view of the private project; Ben is in the team and holds neither the view nor an issue of it. A view of
    // the team shared by Ben lists, for Ana, the issues of the team's projects she sees.
    const ana = await openClient(server, ANA);
    viewPage(ana, VIEWS.sharedOpen);
    await screen.findByText('View zq-view-shared-open');
    expect(screen.queryByRole('button', { name: 'Update view' })).toBeNull();
    const text = document.body.textContent ?? '';
    for (const needle of IN_OTHER_TEAM) expect(text.includes(needle), `"${needle}" on the shared view`).toBe(false);
  });

  it('leaving the team takes the shared views away with the next pull, the person’s own included, and keeps a personal one', async () => {
    const ben = await openClient(server, BEN);
    expect(ben.store.confirmed.saved_view.has(VIEWS.sharedOpen)).toBe(true);
    server.removeFromTeam(T, BEN);
    expect((await ben.engine.pull()).status).toBe('pulled');
    expect(ben.store.confirmed.saved_view.has(VIEWS.sharedOpen)).toBe(false);
    expect(textOf(ben.store).includes('zq-view-shared')).toBe(false);
    // His personal view of the team is his, whether or not he is still in the team (F19).
    expect(ben.store.confirmed.saved_view.has(VIEWS.benTeam)).toBe(true);
  });

  it('losing the private project takes a shared view of it away, the creator’s own too', async () => {
    const ana = await openClient(server, ANA);
    expect(ana.store.confirmed.saved_view.has(VIEWS.sharedSecret)).toBe(true);
    server.removeFromProject(SECRET, ANA);
    expect((await ana.engine.pull()).status).toBe('pulled');
    expect(ana.store.confirmed.saved_view.has(VIEWS.sharedSecret)).toBe(false);
    expect(textOf(ana.store).includes('zq-view-shared-secret')).toBe(false);
    // Her personal view of the project stays and matches nothing (F19).
    expect(ana.store.confirmed.saved_view.has(VIEWS.anaSecret)).toBe(true);
  });

  it('a view of the private project lists its issues for its owner', async () => {
    viewPage(await openClient(server, ANA), VIEWS.anaSecret);
    expect(await screen.findByText('Secret zq-secret-title')).toBeTruthy();
  });

  it('a view of a lost project: the view stays, it lists no issue and names nothing of the project', async () => {
    const ana = await openClient(server, ANA);
    server.removeFromProject(SECRET, ANA);
    expect((await ana.engine.pull()).status).toBe('pulled');
    expect(ana.store.confirmed.saved_view.has(VIEWS.anaSecret)).toBe(true);
    viewPage(ana, VIEWS.anaSecret);
    await screen.findByText('View zq-view-secret');
    const text = document.body.textContent ?? '';
    for (const needle of IN_SECRET) expect(text.includes(needle), `"${needle}" on the page of the view`).toBe(false);
    expect(screen.queryByText('Secret zq-secret-title')).toBeNull();
  });
});

describe('client leak suite: losing access and being removed', () => {
  it('removed from the private project: the next pull purges its rows, and every read path comes back empty', async () => {
    const ana = await openClient(server, ANA);
    expect(textOf(ana.store)).toContain('zq-secret');
    server.removeFromProject(SECRET, ANA);
    const outcome = await ana.engine.pull();
    expect(outcome.status).toBe('pulled');
    const text = textOf(ana.store);
    for (const needle of [...IN_SECRET]) expect(text.includes(needle), `"${needle}" is still in the copy`).toBe(false);
    expect(searchIssues(ana.query(), ANA, 'zq-secret')).toEqual([]);
    expect(selectIssueByKey(ana.query(), 'SECR-1')).toBeNull();
    expect(selectIssueByKey(ana.query(), 'SECR-3')).toBeNull();
    expect(buildIssuePrompt(ana.query(), { issueId: ISSUES.secret, userId: ANA, link: 'x' })).toBeNull();
    expect(selectThread(ana.query(), ISSUES.secret)).toEqual([]);
    expect(linkedIn(ana)).toEqual([OPEN, ARCHIVED].sort());
    // The archived private project is another one: Ana is still in it.
    expect(text).toContain('zq-archived');
  });

  it('removed from the team: its projects, public and private, go with it, the people of the team too', async () => {
    const ben = await openClient(server, BEN);
    expect(textOf(ben.store)).toContain('zq-open');
    server.removeFromTeam(T, BEN);
    expect((await ben.engine.pull()).status).toBe('pulled');
    expectNothingHidden(textOf(ben.store), { ...ben, person: CAL } as Client, 'the copy of someone who left the team');
    expect(searchIssues(ben.query(), BEN, 'zq-open')).toEqual([]);
    expect(linkedIn(ben)).toEqual([]);
  });

  it('a project made private: someone outside it loses its issues at the next pull', async () => {
    const ben = await openClient(server, BEN);
    expect(searchIssues(ben.query(), BEN, 'zq-open').length).toBeGreaterThan(0);
    server.defineProject(OPEN, T, 'private', [ANA]);
    expect((await ben.engine.pull()).status).toBe('pulled');
    expect(searchIssues(ben.query(), BEN, 'zq-open')).toEqual([]);
    expect(selectIssueByKey(ben.query(), 'OPEN-1')).toBeNull();
  });

  it('removed from the workspace: the server answers 404, the engine says so once, and what the app then does leaves no local database', async () => {
    const dee = await openClient(server, DEE, { pull: false });
    // She was a member and held a copy; then she was removed.
    const outcome = await dee.engine.pull();
    expect(outcome.status).toBe('failed');
    await waitFor(() => expect(dee.removed.count).toBe(1));
    expect(dee.engine.canMutate).toBe(false);
    expect(textOf(dee.store)).toBe('');
    // What the app does on that signal (`SyncProvider`, ADR 0002 point 3): the whole database goes.
    dee.engine.close();
    await deleteLocalDatabase(DEE, W);
    expect((await listLocalDatabases()).filter((database) => database.userId === DEE)).toEqual([]);
    expect(await openLocalDatabase(DEE, W).then(({ db }) => db.issue.count())).toBe(0);
  });

  it('a member of another workspace: asking for this one is 404, like a workspace that does not exist, and holds nothing', async () => {
    const eve = await openClient(server, EVE, { pull: false });
    expect((await eve.engine.pull()).status).toBe('failed');
    await waitFor(() => expect(eve.removed.count).toBe(1));
    expect(textOf(eve.store)).toBe('');
  });

  it('the marker of a lost project: the count, the dot and "Mark all as seen" of My issues no longer see it', async () => {
    const ana = await openClient(server, ANA);
    expect(selectNewAssignmentCount(ana.query(), ANA)).toBe(1);
    server.removeFromProject(SECRET, ANA);
    expect((await ana.engine.pull()).status).toBe('pulled');
    // The marker is gone from the copy, so nothing counts it and nothing can mark it.
    expect([...ana.store.confirmed.assignment_marker.values()]).toEqual([]);
    expect(selectNewAssignmentCount(ana.query(), ANA)).toBe(0);
    renderIn(ana, <MyIssuesView workspace="acme" />);
    await screen.findByRole('heading', { level: 1, name: 'My issues' });
    expect(screen.queryByRole('button', { name: /mark all as seen/i })).toBeNull();
    expectNothingHidden(
      document.body.textContent ?? '',
      { ...ana, person: BEN } as Client,
      'My issues of Ana after the removal',
    );
  });

  it('the notifications of a lost project (P8): Ana holds only her own, they go with the project, her switches stay', async () => {
    const ana = await openClient(server, ANA);
    expect([...ana.store.confirmed.notification.keys()]).toEqual([NOTIFICATIONS.anaSecret]);
    expect([...ana.store.confirmed.issue_subscription.keys()]).toEqual([NOTIFICATIONS.anaSubscription]);
    expect([...ana.store.confirmed.issue_reminder.keys()]).toEqual([NOTIFICATIONS.anaReminder]);
    expect([...ana.store.confirmed.notification_preference.keys()]).toEqual([NOTIFICATIONS.anaSwitch]);
    expect(textOf(ana.store)).not.toContain('zq-note-ben');
    server.removeFromProject(SECRET, ANA);
    expect((await ana.engine.pull()).status).toBe('pulled');
    expect([...ana.store.confirmed.notification.values()]).toEqual([]);
    expect([...ana.store.confirmed.issue_subscription.values()]).toEqual([]);
    expect([...ana.store.confirmed.issue_reminder.values()]).toEqual([]);
    expect([...ana.store.confirmed.notification_preference.keys()]).toEqual([NOTIFICATIONS.anaSwitch]);
    expect(textOf(ana.store)).not.toContain('zq-note-secret');
  });

  it('the collapsed list groups (#449): Ana holds her own row and never Ben’s, and a lost project does not touch it', async () => {
    const ana = await openClient(server, ANA);
    expect([...ana.store.confirmed.group_collapse.keys()]).toEqual([GROUP_COLLAPSE.ana]);
    server.removeFromProject(SECRET, ANA);
    expect((await ana.engine.pull()).status).toBe('pulled');
    expect([...ana.store.confirmed.group_collapse.keys()]).toEqual([GROUP_COLLAPSE.ana]);
  });

  it('favorites (#699): Ana holds her own and never Ben’s, and one of a project she lost is listed nowhere', async () => {
    const ana = await openClient(server, ANA);
    const listed = () => selectFavorites(ana.query(), ANA, 'acme').map((entry) => entry.label);
    expect([...ana.store.confirmed.favorite.keys()]).toEqual([FAVORITES.anaSecret, FAVORITES.anaOpen]);
    expect(listed().join()).toContain('zq-secret');
    server.removeFromProject(SECRET, ANA);
    expect((await ana.engine.pull()).status).toBe('pulled');
    // The row holds only an id: it stays, and names nothing while she can't see the issue.
    expect([...ana.store.confirmed.favorite.keys()]).toEqual([FAVORITES.anaSecret, FAVORITES.anaOpen]);
    expect(listed()).toHaveLength(1);
    expectNothingHidden(listed().join(), { ...ana, person: BEN }, 'favorites');
  });

  it('a queued change to a private project is dropped with the purge, and never reaches the server', async () => {
    const ana = await openClient(server, ANA);
    const handle = await ana.engine.mutate('comment.create', {
      id: '01939000-0000-7000-8000-0000000000e1',
      issue_id: ISSUES.secret,
      body: 'zq-queued',
    });
    expect(handle.mutationId).toBeTruthy();
    server.removeFromProject(SECRET, ANA);
    expect(ana.engine.getStatus().pending).toBe(1);
    const outcome = await ana.engine.pull();
    expect(outcome.status).toBe('pulled');
    // Dropped with a notice, not sent: nothing is pending and the engine reported the rollback.
    await waitFor(() => expect(ana.engine.getStatus().pending).toBe(0));
    expect(ana.rollbacks.flat().length).toBe(1);
    expect(textOf(ana.store).includes('zq-queued')).toBe(false);
  });
});

describe('client leak suite: paths that are not shipped', () => {
  // Marked, not skipped silently (#212): each of these is a path of success criterion 2 or of the data model that the
  // web client does not have yet. When it ships, replace the todo with a test in the group above.
  it.todo('search by the server: there is no search route; the web client searches its local copy only, tested above');
});
