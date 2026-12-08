import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { CONFIG, type Config } from '../config/config.js';

/** The signed-in person a request acts for. The workspace comes from the request itself (sync-protocol.md). */
export interface RequestUser {
  readonly userId: string;
}

/**
 * Who sent the request: the seam between the routes and authentication. `ActorGuard` asks it, and answers `401` when
 * it returns null. The session guard (#82) replaces the provider in `ActorModule` with one that reads the session.
 */
export abstract class ActorResolver {
  abstract resolve(request: Request): Promise<RequestUser | null>;
}

/** Until sessions exist (#82): nobody is signed in, so every route that needs a person answers `401`. */
@Injectable()
export class NoSessionActorResolver extends ActorResolver {
  async resolve(): Promise<RequestUser | null> {
    return null;
  }
}

/** The header the test-only resolver reads. Never honoured outside `NODE_ENV=test`. */
export const TEST_USER_HEADER = 'x-test-user-id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Tests only: the person is whoever `x-test-user-id` names. `ActorModule` uses it only when `NODE_ENV` is `test`, and
 * it refuses to be constructed, and answers nobody, in any other environment, so a misconfigured module can't turn it
 * on in production.
 */
@Injectable()
export class TestHeaderActorResolver extends ActorResolver {
  constructor(@Inject(CONFIG) private readonly config: Pick<Config, 'NODE_ENV'>) {
    super();
    if (config.NODE_ENV !== 'test') throw new Error('The test-only actor resolver runs only with NODE_ENV=test');
  }

  async resolve(request: Request): Promise<RequestUser | null> {
    if (this.config.NODE_ENV !== 'test') return null;
    const value = request.headers[TEST_USER_HEADER];
    return typeof value === 'string' && UUID.test(value) ? { userId: value } : null;
  }
}

/** The resolver for this environment: the test header in tests, nobody otherwise (until #82). */
export function actorResolverFor(config: Pick<Config, 'NODE_ENV'>): ActorResolver {
  return config.NODE_ENV === 'test' ? new TestHeaderActorResolver(config) : new NoSessionActorResolver();
}
