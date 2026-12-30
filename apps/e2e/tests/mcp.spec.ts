import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { dataOf, makeToken, startMcp, textOf } from '../support/mcp';
import { apiLog, appUrl } from '../support/stack';

// The MCP server of #406 (packages/mcp, docs/guides/mcp.md): the built `node dist/index.js` over stdio, against the
// production images, with tokens made by the person who signed in.

const READ_TOOLS = [
  'get_attachment',
  'get_cycle',
  'get_cycle_progress',
  'get_document',
  'get_initiative',
  'get_issue',
  'get_project',
  'get_team',
  'list_attachments',
  'list_comments',
  'list_cycles',
  'list_dashboards',
  'list_document_comments',
  'list_document_versions',
  'list_documents',
  'list_git_links',
  'list_initiatives',
  'list_issues',
  'list_labels',
  'list_members',
  'list_notifications',
  'list_project_update_comments',
  'list_project_updates',
  'list_projects',
  'list_statuses',
  'list_teams',
  'list_templates',
  'list_trash',
  'list_views',
  'search_issues',
];
const WRITE_TOOLS = [
  'add_comment',
  'add_member',
  'add_reaction',
  'add_relation',
  'assign_issue',
  'create_document',
  'create_issue',
  'create_label',
  'create_project',
  'create_team',
  'delete_issue',
  'delete_item',
  'delete_team_status',
  'duplicate_issue',
  'edit_comment',
  'end_cycle',
  'mark_duplicate',
  'mark_notifications_read',
  'merge_labels',
  'move_issue',
  'move_document',
  'remove_reaction',
  'remove_member',
  'rename_team',
  'remove_relation',
  'reorder_team_statuses',
  'resolve_comment',
  'resolve_document_comment',
  'restore_document',
  'restore_issue',
  'save_document_comment',
  'save_initiative',
  'save_initiative_update',
  'save_milestone',
  'save_project_update',
  'save_project_update_comment',
  'save_team_status',
  'save_template',
  'save_view',
  'save_dashboard',
  'set_initiative_project',
  'set_issues_cycle',
  'set_issue_archived',
  'set_issue_status',
  'set_notification_archived',
  'set_project_archived',
  'set_reaction',
  'set_reminder',
  'set_subscription',
  'snooze_notification',
  'update_cycle',
  'update_document',
  'update_issue',
  'update_label',
  'update_project',
  'update_team_settings',
  'upload_attachment',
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

test('the hosted endpoint answers a token through the web app, and nobody else', async ({ page, request }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  const token = await makeToken(page, 'read_write');
  const send = (method: string, params: object, authorization = `Bearer ${token}`) =>
    request.post(`${appUrl}/api/mcp`, {
      headers: { Authorization: authorization, Accept: 'application/json, text/event-stream' },
      data: { jsonrpc: '2.0', id: 1, method, params },
    });

  const listed = await send('tools/list', {});
  expect(listed.status()).toBe(200);
  const names = (await listed.json()).result.tools.map((tool: { name: string }) => tool.name).sort();
  expect(names).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
  // A tool call goes from the API to itself inside its container.
  const teams = await (await send('tools/call', { name: 'list_teams', arguments: {} })).json();
  expect(teams.result.isError).toBeFalsy();

  expect((await send('tools/list', {}, 'Bearer tq_pat_unknown')).status()).toBe(401);
  expect((await request.get(`${appUrl}/api/mcp`)).status()).toBe(405);
  expect(await apiLog()).not.toContain(token);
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
