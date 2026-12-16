import { readFileSync } from 'node:fs';
import type { Mapping } from '../../import-core/src/index.ts';
import { FIXTURES } from './fake-jira.ts';
import { JiraClient, type JiraData, type JiraScope, readJira } from './jira.ts';

// What the tests share: the recorded fixtures behind a fake Jira server, and the in-memory Thrustq API of the core
// (import-core/src/test-support.ts).

export { FakeThrustq, TOKEN } from '../../import-core/src/test-support.ts';
export { FAKE_JIRA_EMAIL, FAKE_JIRA_TOKEN, startFakeJira } from './fake-jira.ts';

/** The mapping of the fixtures (`fixtures/mapping.json`): the Core team of `FakeThrustq` and its API and WEB projects. */
export const MAPPING = JSON.parse(readFileSync(`${FIXTURES}mapping.json`, 'utf8')) as Mapping;

/** Reads the fixtures through the real client and the fake server at `url`. */
export async function readFixtures(
  url: string,
  credentials: { readonly email: string; readonly apiToken: string },
  scope: JiraScope = { projects: null, jql: null },
): Promise<JiraData> {
  return readJira(new JiraClient({ baseUrl: url, ...credentials, sleep: async () => {} }), url, scope);
}
