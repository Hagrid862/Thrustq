import { describe, expect, it } from 'vitest';
import { createCounter, createEventFilter, DAY, HOUR, scrubEvent, scrubText } from './monitoring.js';

const TOKEN = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdo';

describe('scrubText', () => {
  it.each([
    ['No user anna.nowak+test@example.co.uk here', 'No user [email] here'],
    ['mail=anna%40example.com', 'mail=[email]'],
    [`GET https://app.example.com/sign-in/confirm#token=${TOKEN} failed`, 'sign-in/confirm failed'],
    [`Bad link /unsubscribe?token=abc done`, 'Bad link /unsubscribe done'],
    [`Token ${TOKEN} is used`, 'Token [redacted] is used'],
    ['Row 0199a1b2-7c3d-7e4f-8a5b-6c7d8e9f0a1b is gone', 'Row [redacted] is gone'],
    ['Code 12345678 expired', 'Code [number] expired'],
    ['Unexpected token, "Salary of Anna" is not valid JSON', 'Unexpected token, "[text]" is not valid JSON'],
    ["invalid value 'Anna Nowak'", "invalid value '[text]'"],
    ['duplicate key: Key (name)=(Anna (Ops) Nowak) already exists.', 'Key (name)=([text])'],
    ['Failing row contains (1, Anna Nowak, null).', 'Failing row contains ([text])'],
  ])('cleans %s', (input, expected) => {
    expect(scrubText(input)).toContain(expected);
  });

  it('keeps what names the fault', () => {
    const message = "Cannot read properties of undefined (reading 'displayName')";
    expect(scrubText(message)).toBe(message);
  });

  it('cuts a long text', () => {
    expect(scrubText('word '.repeat(1000))).toHaveLength(500);
  });
});

describe('scrubEvent', () => {
  it('keeps only the listed fields', () => {
    const event = scrubEvent({
      event_id: 'e1',
      release: 'abc123',
      environment: 'production',
      server_name: 'host',
      user: { email: 'anna@example.com', ip_address: '203.0.113.5' },
      request: {
        url: `https://app.example.com/acme#token=${TOKEN}`,
        query_string: 'token=x',
        cookies: { session: TOKEN },
        headers: { authorization: `Bearer ${TOKEN}`, cookie: 'session=1' },
        data: { email: 'anna@example.com' },
      },
      breadcrumbs: [{ message: 'anna@example.com' }],
      contexts: { culture: { timezone: 'Europe/Warsaw' } },
      extra: { body: 'anna@example.com' },
      modules: { pg: '1' },
      transaction: '/acme/inbox',
      tags: { route: '/api/issues/:id', other: 'anna@example.com' },
      exception: {
        values: [
          {
            type: 'Error',
            value: 'anna@example.com is taken',
            stacktrace: {
              frames: [
                {
                  filename: `https://app.example.com/_next/static/chunks/a.js?dpl=1`,
                  function: 'save',
                  lineno: 1,
                  colno: 2,
                  vars: { email: 'anna@example.com' },
                  context_line: 'const email = "anna@example.com"',
                },
                { filename: `https://app.example.com/acme/inbox#token=${TOKEN}`, lineno: 3 },
              ],
            },
          },
        ],
      },
    });

    expect(event).toEqual({
      event_id: 'e1',
      release: 'abc123',
      environment: 'production',
      tags: { route: '/api/issues/:id' },
      exception: {
        values: [
          {
            type: 'Error',
            value: '[email] is taken',
            stacktrace: {
              frames: [
                {
                  filename: 'https://app.example.com/_next/static/chunks/a.js',
                  function: 'save',
                  lineno: 1,
                  colno: 2,
                },
                { filename: 'page', lineno: 3 },
              ],
            },
          },
        ],
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/anna|token|acme/);
  });
});

describe('the bounds of an event', () => {
  it('keeps the last 5 exceptions and the last 50 frames of each', () => {
    const frames = Array.from({ length: 80 }, (_, lineno) => ({ lineno }));
    const values = Array.from({ length: 9 }, (_, index) => ({ type: `E${index}`, stacktrace: { frames } }));
    const clean = scrubEvent({ exception: { values } });
    expect(clean.exception.values.map((value) => value.type)).toEqual(['E4', 'E5', 'E6', 'E7', 'E8']);
    expect(clean.exception.values[0]?.stacktrace.frames).toHaveLength(50);
    expect(clean.exception.values[0]?.stacktrace.frames.at(-1)).toEqual({ lineno: 79 });
  });
});

describe('createCounter', () => {
  it('counts each key in each window', () => {
    const allow = createCounter({ limit: 2, windowMs: 100 });
    expect([allow('a', 1000), allow('a', 1001), allow('a', 1002), allow('b', 1003)]).toEqual([true, true, false, true]);
    expect(allow('a', 1100)).toBe(true);
  });
});

describe('createEventFilter', () => {
  const event = (value: string) => ({ exception: { values: [{ type: 'Error', value }] } });

  it('treats errors that differ only in what was scrubbed as one', () => {
    const filter = createEventFilter({ hourly: 20, daily: 50 });
    expect(filter(event('No row for anna@example.com'), 0 + DAY)).not.toBeNull();
    expect(filter(event('No row for jan@example.com'), 1 + DAY)).toBeNull();
  });

  it('limits the kinds in an hour and the events in a day', () => {
    const filter = createEventFilter({ hourly: 2, daily: 3 });
    const sent = (name: string, now: number) => filter(event(name), now) !== null;
    expect([sent('a', DAY), sent('b', DAY), sent('c', DAY)]).toEqual([true, true, false]);
    expect([sent('d', DAY + HOUR), sent('e', DAY + HOUR)]).toEqual([true, false]);
    expect(sent('f', 2 * DAY)).toBe(true);
  });
});
