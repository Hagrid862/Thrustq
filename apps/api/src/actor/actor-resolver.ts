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

/** The header the test-only resolver reads. Honoured only with `NODE_ENV=test` and `ALLOW_TEST_ACTOR=1`. */
export const TEST_USER_HEADER = 'x-test-user-id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type TestActorConfig = Pick<Config, 'NODE_ENV' | 'ALLOW_TEST_ACTOR'>;

/**
 * Two switches, both required: `NODE_ENV=test` and `ALLOW_TEST_ACTOR=1`. Only the vitest setup sets the second one, and
 * the config refuses it outside `NODE_ENV=test`, so a deployed environment with `NODE_ENV=test` by mistake still
 * answers 401.
 */
const testActorAllowed = (config: TestActorConfig) => config.NODE_ENV === 'test' && config.ALLOW_TEST_ACTOR === true;

/**
 * Tests only: the person is whoever `x-test-user-id` names. `ActorModule` uses it only when both switches are on
 * (`testActorAllowed`), and it refuses to be constructed, and answers nobody, otherwise, so a misconfigured module
 * can't turn it on in production.
 */
@Injectable()
export class TestHeaderActorResolver extends ActorResolver {
  constructor(@Inject(CONFIG) private readonly config: TestActorConfig) {
    super();
    if (!testActorAllowed(config)) {
      throw new Error('The test-only actor resolver runs only with NODE_ENV=test and ALLOW_TEST_ACTOR=1');
    }
  }

  async resolve(request: Request): Promise<RequestUser | null> {
    if (!testActorAllowed(this.config)) return null;
    const value = request.headers[TEST_USER_HEADER];
    return typeof value === 'string' && UUID.test(value) ? { userId: value } : null;
  }
}

/** The resolver for this environment: the test header in tests, nobody otherwise (until #82). */
export function actorResolverFor(config: TestActorConfig): ActorResolver {
  return testActorAllowed(config) ? new TestHeaderActorResolver(config) : new NoSessionActorResolver();
}
