/**
 * Fake sync endpoints for engine tests. The push endpoint has the server's batch semantics (sync-protocol.md, Batch
 * semantics): one mutation at a time in array order, a stored result per `(client_id, mutation_id)` answered again on
 * a replay, and an `error` that stops the batch and stores nothing. The pull endpoint answers what a test queued.
 * Imported only by tests.
 */
import {
  type MutationResultEntry,
  type PullRequest,
  type PushRequest,
  pullRequestSchema,
  pushRequestSchema,
  type RejectionCode,
} from '@thrustq/shared';
import { ApiRequestError } from '../api/error';
import type { PullSender, PushSender } from './engine';

type Stored = Exclude<MutationResultEntry, { status: 'error' }>;

/** An answer of the fake pull endpoint: a body, a function of the request, or an error to throw. */
export type PullAnswer = unknown | ((request: PullRequest) => unknown | Promise<unknown>);

export type FakePulls = {
  send: PullSender;
  /** Every request received, checked against the shared request schema. */
  requests: PullRequest[];
  /** Queues the answer of the next request. A request without a queued answer throws, like a dropped connection. */
  answer(...answers: PullAnswer[]): void;
};

/** A scripted pull endpoint: answers in the order they were queued. */
export function fakePulls(): FakePulls {
  const answers: PullAnswer[] = [];
  const pulls: FakePulls = {
    requests: [],
    answer: (...more) => answers.push(...more),
    send: async (body) => {
      const request = pullRequestSchema.parse(body);
      pulls.requests.push(request);
      if (answers.length === 0) throw new Error('The connection dropped');
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? await answer(request) : answer;
    },
  };
  return pulls;
}

export type FakeServer = {
  send: PushSender;
  /** The `mutation_id`s of every request received, per request. */
  requests: string[][];
  /** How many times each mutation ran (not a replay). */
  runs: Map<string, number>;
  /** Mutations to reject with `not_found`. */
  reject: Set<string>;
  /** Mutations to reject with another code. */
  rejectWith: Map<string, RejectionCode>;
  /** While set, every request throws it before the server does anything: a `401`, a `500`, a dropped connection. */
  failWith: unknown;
  /** Mutations the request checks refuse: a request with one is a `400` naming it, and nothing in it runs. */
  refuse: Set<string>;
  /** Mutations that fail with `error` (not stored) this many more times. */
  failures: Map<string, number>;
  /** Answer, but lose the response on the way back: the next request(s) throw after the server did its work. */
  loseResponses: number;
  /** While set, requests wait for it before being handled. */
  gate: Promise<void> | null;
};

/**
 * A clock on which two minutes pass between any two looks, so every retry time has come: for tests of what an engine
 * sends, not when.
 */
export function hurriedClock(): () => number {
  let at = Date.now();
  return () => {
    at += 120_000;
    return at;
  };
}

/** The API's `400` about the mutation at `index` of a push. */
export function refusal(index: number): ApiRequestError {
  return new ApiRequestError('The request is not valid', {
    code: 'validation_failed',
    status: 400,
    issues: [{ path: ['mutations', index, 'name'], message: 'Invalid' }],
  });
}

export function fakeServer(): FakeServer {
  const stored = new Map<string, Stored>();
  let nextNumber = 1;
  const server: FakeServer = {
    requests: [],
    runs: new Map(),
    reject: new Set(),
    rejectWith: new Map(),
    failWith: null,
    refuse: new Set(),
    failures: new Map(),
    loseResponses: 0,
    gate: null,
    send: async (body: PushRequest) => {
      const request = pushRequestSchema.parse(body);
      if (server.failWith !== null) throw server.failWith;
      server.requests.push(request.mutations.map((mutation) => mutation.mutation_id));
      if (server.gate) await server.gate;
      const refused = request.mutations.findIndex((mutation) => server.refuse.has(mutation.mutation_id));
      if (refused >= 0) throw refusal(refused);
      const results: MutationResultEntry[] = [];
      for (const { mutation_id, name } of request.mutations) {
        const key = `${request.client_id}:${mutation_id}`;
        const replay = stored.get(key);
        if (replay) {
          results.push(replay);
          continue;
        }
        const failures = server.failures.get(mutation_id) ?? 0;
        if (failures > 0) {
          server.failures.set(mutation_id, failures - 1);
          results.push({ mutation_id, status: 'error', code: 'internal_error', message: 'Something went wrong' });
          break;
        }
        server.runs.set(mutation_id, (server.runs.get(mutation_id) ?? 0) + 1);
        const code = server.rejectWith.get(mutation_id) ?? (server.reject.has(mutation_id) ? 'not_found' : null);
        const result: Stored = code
          ? { mutation_id, status: 'rejected', code, message: code === 'not_found' ? 'Not found' : 'Rejected' }
          : { mutation_id, status: 'applied', result: name === 'issue.create' ? { number: nextNumber++ } : {} };
        stored.set(key, result);
        results.push(result);
      }
      if (server.loseResponses > 0) {
        server.loseResponses--;
        throw new Error('The connection dropped');
      }
      return { type: 'results', results };
    },
  };
  return server;
}
