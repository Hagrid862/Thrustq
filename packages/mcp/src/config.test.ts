import { describe, expect, it } from 'vitest';
import { ConfigError, readConfig } from './config.js';
import { CANARY } from './test-support.js';

const env = { THRUSTQ_URL: 'https://thrustq.example.com/', THRUSTQ_TOKEN: CANARY };

describe('readConfig', () => {
  it('reads the address and the token, and drops the trailing slash', () => {
    expect(readConfig(env)).toEqual({ baseUrl: 'https://thrustq.example.com', token: CANARY });
  });

  it('allows plain http for this machine only', () => {
    expect(readConfig({ ...env, THRUSTQ_URL: 'http://localhost:3200' }).baseUrl).toBe('http://localhost:3200');
    expect(readConfig({ ...env, THRUSTQ_URL: 'http://127.0.0.1:3200' }).baseUrl).toBe('http://127.0.0.1:3200');
    expect(() => readConfig({ ...env, THRUSTQ_URL: 'http://thrustq.example.com' })).toThrow(/https/);
  });

  it.each([
    [{ ...env, THRUSTQ_URL: undefined }, /THRUSTQ_URL is not set/],
    [{ ...env, THRUSTQ_TOKEN: undefined }, /THRUSTQ_TOKEN is not set/],
    [{ ...env, THRUSTQ_URL: 'thrustq' }, /not a web address/],
    [{ ...env, THRUSTQ_URL: 'https://me:secret@thrustq.example.com' }, /user name or password/],
    [{ ...env, THRUSTQ_TOKEN: 'not-a-token' }, /not a Thrustq API token/],
  ])('refuses %# with a plain sentence', (settings, message) => {
    expect(() => readConfig(settings)).toThrow(ConfigError);
    expect(() => readConfig(settings)).toThrow(message);
  });

  it('never repeats the token or the address password in a message', () => {
    for (const settings of [
      { ...env, THRUSTQ_TOKEN: 'secret-but-wrong' },
      { ...env, THRUSTQ_URL: 'https://me:hunter2@thrustq.example.com' },
    ]) {
      try {
        readConfig(settings);
      } catch (error) {
        expect(String(error)).not.toMatch(/secret-but-wrong|hunter2/);
      }
    }
  });
});
