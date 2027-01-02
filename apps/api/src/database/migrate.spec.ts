import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { databaseUrl, withAdminConnection } from '../test/postgres.js';
import { applyMigrations } from './migrate.js';

const config = inject('testDatabase');

describe.runIf(config)('applyMigrations', { timeout: 30_000 }, () => {
  const adminUrl = config?.adminUrl ?? '';
  // An empty database, not a copy of the template: this tests the migrations themselves.
  const name = `thrustq_test_${randomBytes(6).toString('hex')}`;

  afterAll(() =>
    withAdminConnection(adminUrl, (client) => client.query(`drop database if exists "${name}" with (force)`)),
  );

  it('migrates an empty database, and a second run changes nothing', async () => {
    const url = databaseUrl(adminUrl, name);
    await withAdminConnection(adminUrl, (client) => client.query(`create database "${name}"`));
    await applyMigrations(url);
    const applied = await countApplied(url);
    expect(applied).toBeGreaterThan(0);

    await applyMigrations(url);
    expect(await countApplied(url)).toBe(applied);
    const tables = await withAdminConnection(url, (client) =>
      client.query<{ name: string }>(
        `select table_name as name from information_schema.tables where table_schema = 'public'`,
      ),
    );
    expect(tables.rows.map((row) => row.name).sort()).toEqual([
      'activity_event',
      'activity_event_ref',
      'api_token',
      'assignment_marker',
      'attachment',
      'attachment_blob',
      'attachment_trash',
      'change',
      'client_mutation_result',
      'comment',
      'comment_search',
      'cycle',
      'dashboard',
      'document',
      'document_comment',
      'document_template',
      'document_version',
      'due_notice',
      'favorite',
      'git_settings',
      'github_account',
      'github_app',
      'github_integration',
      'github_linkback',
      'github_pull_request',
      'github_state',
      'github_sync',
      'github_synced_comment',
      'github_synced_issue',
      'group_collapse',
      'initiative',
      'initiative_project',
      'initiative_update',
      'invitation',
      'issue',
      'issue_alias',
      'issue_git_link',
      'issue_github',
      'issue_import',
      'issue_import_link',
      'issue_label',
      'issue_relation',
      'issue_reminder',
      'issue_search',
      'issue_subscription',
      'issue_template',
      'label',
      'milestone',
      'notification',
      'notification_preference',
      'page_notification',
      'page_subscription',
      'picture',
      'project',
      'project_member',
      'project_update',
      'project_update_comment',
      'project_update_reaction',
      'push_device',
      'push_subscription',
      'rate_limit_counter',
      'reaction',
      'saved_view',
      'sentry_integration',
      'sentry_issue_link',
      'session',
      'sign_in_request',
      'team',
      'team_git_automation',
      'team_member',
      'team_status',
      'user',
      'visible_project',
      'visible_team',
      'webhook',
      'webhook_delivery',
      'workspace',
      'workspace_counter',
      'workspace_member',
    ]);
  });

  it('installs pg-boss’s schema, which Drizzle never sees', async () => {
    const url = databaseUrl(adminUrl, name);
    const version = () =>
      withAdminConnection(url, (client) => client.query<{ version: number }>('select version from pgboss.version'));
    const installed = (await version()).rows;
    expect(installed).toHaveLength(1);
    expect(installed[0]?.version).toBeGreaterThan(0);
    // Drizzle's journal records only our own migrations.
    expect(await countApplied(url)).toBe(
      (await import('../../migrations/meta/_journal.json', { with: { type: 'json' } })).default.entries.length,
    );
  });
});

async function countApplied(url: string): Promise<number> {
  const result = await withAdminConnection(url, (client) =>
    client.query<{ count: number }>('select count(*)::int as count from drizzle.__drizzle_migrations'),
  );
  return result.rows[0]?.count ?? 0;
}
