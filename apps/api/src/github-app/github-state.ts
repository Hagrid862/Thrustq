import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, lt } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Transaction } from '../database/database.js';
import { githubState } from '../database/schema.js';
import type { Actor } from '../permission/permission.service.js';

type Purpose = 'manifest' | 'account';

// How long a person has to come back from GitHub. Registering an app takes a name and a click or two there.
const LIFETIME_MS: Record<Purpose, number> = { manifest: 60 * 60_000, account: 10 * 60_000 };

const hash = (state: string) => createHash('sha256').update(state).digest('hex');

/**
 * The `state` of a redirect to GitHub and back, so only the person who started can finish it: random, stored hashed,
 * bound to the person, the workspace and the purpose, and used once.
 */
@Injectable()
export class GithubState {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  async make(tx: Transaction, purpose: Purpose, actor: Actor): Promise<string> {
    const state = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    await tx.delete(githubState).where(lt(githubState.expiresAt, now));
    await tx.insert(githubState).values({
      stateHash: hash(state),
      purpose,
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      expiresAt: new Date(now.getTime() + LIFETIME_MS[purpose]),
    });
    return state;
  }

  async take(tx: Transaction, purpose: Purpose, actor: Actor, state: string): Promise<void> {
    const [row] = await tx
      .delete(githubState)
      .where(
        and(
          eq(githubState.stateHash, hash(state)),
          eq(githubState.purpose, purpose),
          eq(githubState.workspaceId, actor.workspaceId),
          eq(githubState.userId, actor.userId),
          gt(githubState.expiresAt, this.clock.now()),
        ),
      )
      .returning({ id: githubState.id });
    if (!row) throw new BadRequestException('That link from GitHub has expired or was used. Start again from here');
  }
}
