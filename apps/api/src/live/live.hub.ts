import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { and, eq, gt, inArray, lte } from 'drizzle-orm';
import type { Response } from 'express';
import { errorForLog } from '../common/error-for-log.js';
import { Database } from '../database/database.js';
import { change, workspaceCounter } from '../database/schema.js';
import { captureError } from '../monitoring/monitoring.js';

/** Mutable for the tests only. */
export const LIVE = {
  /** How often the change log is looked at while somebody is connected. */
  pollMs: 1000,
  /** A comment this often keeps the connection through proxies that cut a silent one after 30 s. */
  heartbeatMs: 15_000,
  /** A connection is ended after this long, so who may have one is asked again when the client comes back. */
  lifetimeMs: 5 * 60_000,
  /** Connections of one person; opening one more ends the oldest. */
  perPerson: 8,
};

interface Connection {
  readonly workspaceId: string;
  readonly userId: string;
  event(name: 'ready' | 'changed'): void;
  end(): void;
}

interface Watched {
  /** The `seq` up to which the workspace's changes have been told. */
  cursor: number;
  readonly connections: Set<Connection>;
}

/**
 * Tells connected clients that their own rows have changed: notifications, preferences, subscriptions and the rest a
 * change row scopes to one person. A change to anything else is told to nobody, so a connection says nothing about a
 * team or project. The change log is read, not a hook in the writers, so every writer is covered, in every process.
 */
@Injectable()
export class LiveHub implements OnModuleDestroy {
  private readonly logger = new Logger(LiveHub.name);
  private readonly workspaces = new Map<string, Watched>();
  /** Each person's connections, oldest first. */
  private readonly people = new Map<string, Connection[]>();
  private timer: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(private readonly database: Database) {}

  /** Keeps `response` open as an event stream of `userId`'s changes in the workspace. */
  async watch(workspaceId: string, userId: string, response: Response): Promise<void> {
    // Read before the connection counts: what commits from here on is found by the next look.
    const head = await this.head(workspaceId);
    if (this.closed || response.destroyed) {
      response.end();
      return;
    }
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    // `no-transform`: a proxy that compresses would hold the events back until its buffer fills.
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('X-Accel-Buffering', 'no');
    response.write('retry: 5000\n\n');

    const heartbeat = setInterval(() => response.write(': still here\n\n'), LIVE.heartbeatMs);
    const lifetime = setTimeout(() => connection.end(), LIVE.lifetimeMs);
    const connection: Connection = {
      workspaceId,
      userId,
      event: (name) => void response.write(`event: ${name}\ndata: {}\n\n`),
      end: () => {
        clearInterval(heartbeat);
        clearTimeout(lifetime);
        this.remove(connection);
        response.end();
      },
    };
    response.once('close', () => connection.end());
    this.add(connection, head);
    connection.event('ready');
  }

  onModuleDestroy(): void {
    this.closed = true;
    for (const connections of [...this.people.values()]) {
      for (const connection of [...connections]) connection.end();
    }
  }

  private add(connection: Connection, head: number): void {
    const watched = this.workspaces.get(connection.workspaceId) ?? { cursor: head, connections: new Set() };
    watched.connections.add(connection);
    this.workspaces.set(connection.workspaceId, watched);
    const own = [...(this.people.get(connection.userId) ?? []), connection];
    this.people.set(connection.userId, own);
    for (const old of own.slice(0, -LIVE.perPerson)) old.end();
    this.schedule();
  }

  /** Safe to call again for a connection that is gone. */
  private remove(connection: Connection): void {
    const watched = this.workspaces.get(connection.workspaceId);
    watched?.connections.delete(connection);
    if (watched && watched.connections.size === 0) this.workspaces.delete(connection.workspaceId);
    const own = this.people.get(connection.userId)?.filter((other) => other !== connection) ?? [];
    if (own.length) this.people.set(connection.userId, own);
    else this.people.delete(connection.userId);
    if (this.workspaces.size === 0) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private schedule(): void {
    if (this.timer || this.closed || this.workspaces.size === 0) return;
    this.timer = setTimeout(async () => {
      try {
        await this.tell();
      } catch (error) {
        this.logger.warn(`Live updates could not read the change log: ${errorForLog(error)}`);
        captureError(error);
      }
      this.timer = undefined;
      this.schedule();
    }, LIVE.pollMs);
    this.timer.unref();
  }

  /** Looks at every watched workspace once, and tells whoever has new rows. */
  private async tell(): Promise<void> {
    const heads = await this.database.db
      .select({ workspaceId: workspaceCounter.workspaceId, head: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(inArray(workspaceCounter.workspaceId, [...this.workspaces.keys()]));
    for (const { workspaceId, head } of heads) {
      const watched = this.workspaces.get(workspaceId);
      if (!watched || head <= watched.cursor) continue;
      const rows = await this.database.db
        .selectDistinct({ userId: change.userId })
        .from(change)
        .where(
          and(
            eq(change.workspaceId, workspaceId),
            gt(change.seq, watched.cursor),
            lte(change.seq, head),
            inArray(change.userId, [...new Set([...watched.connections].map((connection) => connection.userId))]),
          ),
        );
      watched.cursor = head;
      const changed = new Set(rows.map((row) => row.userId));
      for (const connection of watched.connections) {
        if (changed.has(connection.userId)) connection.event('changed');
      }
    }
  }

  private async head(workspaceId: string): Promise<number> {
    const [row] = await this.database.db
      .select({ head: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, workspaceId));
    return row?.head ?? 0;
  }
}
