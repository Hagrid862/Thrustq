import 'reflect-metadata';
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema } from '@thrustq/shared';
import { eq, like, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { rateLimitCounter, signInRequest } from '../database/schema.js';
import { MailDeliveryError, MailTransport } from '../mail/mail-transport.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser, nextSequence } from '../test/factories.js';
import { lastSignInEmail, sentEmails } from '../test/mail.js';
import { carryCounts } from '../test/rate-limit.js';

// Small limits, so the tests reach them: 4 requests per IP, 3 per address, one per address per interval. The windows
// can end between two requests of a test: `carryCounts` keeps what was counted (`src/test/rate-limit.ts`).
const limits = {
  SIGN_IN_IP_LIMIT: '4',
  SIGN_IN_EMAIL_LIMIT: '3',
  SIGN_IN_EMAIL_INTERVAL_SECONDS: '3600',
};
// The counters these limits use, with the windows' default length (an hour) and the interval above.
const IP = { name: 'sign_in:ip', windowSeconds: 3600 };
const EMAIL = { name: 'sign_in:email', windowSeconds: 3600 };
const INTERVAL = { name: 'sign_in:email_interval', windowSeconds: 3600 };

describe.runIf(hasTestDatabase)('sign-in rate limits', () => {
  const database = setupTestDatabase();
  /** Behind one trusted proxy that appends to `X-Forwarded-For`. */
  let app: INestApplication;
  /** Behind a proxy that writes the address in one header, like production on Railway. */
  let named: INestApplication;
  /** Trusting no proxy: `X-Forwarded-For` is ignored. */
  let direct: INestApplication;

  const start = async (env: Record<string, string>) => {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url, ...limits, ...env });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    const started = configureApp(module.createNestApplication({ logger: false }));
    await started.init();
    return started;
  };

  beforeAll(async () => {
    // A user exists, so only known addresses get an email; `member-*` addresses are made known per test.
    await createUser(database.db, { email: 'first-user@example.test' });
    app = await start({ TRUSTED_PROXY_HOPS: '1' });
    direct = await start({ TRUSTED_PROXY_HOPS: '0' });
    named = await start({ TRUSTED_CLIENT_IP_HEADER: 'x-real-ip', TRUSTED_PROXY_HOPS: '1' });
  });

  afterAll(async () => {
    await app?.close();
    await direct?.close();
    await named?.close();
  });

  let ipSequence = 0;
  /** A client IP no other test uses. */
  const nextIp = () => `198.51.100.${++ipSequence}`;
  /** An address with an account, unique to the test. */
  const member = async () => {
    const email = `member-${nextSequence()}@example.test`;
    await createUser(database.db, { email });
    return email;
  };
  const ask = (target: INestApplication, email: string, forwardedFor?: string) => {
    const call = request(target.getHttpServer()).post('/api/auth/sign-in');
    return (forwardedFor === undefined ? call : call.set('X-Forwarded-For', forwardedFor)).send({ email });
  };
  const rowsFor = (email: string) => database.db.select().from(signInRequest).where(eq(signInRequest.email, email));
  const sentTo = (email: string) => sentEmails(app).filter((message) => message.to === email).length;
  const emailKey = (email: string) => createHash('sha256').update(email).digest('hex');
  // A passed window's counter is never read again, so deleting it is the same as time passing. (Moving it into the
  // past instead would collide with a counter moved there before.)
  /** As if the address's interval window had passed (the hourly window stays). */
  const passInterval = (email: string) =>
    database.db.delete(rateLimitCounter).where(eq(rateLimitCounter.key, `sign_in:email_interval:${emailKey(email)}`));
  /** As if every window of the address had passed. */
  const passAllWindows = (email: string) =>
    database.db.delete(rateLimitCounter).where(like(rateLimitCounter.key, `sign_in:%:${emailKey(email)}`));
  /** The mail provider of `app`, to make it refuse. */
  const mailSend = () => vi.spyOn(app.get(MailTransport, { strict: false }), 'send');
  const refused = new MailDeliveryError('Refused by the test');
  const carry = (...limits: (typeof IP)[]) => Promise.all(limits.map((limit) => carryCounts(database.db, limit)));
  /** `count` requests from `ip` for addresses nobody has, each allowed. */
  const sendFromIp = async (ip: string, count: number) => {
    for (let i = 0; i < count; i++) {
      await ask(app, `someone-${nextSequence()}@example.test`, ip).expect(200);
      await carry(IP);
    }
  };
  /** How many requests a parallel burst may get through: the limit, once for each window the burst reached. */
  const allowedIn = async (key: string, limit: number) => {
    const rows = await database.db
      .select({ count: rateLimitCounter.count })
      .from(rateLimitCounter)
      .where(eq(rateLimitCounter.key, key));
    // A burst is far shorter than a window: it can reach two at most.
    expect(rows.length).toBeLessThanOrEqual(2);
    return rows.reduce((allowed, row) => allowed + Math.min(row.count, limit), 0);
  };

  const expectLimited = (response: request.Response) => {
    expect(response.status).toBe(429);
    expect(apiErrorSchema.parse(response.body)).toMatchObject({
      code: 'rate_limited',
      message: 'Too many requests. Wait a moment and try again.',
    });
    expect(Number(response.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  };

  describe('per IP', () => {
    it('holds, counting the forwarded client IP, and leaves other IPs alone', async () => {
      const ip = nextIp();
      await sendFromIp(ip, 4);
      expectLimited(await ask(app, `someone-${nextSequence()}@example.test`, ip));
      await ask(app, `someone-${nextSequence()}@example.test`, nextIp()).expect(200);
    });

    it('allows exactly the limit when many requests arrive at once', async () => {
      const ip = nextIp();
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => ask(app, `someone-${nextSequence()}@example.test`, ip)),
      );
      expect(responses.filter((response) => response.status === 200)).toHaveLength(
        await allowedIn(`sign_in:ip:${ip}`, 4),
      );
      for (const response of responses.filter((r) => r.status !== 200)) expectLimited(response);
    });

    it('ignores what the client writes to the left of the address the trusted proxy wrote', async () => {
      const ip = nextIp();
      for (let i = 0; i < 4; i++) {
        // A fresh made-up address each time would be a fresh counter if the header were believed.
        await ask(app, `someone-${nextSequence()}@example.test`, `10.9.9.${i}, ${ip}`).expect(200);
        await carry(IP);
      }
      expectLimited(await ask(app, `someone-${nextSequence()}@example.test`, `10.9.9.99, ${ip}`));
    });

    it('ignores the header altogether from an untrusted peer', async () => {
      // `direct` trusts no proxy: every request counts as the test client's own address, whatever it claims.
      const claimed = Array.from({ length: 5 }, nextIp);
      const responses = [];
      for (const ip of claimed) {
        responses.push(await ask(direct, `someone-${nextSequence()}@example.test`, ip));
        // Not after the last: the count of five is checked below.
        if (responses.length < 5) await carry(IP);
      }
      expect(responses.slice(0, 4).map((response) => response.status)).toEqual([200, 200, 200, 200]);
      expectLimited(responses[4] as request.Response);
      const counters = await database.db
        .select({ key: rateLimitCounter.key, count: rateLimitCounter.count })
        .from(rateLimitCounter)
        .where(like(rateLimitCounter.key, 'sign_in:ip:%'));
      expect(counters).toContainEqual({ key: 'sign_in:ip:127.0.0.1', count: 5 });
      for (const ip of claimed) expect(counters.map((counter) => counter.key)).not.toContain(`sign_in:ip:${ip}`);
    });

    it('counts the address in the named header, whatever X-Forwarded-For says', async () => {
      const ip = nextIp();
      /** As Railway's edge forwards it: the client, then a node of its own, which every visitor near it shares. */
      const from = (client: string) =>
        ask(named, `someone-${nextSequence()}@example.test`, `${client}, 192.0.2.33`).set('X-Real-IP', client);
      for (let i = 0; i < 4; i++) {
        await from(ip).expect(200);
        await carry(IP);
      }
      expectLimited(await from(ip));
      // Another visitor behind the same node has a count of their own.
      await from(nextIp()).expect(200);
    });

    it('counts an IPv6 client by its /64', async () => {
      for (let i = 1; i <= 4; i++) {
        await ask(app, `someone-${nextSequence()}@example.test`, `2001:db8:7::${i}`).expect(200);
        await carry(IP);
      }
      expectLimited(await ask(app, `someone-${nextSequence()}@example.test`, '2001:db8:7:0:ffff::1'));
      await ask(app, `someone-${nextSequence()}@example.test`, '2001:db8:8::1').expect(200);
    });
  });

  describe('per address', () => {
    it('allows one request per interval', async () => {
      const email = await member();
      await ask(app, email, nextIp()).expect(200, { status: 'email_sent' });
      await carry(INTERVAL);
      expectLimited(await ask(app, email, nextIp()));
      await passInterval(email);
      await ask(app, email, nextIp()).expect(200, { status: 'email_sent' });
    });

    it('counts every spelling of one address as that address', async () => {
      const email = await member();
      await ask(app, email, nextIp()).expect(200, { status: 'email_sent' });
      await carry(INTERVAL);
      for (const spelling of [email.toUpperCase(), `  ${email}  `, `\t${email.replace('m', 'M')}\n`]) {
        expectLimited(await ask(app, spelling, nextIp()));
      }
      expect(sentTo(email)).toBe(1);
    });

    it('holds the limit per window, then allows again in the next one', async () => {
      const email = await member();
      for (let i = 0; i < 3; i++) {
        await ask(app, email, nextIp()).expect(200);
        await passInterval(email);
        await carry(EMAIL);
      }
      expectLimited(await ask(app, email, nextIp()));
      await passAllWindows(email);
      await ask(app, email, nextIp()).expect(200, { status: 'email_sent' });
    });

    it('sends one email when many requests for one address arrive at once', async () => {
      const email = await member();
      const responses = await Promise.all(Array.from({ length: 8 }, () => ask(app, email, nextIp())));
      const allowed = await allowedIn(`sign_in:email_interval:${emailKey(email)}`, 1);
      expect(responses.filter((response) => response.status === 200)).toHaveLength(allowed);
      expect(sentTo(email)).toBe(allowed);
      expect(await rowsFor(email)).toHaveLength(1);
    });

    it("keeps the person's own request working through someone else's flood", async () => {
      const email = await member();
      await ask(app, email, nextIp()).expect(200);
      await carry(INTERVAL);
      const own = lastSignInEmail(app, email);
      const [before] = await rowsFor(email);

      // From many IPs, so the per-IP limit doesn't step in.
      const flood = await Promise.all(Array.from({ length: 10 }, () => ask(app, email, nextIp())));
      for (const response of flood) expectLimited(response);

      expect(sentTo(email)).toBe(1);
      expect(lastSignInEmail(app, email)).toEqual(own);
      expect(await rowsFor(email)).toEqual([before]);
    });

    it('keeps the last request working once the window limit is reached', async () => {
      const email = await member();
      for (let i = 0; i < 3; i++) {
        await ask(app, email, nextIp()).expect(200);
        await passInterval(email);
        await carry(EMAIL);
      }
      const [last] = await rowsFor(email);
      for (let i = 0; i < 5; i++) {
        expectLimited(await ask(app, email, nextIp()));
        await passInterval(email);
      }
      expect(sentTo(email)).toBe(3);
      expect(await rowsFor(email)).toEqual([last]);
    });

    it('answers an invite-only address exactly like a known one once limited', async () => {
      const known = await member();
      const stranger = `stranger-${nextSequence()}@example.test`;
      await ask(app, known, nextIp()).expect(200, { status: 'email_sent' });
      await ask(app, stranger, nextIp()).expect(200, { status: 'invite_only' });
      await carry(INTERVAL);

      const forKnown = await ask(app, known, nextIp());
      const forStranger = await ask(app, stranger, nextIp());
      expectLimited(forKnown);
      expectLimited(forStranger);
      const { requestId: _a, ...knownBody } = forKnown.body as Record<string, unknown>;
      const { requestId: _b, ...strangerBody } = forStranger.body as Record<string, unknown>;
      expect(strangerBody).toEqual(knownBody);
    });

    it("doesn't count a request the IP limit refused against the address", async () => {
      const ip = nextIp();
      await sendFromIp(ip, 4);
      const email = await member();
      expectLimited(await ask(app, email, ip));
      await ask(app, email, nextIp()).expect(200, { status: 'email_sent' });
    });

    it('allows an immediate retry when the email was not accepted', async () => {
      const email = await member();
      const send = mailSend().mockRejectedValueOnce(refused);
      await ask(app, email, nextIp()).expect(503);
      await ask(app, email, nextIp()).expect(200, { status: 'email_sent' });
      await carry(INTERVAL);
      expectLimited(await ask(app, email, nextIp()));
      send.mockRestore();
    });

    it('still counts a failed send against the address window and the IP', async () => {
      const email = await member();
      const ip = nextIp();
      const send = mailSend().mockRejectedValue(refused);
      for (let i = 0; i < 3; i++) {
        await ask(app, email, ip).expect(503);
        await carry(EMAIL, IP);
      }
      expectLimited(await ask(app, email, nextIp()));
      send.mockRestore();
      // The three failures and one more fill the IP's limit of 4.
      await sendFromIp(ip, 1);
      expectLimited(await ask(app, `someone-${nextSequence()}@example.test`, ip));
    });

    it('keeps a hash in the counter key, never the address', async () => {
      const email = await member();
      await ask(app, email, nextIp()).expect(200);
      const { rows } = await database.db.execute<{ key: string }>(sql`select key from ${rateLimitCounter}`);
      const keys = rows.map((row) => row.key);
      expect(keys).toContain(`sign_in:email:${emailKey(email)}`);
      expect(keys.join('\n')).not.toContain('@');
    });
  });
});
