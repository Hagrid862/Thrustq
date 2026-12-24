import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apiErrorSchema } from '../api-error.js';
import {
  mutationResultSchema,
  parsePullResponse,
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
  SYNC_LIMITS,
} from './messages.js';
import { mutationRegistry } from './mutations.js';
import { syncChangeSchema } from './rows.js';

const spec = readFileSync(new URL('../../../../docs/architecture/sync-protocol.md', import.meta.url), 'utf8');
const examples = [...spec.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1] ?? '') as object);

const workspaceId = '01939000-0000-7000-8000-000000000001';
const clientId = '01939000-0000-7000-8000-00000000c1a1';
const issueId = '01939000-0000-7000-8000-0000000000d1';
const mutationId = '0193a000-0000-7000-8000-000000000101';

/** Which schema a JSON example of the spec is an instance of. */
function kind(example: object): string {
  if ('mutation' in example) return 'rejection example';
  if ('requestId' in example) return 'error body';
  if ('held' in example) return 'pull request';
  if ('mutations' in example) return 'push request';
  if ('results' in example) return 'push response';
  if ('type' in example) return 'pull response';
  if ('op' in example) return 'change';
  throw new Error(`An example of an unknown kind: ${JSON.stringify(example).slice(0, 80)}`);
}

describe('the examples of the sync protocol spec', () => {
  it('are all found', () => {
    expect(examples.length).toBeGreaterThanOrEqual(30);
  });

  it.each(examples.map((example) => [kind(example), example] as const))('%s is valid', (exampleKind, example) => {
    switch (exampleKind) {
      case 'pull request':
        return void pullRequestSchema.parse(example);
      case 'push request':
        return void pushRequestSchema.parse(example);
      case 'pull response':
        return void pullResponseSchema.parse(example);
      case 'push response':
        return void pushResponseSchema.parse(example);
      case 'change':
        return void syncChangeSchema.parse(example);
      case 'error body':
        return void apiErrorSchema.parse(example);
      default: {
        // A rejection example: the mutation's arguments are valid exactly when the code isn't about them.
        const { mutation, result } = example as { mutation: { name: string; args: unknown }; result: unknown };
        const parsed = mutationResultSchema.parse(result);
        const definition = mutationRegistry.get(mutation.name);
        expect(parsed.status).toBe('rejected');
        if (parsed.status !== 'rejected') return;
        if (parsed.code === 'unknown_mutation') return void expect(definition).toBeUndefined();
        expect(definition?.args.safeParse(mutation.args).success).toBe(parsed.code !== 'validation_failed');
      }
    }
  });

  it('show every rejection code once', () => {
    const codes = examples
      .filter((example) => 'mutation' in example)
      .map((example) => (example as unknown as { result: { code: string } }).result.code);
    expect(new Set(codes).size).toBe(17);
  });
});

describe('pull', () => {
  const request = { protocol_version: 1, workspace_id: workspaceId, cursor: null, held: { teams: [], projects: [] } };

  it('needs empty held lists without a cursor', () => {
    expect(pullRequestSchema.safeParse(request).success).toBe(true);
    const held = { teams: [], projects: ['01939000-0000-7000-8000-0000000000c1'] };
    const result = pullRequestSchema.safeParse({ ...request, held });
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['held']]);
    expect(pullRequestSchema.safeParse({ ...request, cursor: '1042', held }).success).toBe(true);
  });

  it('refuses unknown keys, other versions and repeated scopes', () => {
    expect(pullRequestSchema.safeParse({ ...request, since: 0 }).success).toBe(false);
    expect(pullRequestSchema.safeParse({ ...request, protocol_version: 2 }).success).toBe(false);
    const id = '01939000-0000-7000-8000-0000000000c1';
    const held = { teams: [], projects: [id, id] };
    expect(pullRequestSchema.safeParse({ ...request, cursor: '1', held }).success).toBe(false);
  });

  it('refuses an upsert whose row has another id', () => {
    const row = {
      id: '01939000-0000-7000-8000-0000000000e9',
      team_id: issueId,
      user_id: issueId,
      created_at: '2026-12-08T09:00:00.000Z',
    };
    expect(syncChangeSchema.safeParse({ entity: 'team_member', id: issueId, op: 'upsert', row }).success).toBe(false);
    expect(syncChangeSchema.safeParse({ entity: 'team_member', id: row.id, op: 'upsert', row }).success).toBe(true);
  });

  it('is read by a client that ignores unknown keys and entities', () => {
    const body = {
      type: 'changes',
      cursor: '7',
      purge: { teams: [], projects: [] },
      bootstrap: { workspace: false, teams: [], projects: [] },
      changes: [
        { entity: 'attachment', id: issueId, op: 'delete' },
        { entity: 'comment', id: issueId, op: 'delete', reason: 'later' },
      ],
      poke_after: 5,
    };
    expect(pullResponseSchema.safeParse(body).success).toBe(false);
    expect(parsePullResponse(body)).toEqual({
      type: 'changes',
      cursor: '7',
      purge: { teams: [], projects: [] },
      bootstrap: { workspace: false, teams: [], projects: [] },
      changes: [{ entity: 'comment', id: issueId, op: 'delete' }],
    });
    expect(parsePullResponse({ type: 'reset', reason: 'cursor_ahead' })).toEqual({
      type: 'reset',
      reason: 'cursor_ahead',
    });
    expect(() => parsePullResponse({ type: 'later' })).toThrow();
  });
});

describe('push', () => {
  const mutation = { mutation_id: mutationId, name: 'issue.set_status', args: { issue_id: issueId, status: 'done' } };
  const request = { protocol_version: 1, workspace_id: workspaceId, client_id: clientId, mutations: [mutation] };

  it('checks the envelope only, so bad arguments reject one mutation later', () => {
    expect(pushRequestSchema.safeParse(request).success).toBe(true);
    const unknown = { ...mutation, name: 'issue.set_status_v9', args: { anything: true } };
    expect(pushRequestSchema.safeParse({ ...request, mutations: [unknown] }).success).toBe(true);
  });

  it('takes 1 to 100 mutations', () => {
    expect(pushRequestSchema.safeParse({ ...request, mutations: [] }).success).toBe(false);
    const many = Array.from({ length: SYNC_LIMITS.mutationsPerPush + 1 }, () => mutation);
    expect(pushRequestSchema.safeParse({ ...request, mutations: many }).success).toBe(false);
  });

  it('needs UUID v7 client and mutation IDs, and a short name', () => {
    expect(pushRequestSchema.safeParse({ ...request, client_id: '01939000-0000-4000-8000-00000000c1a1' }).success).toBe(
      false,
    );
    const long = { ...mutation, name: 'x'.repeat(65) };
    expect(pushRequestSchema.safeParse({ ...request, mutations: [long] }).success).toBe(false);
    const noArgs = { mutation_id: mutationId, name: 'assignment.mark_all_seen' };
    expect(pushRequestSchema.safeParse({ ...request, mutations: [noArgs] }).success).toBe(false);
  });

  it('answers errors only as internal_error', () => {
    const error = { mutation_id: mutationId, status: 'error', code: 'not_found', message: 'Not found' };
    expect(mutationResultSchema.safeParse(error).success).toBe(false);
  });
});
