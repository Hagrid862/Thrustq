import { readFileSync } from 'node:fs';
import type { Mapping } from '../../import-core/src/index.ts';
import { FIXTURES } from './fake-linear.ts';
import { LinearClient, type LinearData, readLinear } from './linear.ts';

// What the tests share: the recorded fixtures behind a fake Linear server, and the in-memory Thrustq API of the core
// (import-core/src/test-support.ts).

export { FakeThrustq, TOKEN } from '../../import-core/src/test-support.ts';
export { FAKE_LINEAR_KEY, startFakeLinear } from './fake-linear.ts';

/** The mapping of the fixtures (`fixtures/mapping.json`): the Core team of `FakeThrustq` and its API and WEB projects. */
export const MAPPING = JSON.parse(readFileSync(`${FIXTURES}mapping.json`, 'utf8')) as Mapping;

/** Reads the fixtures through the real client and the fake server at `url`. */
export async function readFixtures(
  url: string,
  apiKey: string,
  teams: readonly string[] | null = null,
): Promise<LinearData> {
  return readLinear(new LinearClient({ url, apiKey, sleep: async () => {} }), teams);
}
