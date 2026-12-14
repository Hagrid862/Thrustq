import type { z } from 'zod';

/**
 * How a failed run is tried again (pg-boss retries a job whose handler threw, or that ran past `timeoutSeconds`).
 * After `limit` retries the job is failed and kept for pg-boss's retention, for a look in the database.
 */
export interface RetryPolicy {
  /** Retries after the first attempt. 0 runs the job once. */
  readonly limit: number;
  /** Seconds before the first retry. */
  readonly delaySeconds: number;
  /** Doubles the delay at each retry, with some jitter. */
  readonly backoff: boolean;
}

/**
 * One kind of background job (ADR 0003): its queue name, its payload and how it is retried. Declared once with
 * `defineJob` and passed both to `Jobs.enqueue` and to `Jobs.register` with its handler, so a payload is typed and
 * validated on both ends.
 *
 * Jobs run at least once: a job can run again after its handler did its work (a crash before the job was marked
 * complete, a timeout, a retry), so **every handler must be idempotent**. A payload carries ids, never secrets: it is
 * stored as plain JSON in the `pgboss` schema.
 */
export interface JobDefinition<Payload extends z.ZodType = z.ZodType> {
  /** The pg-boss queue: lowercase letters, digits, `.`, `-` and `_`, such as `invitation.send-email`. */
  readonly name: string;
  readonly payload: Payload;
  readonly retry: RetryPolicy;
  /** How long one run may take before pg-boss counts it as failed and retries it. */
  readonly timeoutSeconds: number;
  /**
   * `standard`: every job runs. `singleton`: at most one job of the queue runs at a time, across every API instance;
   * others wait. For maintenance that must not overlap, such as the cleanup.
   */
  readonly concurrency: 'standard' | 'singleton';
}

/** The payload a handler receives: the schema's output. */
export type JobPayload<Definition extends JobDefinition> = z.output<Definition['payload']>;

/** What a handler knows about the run besides the payload. */
export interface JobContext {
  readonly id: string;
  /** 0 on the first attempt. */
  readonly retryCount: number;
  /** Aborted when the run times out or the runner stops: long handlers check it between steps. */
  readonly signal: AbortSignal;
}

export type JobHandler<Definition extends JobDefinition> = (
  payload: JobPayload<Definition>,
  context: JobContext,
) => Promise<void>;

/** A cron schedule for a job without a payload (`z.object({})`), such as the cleanup. */
export interface JobSchedule {
  /** Five fields, e.g. `17 * * * *`; a sixth, leading field is seconds (`0-59/5 * * * * *`). */
  readonly cron: string;
  /** An IANA time zone the expression is read in, e.g. `UTC` or `Europe/Warsaw`. */
  readonly timeZone: string;
}

const QUEUE_NAME = /^[a-z][a-z0-9._-]{0,62}$/;

export function defineJob<Payload extends z.ZodType>(definition: JobDefinition<Payload>): JobDefinition<Payload> {
  if (!QUEUE_NAME.test(definition.name)) throw new Error(`Invalid job name "${definition.name}"`);
  return Object.freeze(definition);
}
