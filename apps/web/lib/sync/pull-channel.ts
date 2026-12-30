/**
 * Hands the pulls a tab applied to the other tabs on its local database. Their stores are then behind the database,
 * and with these they change only what the pulls changed, instead of reading the whole copy again (#610).
 */
import { SYNC_PROTOCOL_VERSION } from '@thrustq/shared';
import { LOCAL_SCHEMA_VERSION, type LocalDatabase, type PullChanges } from '../local-db';

/** A pull another tab applied: the state of the copy it was made to, the one it left, and what it wrote. */
export type AppliedPull = { from: string; to: string; response: PullChanges };

export type PullShare = {
  /** After a pull is committed. One too large to hand over is left out: the others read the copy. */
  announce(pull: AppliedPull): void;
  /** The copy was reset: what was handed over before does not lead anywhere now. */
  announceReset(): void;
  /**
   * The pulls other tabs applied that lead a store from the state `from` to the state `to`, in order; `null` when not
   * all of them are here.
   */
  path(from: string, to: string): PullChanges[] | null;
  close(): void;
};

/** Changes and purged scopes kept at most: past this, reading the copy is no worse. The oldest go first. */
export const MAX_SHARED_CHANGES = 10_000;

/** Pulls kept at most. */
const MAX_SHARED_PULLS = 200;

type Message = { version: string; pull: AppliedPull | null };

/** Only a tab of the same local schema and protocol can use the rows. */
const VERSION = `${LOCAL_SCHEMA_VERSION}:${SYNC_PROTOCOL_VERSION}`;

const sizeOf = ({ response }: AppliedPull) =>
  response.changes.length + response.purge.projects.length + response.purge.teams.length;

export function sharePulls(db: LocalDatabase): PullShare {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`${db.name}:pulls`);
  let kept: AppliedPull[] = [];
  let size = 0;
  let closed = false;
  const forget = () => {
    kept = [];
    size = 0;
  };
  if (channel) {
    channel.onmessage = (event: MessageEvent<Message>) => {
      const { version, pull } = event.data;
      if (pull === null || version !== VERSION) return forget();
      kept.push(pull);
      size += sizeOf(pull);
      while (size > MAX_SHARED_CHANGES || kept.length > MAX_SHARED_PULLS) size -= sizeOf(kept.shift() as AppliedPull);
    };
  }
  const post = (pull: AppliedPull | null) => {
    if (!closed) channel?.postMessage({ version: VERSION, pull } satisfies Message);
  };
  return {
    announce(pull) {
      if (sizeOf(pull) <= MAX_SHARED_CHANGES) post(pull);
    },
    announceReset() {
      forget();
      post(null);
    },
    path(from, to) {
      const path: PullChanges[] = [];
      let at = from;
      for (const pull of kept) {
        if (at === to) break;
        if (pull.from !== at) continue;
        path.push(pull.response);
        at = pull.to;
      }
      return at === to ? path : null;
    },
    close() {
      closed = true;
      forget();
      channel?.close();
    },
  };
}
