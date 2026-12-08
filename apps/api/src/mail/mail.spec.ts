import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONFIG, loadConfig } from '../config/config.js';
import { ConfigModule } from '../config/config.module.js';
import { lastSignInEmail, sentEmails } from '../test/mail.js';
import { LocalMailTransport } from './local.transport.js';
import { MailModule } from './mail.module.js';
import { MailService } from './mail.service.js';
import { MailTransport } from './mail-transport.js';
import { ResendMailTransport } from './resend.transport.js';

const compile = (env: Record<string, string>) =>
  Test.createTestingModule({ imports: [ConfigModule, MailModule] })
    .overrideProvider(CONFIG)
    .useValue(loadConfig(env))
    .compile();

const signIn = {
  to: 'person@example.test',
  link: 'http://localhost:3000/sign-in/confirm?token=abc123&x=1',
  code: '012345',
  expiresInMinutes: 15,
};

describe('mail with the local transport', () => {
  let module: TestingModule;

  beforeAll(async () => {
    module = await compile({ NODE_ENV: 'test' });
  });

  afterAll(() => module.close());

  it('keeps the sign-in email for tests to read', async () => {
    await module.get(MailService).sendSignInEmail(signIn);

    const { message, link, code } = lastSignInEmail(module, signIn.to);
    expect(message).toMatchObject({
      from: 'Thrustq <no-reply@localhost>',
      to: signIn.to,
      subject: 'Sign in to Thrustq',
    });
    expect(link).toBe(signIn.link);
    expect(code).toBe(signIn.code);
    expect(message.html).toContain('>012345</p>');
    expect(message.html).toContain('href="http://localhost:3000/sign-in/confirm?token=abc123&amp;x=1"');
  });

  it('logs the email, so a developer can sign in', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    try {
      await module.get(MailService).sendSignInEmail(signIn);
      const output = log.mock.calls.join('\n');
      expect(output).toContain(signIn.link);
      expect(output).toContain(signIn.code);
    } finally {
      log.mockRestore();
    }
  });

  it('finds the latest email of one address', async () => {
    const mail = module.get(MailService);
    await mail.sendSignInEmail({ ...signIn, to: 'a@example.test', code: '111111' });
    await mail.sendSignInEmail({ ...signIn, to: 'a@example.test', code: '222222' });
    await mail.sendSignInEmail({ ...signIn, to: 'b@example.test', code: '333333' });

    expect(lastSignInEmail(module, 'a@example.test').code).toBe('222222');
    expect(() => lastSignInEmail(module, 'nobody@example.test')).toThrow('No sign-in email');
  });

  it('keeps only the latest messages', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    try {
      for (let i = 0; i < 101; i++) {
        await module.get(MailService).sendSignInEmail({ ...signIn, to: `n${i}@example.test` });
      }
      expect(sentEmails(module)).toHaveLength(100);
      expect(sentEmails(module).at(-1)?.to).toBe('n100@example.test');
    } finally {
      log.mockRestore();
    }
  });
});

describe('the mail module', () => {
  it('uses the local transport by default and Resend when configured', async () => {
    const local = await compile({});
    expect(local.get(MailTransport)).toBeInstanceOf(LocalMailTransport);
    const resend = await compile({
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'no-reply@mail.example.com',
    });
    expect(resend.get(MailTransport)).toBeInstanceOf(ResendMailTransport);
    expect(() => sentEmails(resend)).toThrow('local mail transport');
    await Promise.all([local.close(), resend.close()]);
  });
});
