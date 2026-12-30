import { Injectable } from '@nestjs/common';
import type { Deleted, MutationName, SyncEntity } from '@thrustq/shared';
import type { Response } from 'express';
import type { RequestUser } from '../actor/actor-resolver.js';
import { REPLAYED_HEADER } from '../common/errors.js';
import { type Fingerprint, fingerprint, type RequestIds } from '../issue-api/idempotency.js';
import { IssueWriter, type Step } from '../issue-api/issue-writer.service.js';
import { assertReaches } from './reach.js';
import { ResourceRows } from './resource-rows.service.js';

/** One write request: who, in which workspace, its `Idempotency-Key`, and the answer to mark as a replay. */
export interface Write {
  readonly user: RequestUser;
  readonly workspaceId: string;
  readonly key: string | undefined;
  readonly response: Response;
}

/**
 * The writes of the resource API (#713), each one or more mutations of the registry run by the issue writer: the same
 * permission rules, change log, Activity, limits and retries as every other write.
 */
@Injectable()
export class ResourceWrites {
  constructor(
    private readonly writer: IssueWriter,
    private readonly rows: ResourceRows,
  ) {}

  /** The mutations of one request, in order. */
  async run(
    { user, workspaceId, key, response }: Write,
    print: Fingerprint,
    steps: (ids: RequestIds) => readonly Step[] | Promise<readonly Step[]>,
  ): Promise<void> {
    assertReaches(user, workspaceId);
    const { replayed } = await this.writer.mutate(user, workspaceId, key, print, steps);
    if (replayed) response.setHeader(REPLAYED_HEADER, 'true');
  }

  /** A mutation that makes a row: its id, the same on every retry with the key. */
  async create(write: Write, name: MutationName, args: Record<string, unknown>): Promise<string> {
    let id = '';
    await this.run(write, fingerprint([name, write.workspaceId], args), (ids) => {
      id = ids.row('resource');
      return [{ name, args: { id, ...args } }];
    });
    return id;
  }

  /** One mutation of something that is there already. */
  change(write: Write, name: MutationName, args: Record<string, unknown>): Promise<void> {
    return this.run(write, fingerprint([name, write.workspaceId], args), () => [{ name, args }]);
  }

  /**
   * A mutation that removes the row the path names. Sent again with its key, the row is gone, so the stored result is
   * answered without looking for it.
   */
  async remove(
    write: Omit<Write, 'workspaceId'>,
    entity: SyncEntity,
    id: string,
    name: MutationName,
    args: Record<string, unknown>,
  ): Promise<Deleted> {
    await this.undo(write, () => this.rows.locate(write.user, entity, id), id, name, args);
    return { id, deleted: true };
  }

  /**
   * One mutation that takes something away from the row the path names, after which the caller may not find it any
   * more (a removed row, or a member taking themself out). Sent again with its key, the stored result is answered
   * without looking for it: `find` gives the workspace, and 404s for a caller who does not see the row.
   */
  async undo(
    { user, key, response }: Omit<Write, 'workspaceId'>,
    find: () => Promise<string>,
    id: string,
    name: MutationName,
    args: Record<string, unknown>,
  ): Promise<void> {
    const print = fingerprint([name, id], args);
    if (await this.writer.wasApplied(user, key, name, print)) {
      response.setHeader(REPLAYED_HEADER, 'true');
    } else {
      await this.run({ user, workspaceId: await find(), key, response }, print, () => [{ name, args }]);
    }
  }
}
