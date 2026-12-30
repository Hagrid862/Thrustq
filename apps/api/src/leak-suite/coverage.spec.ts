import { existsSync, readFileSync } from 'node:fs';
import { mutationRegistry, syncEntities } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { syncScopeOf } from '../sync/change-scope.js';
import { notImplementedMutations } from '../sync/handlers/index.js';
import { ownerCases } from './owner-cases.js';
import { MUTATIONS, ROUTES } from './paths.js';

// The guard of the leak suite (#211): it needs no database. A route of the contract, a mutation of the registry or a
// synced entity that the suite doesn't know about fails here, so a new read path can't ship without somebody deciding
// who may see it and where its leak test is.

const contract = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8')) as {
  paths: Record<string, Record<string, unknown>>;
};
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.keys(item)
    .filter((method) => METHODS.includes(method))
    .map((method) => `${method.toUpperCase()} ${path}`),
);

const here = (file: string) => new URL(`./${file}`, import.meta.url);

describe('leak suite: nothing that reads or changes workspace data is left out', () => {
  it('knows every route of the OpenAPI contract, and no route that is gone', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...operations].sort());
  });

  it('names a test file for every route that returns workspace data or changes it, and that file names the route', () => {
    for (const [route, entry] of Object.entries(ROUTES)) {
      if (['read', 'owner', 'write', 'token'].includes(entry.kind)) {
        expect(entry.testedIn, `${route} is a ${entry.kind} route: say where its leak test is`).not.toBeNull();
      }
      if (!entry.testedIn) continue;
      expect(existsSync(here(entry.testedIn)), `${route}: ${entry.testedIn} does not exist`).toBe(true);
      expect(
        readFileSync(here(entry.testedIn), 'utf8').includes(route),
        `${entry.testedIn} must name "${route}" in the title of its tests`,
      ).toBe(true);
    }
  });

  it('knows every mutation of the registry, and one still called not built has no handler', () => {
    expect(Object.keys(MUTATIONS).sort()).toEqual([...mutationRegistry.names].sort());
    // A mutation that gets its handler must be classified: this fails for one that is still `not_built`.
    const notBuilt = Object.entries(MUTATIONS)
      .filter(([, kind]) => kind === 'not_built')
      .map(([name]) => name);
    for (const name of notBuilt) {
      expect(notImplementedMutations as readonly string[], `${name} has a handler now: classify it`).toContain(name);
    }
  });

  it('has a case in the owner matrix for every owner mutation, and for nothing else', () => {
    const owner = Object.entries(MUTATIONS)
      .filter(([, kind]) => kind === 'owner')
      .map(([name]) => name);
    expect(ownerCases.map((ownerCase) => ownerCase.name).sort()).toEqual(owner.sort());
  });

  it('has a scope for every synced entity, so that pull filters it: a new entity fails here, and in the world of pull-paths.spec.ts', () => {
    expect(Object.keys(syncScopeOf).sort()).toEqual([...syncEntities].sort());
  });

  it('returns an issue, comment, alias, Activity entry or search result from no route that is not listed here', () => {
    // Pull carries them to the web app; these are the routes that answer with them as plain JSON (#405). A new route
    // that returns workspace data fails this until somebody adds it, here and in `paths.ts`.
    // Adding a file (#701) answers with the file's own data, nothing of the issue: `rest-paths.spec.ts` tests it.
    const issueRoutes = operations.filter(
      (route) => /search|issue|comment|activity|alias/i.test(route) && !route.endsWith('/attachments'),
    );
    expect(issueRoutes.sort()).toEqual(
      [
        'DELETE /api/issues/{idOrKey}/comments/{commentId}/resolution',
        'DELETE /api/issues/{idOrKey}/labels/{labelId}',
        'DELETE /api/issues/{idOrKey}/reactions/{emoji}',
        'DELETE /api/issues/{idOrKey}/relations/{relationId}',
        'GET /api/issues/{idOrKey}',
        'GET /api/issues/{idOrKey}/activity',
        'GET /api/issues/{idOrKey}/comments',
        'GET /api/workspaces/{workspaceId}/issues',
        'GET /api/workspaces/{workspaceId}/search',
        'PATCH /api/issues/{idOrKey}',
        'POST /api/issues/{idOrKey}/comments',
        'POST /api/issues/{idOrKey}/labels',
        'POST /api/issues/{idOrKey}/move',
        'POST /api/issues/{idOrKey}/relations',
        'POST /api/workspaces/{workspaceId}/issues',
        'PUT /api/issues/{idOrKey}/comments/{commentId}/resolution',
        'PUT /api/issues/{idOrKey}/reactions/{emoji}',
        'DELETE /api/issues/{idOrKey}',
        'GET /api/documents/{documentId}/comments',
        'POST /api/documents/{documentId}/comments',
        'PATCH /api/document-comments/{commentId}',
        'DELETE /api/document-comments/{commentId}',
        'PUT /api/document-comments/{commentId}/resolution',
        'DELETE /api/document-comments/{commentId}/resolution',
        'PUT /api/document-comments/{commentId}/reactions/{emoji}',
        'DELETE /api/document-comments/{commentId}/reactions/{emoji}',
        'POST /api/issues/{idOrKey}/restore',
        'PUT /api/issues/{idOrKey}/archive',
        'DELETE /api/issues/{idOrKey}/archive',
        'POST /api/issues/{idOrKey}/duplicate',
        'PUT /api/issues/{idOrKey}/duplicate-of',
        'PATCH /api/issues/{idOrKey}/comments/{commentId}',
        'DELETE /api/issues/{idOrKey}/comments/{commentId}',
        'PUT /api/issues/{idOrKey}/reminder',
        'DELETE /api/issues/{idOrKey}/reminder',
        'PUT /api/issues/{idOrKey}/subscription',
        'DELETE /api/issues/{idOrKey}/subscription',
        'GET /api/issues/{idOrKey}/git-links',
        'GET /api/project-updates/{updateId}/comments',
        'POST /api/project-updates/{updateId}/comments',
        'PATCH /api/project-update-comments/{commentId}',
        'DELETE /api/project-update-comments/{commentId}',
      ].sort(),
    );
    const reads = Object.entries(ROUTES)
      .filter(([, entry]) => entry.kind === 'read')
      .map(([route]) => route);
    expect(reads).toContain('POST /api/sync/pull');
    // Every one of them is tested as people with and without access to the private project, in the file of the issue
    // API or of the resource API (#713).
    // The documents' trash (#710) names documents only; `rest-paths.spec.ts` tests it.
    const workspaceReads = reads.filter(
      (route) => route.startsWith('GET /api/workspaces/') && !route.endsWith('/documents/trash'),
    );
    for (const route of [...issueRoutes, ...workspaceReads]) {
      expect(['issue-api-paths.spec.ts', 'resource-api-paths.spec.ts'], route).toContain(ROUTES[route]?.testedIn);
    }
  });
});
