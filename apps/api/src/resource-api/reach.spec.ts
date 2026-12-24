import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { RequestUser } from '../actor/actor-resolver.js';
import { assertReaches, reachable } from './reach.js';

const HOME = '0193f500-0000-7000-8000-00000000000a';
const OTHER = '0193f500-0000-7000-8000-00000000000b';

/** A token's user, with the workspace its token is bound to (#716). */
const bound = (workspaceId: string | null) =>
  ({
    userId: 'u',
    credential: { kind: 'api_token', id: 't', scope: 'read_write', workspaceId },
  }) as unknown as RequestUser;
const session = { userId: 'u' } as unknown as RequestUser;

describe('the workspace a token reaches', () => {
  it('holds a token that is bound to a workspace to it, however the other one is written', () => {
    expect(() => assertReaches(bound(HOME), HOME)).not.toThrow();
    expect(() => assertReaches(bound(HOME), HOME.toUpperCase())).not.toThrow();
    expect(() => assertReaches(bound(HOME), OTHER)).toThrow(NotFoundException);
    expect(reachable(bound(HOME))).toBe(HOME);
    expect(reachable(bound(HOME), HOME.toUpperCase())).toBe(HOME);
    expect(() => reachable(bound(HOME), OTHER)).toThrow(NotFoundException);
  });

  it('lets a session, and a token that carries no binding, reach whatever their person reaches', () => {
    const token = { userId: 'u', credential: { kind: 'api_token', id: 't', scope: 'read' } } as unknown as RequestUser;
    for (const user of [token, session]) {
      expect(reachable(user)).toBeUndefined();
      expect(reachable(user, OTHER)).toBe(OTHER);
      expect(() => assertReaches(user, OTHER)).not.toThrow();
    }
  });

  it('lets a token bound to no workspace reach none', () => {
    expect(() => assertReaches(bound(null), HOME)).toThrow(NotFoundException);
    expect(() => reachable(bound(null), HOME)).toThrow(NotFoundException);
    expect(reachable(bound(null))).not.toBeUndefined();
  });
});
