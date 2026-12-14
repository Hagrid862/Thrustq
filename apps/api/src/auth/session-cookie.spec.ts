import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { SessionCookie } from './session-cookie.js';

const requestWith = (cookie: string | undefined) => ({ headers: { cookie } }) as Request;

describe('SessionCookie', () => {
  it('is Secure and __Host- prefixed when the app is served over https', () => {
    const cookie = new SessionCookie({ PUBLIC_APP_URL: 'https://app.thrustq.test' });
    expect(cookie).toMatchObject({ name: '__Host-thrustq_session', secure: true });
  });

  it('is neither on a local http app', () => {
    const cookie = new SessionCookie({ PUBLIC_APP_URL: 'http://localhost:3000' });
    expect(cookie).toMatchObject({ name: 'thrustq_session', secure: false });
  });

  it('reads its own value from the Cookie header and nothing else', () => {
    const cookie = new SessionCookie({ PUBLIC_APP_URL: 'https://app.thrustq.test' });
    expect(cookie.read(requestWith('a=1; __Host-thrustq_session=abc_-; b=2'))).toBe('abc_-');
    expect(cookie.read(requestWith('thrustq_session=abc'))).toBeUndefined();
    expect(cookie.read(requestWith('x__Host-thrustq_session=abc'))).toBeUndefined();
    expect(cookie.read(requestWith(undefined))).toBeUndefined();
  });
});
