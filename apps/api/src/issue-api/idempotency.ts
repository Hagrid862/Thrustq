import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { IDEMPOTENCY_KEY_MAX_LENGTH } from '@thrustq/shared';
import type { Config } from '../config/config.js';

// `Idempotency-Key` (#405): the HTTP form of `client_mutation_id`. A write through the API is a mutation of the
// registry run by the push service, which stores the result of every `(client_id, mutation_id)` and gives a retry the
// first answer. So the key is turned into those two ids, the same ones every time:
//
//   client_id    = a hash of the person: one "client" per person. It is shaped as a UUID v8, and `POST /api/sync/push`
//                  takes only a v7 `client_id`, so API writes and pushes never share one.
//   mutation_id  = a hash of the person, the key and which mutation of the request it is (a `PATCH` is several).
//   new row ids  = the same, so a retried create finds the issue or comment it made.
//   claim id     = a hash of the person and the key: the row that says which request the key is for (#581). The same
//                  key with another target or body is refused, not answered with the first request's result.
//
// The other ids look like a UUID v7 (the registry's schema wants that shape). No id carries a time: nothing orders by them.
//
// The id a key gives can already be taken by another row. Such a create uses a spare one instead (`spareRow`): the
// same on every retry too. A label of the same workspace is the exception (`isOwnRow` in issue-writer.service.ts).

/** One printable character each (no spaces, no control characters): what a header can hold without surprises. */
const KEY_PATTERN = new RegExp(`^[\\x21-\\x7e]{1,${IDEMPOTENCY_KEY_MAX_LENGTH}}$`);

export const isIdempotencyKey = (value: string): boolean => KEY_PATTERN.test(value);

/** 16 bytes as a UUID shaped string: `version` and the RFC 9562 variant set, the rest from `bytes`. */
function uuidShaped(bytes: Buffer, version: 7 | 8): string {
  const b = Buffer.from(bytes.subarray(0, 16));
  b[6] = ((b[6] ?? 0) & 0x0f) | (version << 4);
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function hash(...parts: readonly string[]): Buffer {
  return createHash('sha256').update(parts.join('\u0000'), 'utf8').digest();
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

const derive = (...parts: readonly string[]): string => uuidShaped(hash(...parts), 7);

/**
 * The client id API writes were stored under before migration 0032. A release from before it may still store a result
 * there after the migration copied the rows (while it serves, or after a roll back), so it is read too. A push can
 * use this id, so only the person's own rows under it count.
 */
export const formerApiClientId = (userId: string): string => derive('thrustq-api-client', userId);

/** The client id of every API write of a person. Version 8 on purpose: see the top of the file. */
export const apiClientId = (userId: string): string => uuidShaped(hash('thrustq-api-client', userId), 8);

const SPARE_ROW_PURPOSE = 'thrustq-api-spare-row';

/**
 * The key of the spare row ids, from `SIGN_IN_CODE_SECRET`. Production requires the secret. Elsewhere, without it, one
 * random key per process.
 */
export function deriveSpareRowKey(config: Pick<Config, 'SIGN_IN_CODE_SECRET'>): Buffer {
  const secret = config.SIGN_IN_CODE_SECRET;
  if (!secret) return randomBytes(32);
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), SPARE_ROW_PURPOSE, 32));
}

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

  /** The id to use when someone else's row holds `row(part)`. */
  spareRow(secret: Buffer, part: string): string {
    const parts = [this.userId, this.key ?? this.random, part].join('\u0000');
    return uuidShaped(createHmac('sha256', secret).update(parts, 'utf8').digest(), 7);
  }
}
