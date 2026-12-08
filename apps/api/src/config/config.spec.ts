import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('fills in defaults for development', () => {
    expect(loadConfig({})).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      LOG_LEVEL: 'info',
      MAIL_TRANSPORT: 'local',
    });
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
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'Thrustq <no-reply@mail.example.com>',
    });
    expect(config).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      LOG_LEVEL: 'warn',
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'Thrustq <no-reply@mail.example.com>',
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

  describe('mail', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'no-reply@mail.example.com',
    };

    it('starts in production with Resend, chosen by default or by name', () => {
      expect(loadConfig(production).MAIL_TRANSPORT).toBe('resend');
      expect(loadConfig({ ...production, MAIL_TRANSPORT: 'resend' }).MAIL_TRANSPORT).toBe('resend');
    });

    it('refuses the local transport in production', () => {
      expect(() => loadConfig({ ...production, MAIL_TRANSPORT: 'local' })).toThrow(
        'MAIL_TRANSPORT: The local transport is not allowed in production',
      );
    });

    it.each(['RESEND_API_KEY', 'EMAIL_FROM'])('refuses to start in production without %s', (name) => {
      for (const value of [undefined, '']) {
        expect(() => loadConfig({ ...production, [name]: value })).toThrow(`${name}: Required in production`);
      }
    });

    it('needs the key and the sender when development asks for Resend', () => {
      expect(() => loadConfig({ MAIL_TRANSPORT: 'resend' })).toThrow(
        /RESEND_API_KEY: Required with the resend transport[\s\S]*EMAIL_FROM: Required with the resend transport/,
      );
    });

    it('keeps the local transport in development even when a key is set', () => {
      expect(loadConfig({ RESEND_API_KEY: 'fake-key' }).MAIL_TRANSPORT).toBe('local');
    });

    it('refuses an unknown transport', () => {
      expect(() => loadConfig({ MAIL_TRANSPORT: 'smtp' })).toThrow(/MAIL_TRANSPORT/);
    });

    it.each(['no-reply@mail.example.com', 'Thrustq <no-reply@mail.example.com>'])('accepts the sender %s', (sender) => {
      expect(loadConfig({ EMAIL_FROM: sender }).EMAIL_FROM).toBe(sender);
    });

    it.each(['Thrustq', 'Thrustq <not-an-address>', '"Thrustq <no-reply@mail.example.com>"', 'a@b.com, c@d.com'])(
      'refuses the sender %s',
      (sender) => {
        expect(() => loadConfig({ EMAIL_FROM: sender })).toThrow(/EMAIL_FROM/);
      },
    );

    it('refuses a key with a line break, without echoing it', () => {
      const run = () => loadConfig({ ...production, RESEND_API_KEY: 'fake-secret\n' });
      expect(run).toThrow(/RESEND_API_KEY/);
      expect(run).not.toThrow(/fake-secret/);
    });
  });
});
