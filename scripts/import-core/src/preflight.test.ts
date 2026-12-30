import { describe, expect, it } from 'vitest';
import { ThrustqClient } from './client.ts';
import { type PreflightOptions, preflight } from './preflight.ts';
import { FakeThrustq, TOKEN } from './test-support.ts';
import type { Mapping } from './text.ts';

const MAPPING: Mapping = { triageTeam: 'Core', projects: { bug: 'API' } };

function setup(token = TOKEN) {
  const fake = new FakeThrustq();
  const client = new ThrustqClient({ baseUrl: 'http://127.0.0.1:3000', token, fetch: fake.fetch });
  const check = (mode: PreflightOptions['mode'], mapping = MAPPING, workspaceId: string | null = null) =>
    preflight(client, mapping, { mode, workspaceId });
  return { fake, check };
}

describe('the checks before the source is read', () => {
  it('passes with a token that may write, and only reads', async () => {
    const { fake, check } = setup();
    await check('import');
    await check('dry-run', MAPPING, fake.workspaceId.toUpperCase());
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
  });

  it('refuses a token that Thrustq does not accept', async () => {
    const { check } = setup(`${TOKEN}x`);
    await expect(check('dry-run')).rejects.toThrow(/does not accept THRUSTQ_TOKEN/);
  });

  it('refuses a read token for an import, not for a dry run or a verify', async () => {
    const { fake, check } = setup();
    fake.tokenScope = 'read';
    await expect(check('import')).rejects.toThrow(/can only read/);
    await check('dry-run');
    await check('verify');
  });

  it('leaves the scope to the first write when Thrustq cannot tell it', async () => {
    const { fake, check } = setup();
    fake.failWhen = (_method, path) =>
      path === '/api/tokens/self' ? new Response('{"code":"not_found"}', { status: 404 }) : null;
    await check('import');
  });

  it('says every problem of the mapping, which a verify does not need', async () => {
    const { check } = setup();
    const wrong = { triageTeam: 'Nobody', projects: { bug: 'Nothing' } };
    await expect(check('dry-run', wrong)).rejects.toThrow(/no team called "Nobody"[\s\S]*no project called "Nothing"/);
    await check('verify', wrong);
  });

  it('refuses a workspace the person is not in', async () => {
    const { check } = setup();
    await expect(check('verify', MAPPING, '99999999-9999-4999-8999-999999999999')).rejects.toThrow(/no workspace/);
  });
});
