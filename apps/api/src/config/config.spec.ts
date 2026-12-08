import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('fills in defaults for development', () => {
    expect(loadConfig({})).toEqual({ NODE_ENV: 'development', PORT: 3001, LOG_LEVEL: 'info' });
  });

  it('treats empty values as not set', () => {
    expect(loadConfig({ DATABASE_URL: '', PORT: '' }).DATABASE_URL).toBeUndefined();
  });

  it('reads the values it is given', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      LOG_LEVEL: 'warn',
    });
    expect(config).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      LOG_LEVEL: 'warn',
    });
  });

  it('requires a database in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow('DATABASE_URL: Required in production');
  });

  it('reports a missing production database together with other problems', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', PORT: 'eighty' })).toThrow(/PORT[\s\S]*DATABASE_URL/);
  });

  it('lists every bad variable without echoing secret values', () => {
    const run = () => loadConfig({ PORT: 'eighty', DATABASE_URL: 'mysql://user:secret@db/thrustq' });
    expect(run).toThrow(/PORT/);
    expect(run).toThrow(/DATABASE_URL/);
    expect(run).not.toThrow(/secret/);
  });
});
