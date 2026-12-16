import type { GhComment, GhData, GhIssue } from './github.ts';
import type { Mapping } from './plan.ts';

// What the tests share: GitHub data made by hand. The in-memory Thrustq API is the core's (import-core/src/test-support.ts).

export const REPO = 'acme/widgets';
export { FakeThrustq, TOKEN } from '../../import-core/src/test-support.ts';

export function issue(number: number, patch: Partial<GhIssue> = {}): GhIssue {
  return {
    number,
    title: `Issue ${number}`,
    body: `Body of ${number}`,
    state: 'open',
    stateReason: null,
    url: `https://github.com/${REPO}/issues/${number}`,
    createdAt: '2026-12-01T09:00:00Z',
    closedAt: null,
    author: 'ada',
    assignees: [],
    labels: [],
    parentNumber: null,
    ...patch,
  };
}

export function comment(id: number, issueNumber: number, body = `Comment ${id}`): GhComment {
  return {
    id,
    issueNumber,
    author: 'grace',
    createdAt: `2026-12-02T10:${String(id % 60).padStart(2, '0')}:00Z`,
    url: `https://github.com/${REPO}/issues/${issueNumber}#issuecomment-${id}`,
    body,
  };
}

export const data = (issues: GhIssue[], comments: GhComment[] = [], pullRequests = 0): GhData => ({
  issues,
  comments,
  pullRequests,
});

export const MAPPING: Mapping = { triageTeam: 'Core', projects: { backend: 'API', frontend: 'WEB' } };
