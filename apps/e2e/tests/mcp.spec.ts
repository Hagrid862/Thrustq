import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { dataOf, makeToken, startMcp, textOf } from '../support/mcp';
import { apiLog, appUrl } from '../support/stack';

// The MCP server of #406 (packages/mcp, docs/guides/mcp.md): the built `node dist/index.js` over stdio, against the
// production images, with tokens made by the person who signed in.

const READ_TOOLS = [
  'get_issue',
  'list_comments',
  'list_cycles',
  'list_issues',
  'list_labels',
  'list_members',
  'list_notifications',
  'list_projects',
  'list_statuses',
  'list_teams',
  'search_issues',
];
const WRITE_TOOLS = [
  'add_comment',
  'add_reaction',
  'add_relation',
  'assign_issue',
  'create_issue',
  'create_label',
  'mark_notifications_read',
  'remove_reaction',
  'remove_relation',
  'resolve_comment',
  'set_issue_status',
  'update_issue',
];

test('an agent creates, comments, moves and reads back an issue through the MCP server', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  const token = await makeToken(page, 'read_write');
  const mcp = await startMcp(token);
  try {
    const names = (await mcp.client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());

    const teams = dataOf(await mcp.call('list_teams')).items;
    expect(teams).toHaveLength(1);
    const created = dataOf(
      await mcp.call('create_issue', {
        title: 'Fix the login redirect',
        description: 'Steps to reproduce:\n\n1. Sign in\n2. Look at the address',
        team_id: teams[0].id,
        priority: 'high',
        idempotency_key: 'e2e-create-1',
      }),
    );
    expect(created).toMatchObject({ title: 'Fix the login redirect', status: expect.any(String), priority: 'high' });
    const key = created.key as string;
    expect(key).toMatch(/^[A-Z]+-1$/);
    expect(created.url).toBe(`${appUrl}/acme-rockets/issue/${key}`);

    // A retry with the same key finds the issue it made and does not make a second one.
    const again = dataOf(
      await mcp.call('create_issue', {
        title: 'Fix the login redirect',
        description: 'Steps to reproduce:\n\n1. Sign in\n2. Look at the address',
        team_id: teams[0].id,
        priority: 'high',
        idempotency_key: 'e2e-create-1',
      }),
    );
    expect(again.key).toBe(key);
    // The same key for another request makes nothing and says so (#581).
    const reused = await mcp.call('create_issue', {
      title: 'Another issue',
      team_id: teams[0].id,
      idempotency_key: 'e2e-create-1',
    });
    expect(reused.isError).toBe(true);
    expect(textOf(reused)).toMatch(/Nothing was changed/);

    await mcp.call('add_comment', { issue: key, body: 'Fixed in the next release.' });
    await mcp.call('set_issue_status', { issue: key, status: 'in_progress' });
    await mcp.call('assign_issue', { issue: key, assignee_id: 'me' });
    const updated = dataOf(
      await mcp.call('update_issue', {
        issue: key,
        description: 'Steps to reproduce: sign in.',
        description_version: created.description_version,
      }),
    );
    expect(updated.description_version).toBe(created.description_version + 1);

    // Reading back.
    const issue = dataOf(await mcp.call('get_issue', { issue: key }));
    expect(issue).toMatchObject({
      key,
      status: 'in_progress',
      priority: 'high',
      description: 'Steps to reproduce: sign in.',
      comments: { items: [{ body: 'Fixed in the next release.' }], next_cursor: null },
    });
    expect(issue.assignee.id).toBe(dataOf(await mcp.call('list_members')).items[0].user_id);

    // A label the agent needs, and the statuses to choose from; a taken name (any case) is a clear sentence.
    const statuses = dataOf(await mcp.call('list_statuses'));
    expect(statuses.statuses.map((status: { id: string }) => status.id)).toEqual([
      'triage',
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      'done',
      'canceled',
      'duplicate',
    ]);
    expect(statuses.priorities.length).toBeGreaterThan(0);
    const label = dataOf(await mcp.call('create_label', { name: 'Regression', color: 'orange' }));
    expect(label).toMatchObject({ name: 'Regression', color: 'orange' });
    expect(dataOf(await mcp.call('list_labels')).items.map((item: { id: string }) => item.id)).toContain(label.id);
    const taken = await mcp.call('create_label', { name: 'regression', color: 'red' });
    expect(taken.isError).toBe(true);
    expect(textOf(taken)).toMatch(/exists already/);
    const labelled = dataOf(await mcp.call('update_issue', { issue: key, add_label_ids: [label.id] }));
    expect(labelled.labels).toEqual(['Regression']);

    const listed = dataOf(await mcp.call('list_issues', { status: ['in_progress'], assignee_id: ['me'] }));
    expect(listed.items.map((item: { key: string }) => item.key)).toEqual([key]);
    const found = dataOf(await mcp.call('search_issues', { q: 'login redirect' }));
    expect(found.items.map((item: { key: string }) => item.key)).toEqual([key]);

    // The web API's own view of it: the writes were the person's, with Activity, by the same rules as the app.
    const viaApi = await (await page.request.get(`/api/issues/${key}`)).json();
    expect(viaApi.activity.items.map((entry: { kind: string }) => entry.kind)).toEqual(
      expect.arrayContaining(['issue_created', 'status_changed']),
    );
    expect(viaApi.comments.items[0].author.id).toBe(issue.assignee.id);

    // The token is nowhere: not in an answer, not in the server's log, not in the API's.
    expect(mcp.answers.join('\n')).not.toContain(token);
    expect(mcp.stderr()).not.toContain(token);
    expect(mcp.stderr()).toMatch(/ready, read and write access/);
    expect(await apiLog()).not.toContain(token);
  } finally {
    await mcp.close();
  }
});

test('a read token lists only the read tools and a write attempt is refused', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  const token = await makeToken(page, 'read');
  const mcp = await startMcp(token);
  try {
    const names = (await mcp.client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(READ_TOOLS);
    expect(mcp.stderr()).toMatch(/ready, read only access/);

    const teams = dataOf(await mcp.call('list_teams')).items;
    const refused = await mcp.call('create_issue', { title: 'Nope', team_id: teams[0].id });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/create_issue not found/);

    // Nothing was made.
    expect(dataOf(await mcp.call('list_issues')).items).toEqual([]);
    expect(mcp.answers.join('\n')).not.toContain(token);
    expect(mcp.stderr()).not.toContain(token);
    expect(await apiLog()).not.toContain(token);
  } finally {
    await mcp.close();
  }
});

test('a token Thrustq rejects stops the server with a plain sentence and no stack', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  const real = await makeToken(page, 'read');
  // The right shape, but not a token Thrustq knows: the last character changed.
  const unknown = `${real.slice(0, -1)}${real.endsWith('A') ? 'B' : 'A'}`;
  const failure = await startMcp(unknown).catch((error: Error & { stderr: string }) => error);
  expect(failure).toBeInstanceOf(Error);
  const { stderr } = failure as Error & { stderr: string };
  expect(stderr).toMatch(/thrustq-mcp: Thrustq rejected the API token: it is wrong, expired or revoked/);
  expect(stderr).not.toMatch(/\n\s+at /);
  expect(stderr).not.toContain(unknown);
  expect(stderr).not.toContain(real);
});
