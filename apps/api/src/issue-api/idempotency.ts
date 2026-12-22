import { createHash, randomBytes } from 'node:crypto';
import { IDEMPOTENCY_KEY_MAX_LENGTH } from '@thrustq/shared';

// `Idempotency-Key` (#405): the HTTP form of `client_mutation_id`. A write through the API is a mutation of the
// registry run by the push service, which stores the result of every `(client_id, mutation_id)` and gives a retry the
// first answer. So the key is turned into those two ids, the same ones every time:
//
//   client_id    = a hash of the person: one "client" per person, so no one can reach another person's results, and
//                  the push service's "this client belongs to another person" check never fires.
//   mutation_id  = a hash of the person, the key and which mutation of the request it is (a `PATCH` is several).
//   new row ids  = the same, so a retried create finds the issue or comment it made.
//   claim id     = a hash of the person and the key: the row that says which request the key is for (#581). The same
//                  key with another target or body is refused, not answered with the first request's result.
//
// Both ids look like a UUID v7 (the registry's schema wants that shape). They carry no time: nothing orders by them.

/** One printable character each (no spaces, no control characters): what a header can hold without surprises. */
const KEY_PATTERN = new RegExp(`^[\\x21-\\x7e]{1,${IDEMPOTENCY_KEY_MAX_LENGTH}}$`);

export const isIdempotencyKey = (value: string): boolean => KEY_PATTERN.test(value);

/** 16 bytes as a UUID v7 shaped string: version 7 and the RFC 9562 variant set, the rest from `bytes`. */
function uuid7Shaped(bytes: Buffer): string {
  const b = Buffer.from(bytes.subarray(0, 16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function derive(...parts: readonly string[]): string {
  return uuid7Shaped(createHash('sha256').update(parts.join('\u0000'), 'utf8').digest());
}

/** What tells one request from another: what it writes to, and what it writes. Stored as hashes, not as text. */
export interface Fingerprint {
  readonly target: string;
  readonly body: string;
}

/** JSON with the keys of every object in order, so the order a client wrote them in does not matter. */
const canonical = (value: unknown): string =>
  JSON.stringify(value ?? null, (_, entry: unknown) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );

const hashOf = (value: unknown): string => createHash('sha256').update(canonical(value), 'utf8').digest('hex');

/** `target` is the operation and the resolved ids it names, `body` the parsed request body (nothing for a `DELETE`). */
export const fingerprint = (target: readonly string[], body?: unknown): Fingerprint => ({
  target: hashOf(target),
  body: hashOf(body),
});

/** The client id of every API write of a person. */
export const apiClientId = (userId: string): string => derive('thrustq-api-client', userId);

/**
 * The ids of one request's mutations. With a key they are the same on every retry; without one they are new every
 * time, so a request has no idempotency, which the docs say.
 */
export class RequestIds {
  private readonly random = randomBytes(32).toString('hex');

  constructor(
    private readonly userId: string,
    readonly key: string | undefined,
  ) {}

  /** The id of the `part`-th mutation of the request (`'issue.create'`, `'issue.set_title'`, …). */
  mutation(part: string): string {
    return derive('thrustq-api-mutation', this.userId, this.key ?? this.random, part);
  }

  /** The id of the row that says which request the key is for. */
  claim(): string {
    return derive('thrustq-api-request', this.userId, this.key ?? this.random);
  }

  /** The id of a row the request creates (the issue, the comment). */
  row(part: string): string {
    return derive('thrustq-api-row', this.userId, this.key ?? this.random, part);
  }
}
