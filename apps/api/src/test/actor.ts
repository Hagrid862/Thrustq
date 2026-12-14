import { Injectable } from '@nestjs/common';
import { TestingModuleBuilder } from '@nestjs/testing';
import type { Request, Response } from 'express';
import { ActorResolver, HttpActorResolver, type RequestUser, TEST_USER_HEADER } from '../actor/actor-resolver.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Tests only: the person is whoever the `x-test-user-id` header names (`TEST_USER_HEADER`), so a spec about something
 * else needn't sign in first. Without the header it is the real resolver (cookie and API token), so the cookie, the 401s and the
 * extension behave as in production. It lives in `src/test`, which the build leaves out: the app has no such header.
 */
@Injectable()
export class TestHeaderActorResolver extends HttpActorResolver {
  override async resolve(request: Request, response: Response): Promise<RequestUser | null> {
    const value = request.headers[TEST_USER_HEADER];
    if (typeof value === 'string' && UUID.test(value)) return { userId: value };
    return super.resolve(request, response);
  }
}

type Overloads = { providerOverloadsMap?: Map<unknown, unknown> };

/**
 * Installed for every spec file by `vitest.config.ts` (`setupFiles`): each `Test.createTestingModule(…).compile()`
 * gets `TestHeaderActorResolver`. A spec that overrides `ActorResolver` itself keeps its own, so
 * `.overrideProvider(ActorResolver).useClass(HttpActorResolver)` tests the app exactly as it runs.
 */
export function installTestActor(): void {
  const compile = TestingModuleBuilder.prototype.compile;
  TestingModuleBuilder.prototype.compile = function (this: TestingModuleBuilder, ...args) {
    if (!(this as unknown as Overloads).providerOverloadsMap?.has(ActorResolver)) {
      this.overrideProvider(ActorResolver).useClass(TestHeaderActorResolver);
    }
    return compile.apply(this, args);
  };
}
