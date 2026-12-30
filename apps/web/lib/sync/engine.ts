/**
 * The web sync engine. `mutate` applies a named mutation optimistically with the shared mutator, stores it in the
 * persistent queue and pushes the queue in order (#166). `pull` brings the confirmed copy up to date: changes, purge
 * and bootstrap in one local transaction with the new cursor, then a rebase of the queue on top; `reset` and
 * `upgrade_required` as the protocol says (#167). `start` runs the loop: a round on start, on focus, when the tab
 * shows again or the connection comes back, a pull after each push and every 30 seconds while the tab is visible.
 *
 * Rejections and drops roll back and run the dangling rule (after a push answer, and inside the pull's local
 * transaction), and are reported per batch through `onRollback`; the connection state and sync status are
 * `getStatus` / `subscribeStatus`; failed rounds retry with backoff, and nothing is pushed before the retry time,
 * from any tab; a `401` stops sync and keeps everything local (#168). A change the server refuses with a `400` is
 * found by sending changes one at a time, stops sync, and waits for the person to discard it (#678).
 *
 * Framework-free: the UI reads the store through its selectors and calls `mutate`.
 */
import {
  asNotificationChanges,
  type MutationArgs,
  type MutationDefinition,
  type MutationName,
  type MutationResultEntry,
  type MutatorContext,
  mutationRegistry,
  type OfflineMutationName,
  optimisticMutators,
  type PullRequest,
  type PushRequest,
  parsePullResponse,
  pushResponseSchema,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  type SyncEntity,
  type SyncView,
  uuid7Timestamp,
} from '@thrustq/shared';
import { ApiRequestError } from '../api/error';
import { issueKey } from '../issue/issue-key';
import {
  applyPullChanges,
  type CommentHold,
  CopyTakenError,
  copyIsFromBeforeStatuses,
  type DescriptionDraft,
  descriptionSaveOf,
  ENTITY_TABLES,
  enqueueMutation,
  foldSave,
  forgetDraft,
  forgetMutations,
  forgetUsedDraft,
  getResultMark,
  getSyncState,
  grownFrom,
  journalDraft,
  journaledDraft,
  journalMutation,
  type LocalDatabase,
  markMutationRefused,
  mergeIntoDraft,
  type PullChanges,
  type PushHold,
  pendingMutations,
  pruneDrafts,
  type QueuedMutation,
  type QueueEntry,
  type RecordedPushResults,
  readDrafts,
  readQueue,
  readSyncMeta,
  recordPushResults,
  recoverJournal,
  removeMutations,
  resetConfirmedCopy,
  type SyncState,
  savedTextOf,
  spendDraft,
  type UsedDraft,
  uuid7,
  watchComment,
  watchDrafts,
  writePushHold,
} from '../local-db';
import { safeReportError } from '../report-error';
import { loadStore, readConfirmedRows } from '../store/load';
import { snapshotRows } from '../store/pull';
import type { Store } from '../store/store';
import type { TableRows } from '../store/tables';
import type { OptimisticLayer } from '../store/view';
import { backoffDelay } from './backoff';
import { anchorsOf, findDangling } from './dangling';
import { DraftStore } from './drafts';
import { browserEnvironment, type SyncEnvironment } from './environment';
import { browserLock, type SyncLock, syncLockName } from './lock';
import type { PullShare } from './pull-channel';
import { ParsedPull } from './pull-lines';
import { type DiscardOutcome, discardRefused, type RefusedChange, refusedChangeOf, refusesChange } from './refused';
import type { Rollback, RollbackReason } from './rollbacks';
import { type SyncStatus, SyncStatusTracker, type SyncStopReason } from './status';

/** Sends a push request and returns the response body. Throws when there is no `200` answer. */
export type PushSender = (request: PushRequest, signal: AbortSignal) => Promise<unknown>;

/**
 * Sends a pull request and returns the response body. Throws when there is no `200` answer. `answering` may be called
 * when the answer starts to arrive, which for a large one is long before it is all here.
 */
export type PullSender = (request: PullRequest, signal: AbortSignal, answering?: () => void) => Promise<unknown>;

export type SyncEngineOptions = {
  db: LocalDatabase;
  store: Store;
  /** The person signed in: `creator_id` and `author_id` of optimistic rows. */
  userId: string;
  workspaceId: string;
  send: PushSender;
  sendPull: PullSender;
  /** Defaults to the Web Locks API across tabs. */
  lock?: SyncLock;
  /** Hands applied pulls to the other tabs, and takes theirs. Without it their pulls are read from the database. */
  pulls?: PullShare;
  /** Debounce of the push after a local change, in ms. `null`: only explicit `push()` calls push. */
  pushDelay?: number | null;
  /** The pull timer of a started loop, in ms: every 30 seconds while the tab is visible by default. */
  pullInterval?: number;
  /** Visibility and wake-ups of the started loop. Defaults to this tab's (`browserEnvironment`). */
  environment?: SyncEnvironment;
  /** The `mutation_id` of a new mutation. Defaults to a fresh `uuid7`; the shared vectors pass their own. */
  newMutationId?: () => string;
  /** After each push response is stored. */
  onResults?: (recorded: RecordedPushResults) => void;
  /**
   * Mutations rolled back together: per push answer (rejected, given up after errors, and their dependants) and per
   * pull (dropped by the dangling rule). The app raises one notice per issue (`showRollbackNotices`).
   */
  onRollback?: (rollbacks: Rollback[]) => void;
  /** After each `push()`, with how it ended. */
  onPush?: (outcome: PushOutcome) => void;
  /** After each `pull()`, with how it ended. */
  onPull?: (outcome: PullOutcome) => void;
  /**
   * A push or pull was answered `401`: sync stopped, the local copy and the queue stay on disk. Called once; the API
   * client already sends the person to sign-in, and the queue is pushed by the next engine once they are back.
   */
  onUnauthorized?: (error: unknown) => void;
  /**
   * A push or pull was answered `404 not_found`: the person is no longer a member of the workspace (or it is gone).
   * Sync stopped; called once. The caller deletes the local database, queue included (ADR 0002, point 3).
   */
  onRemoved?: (error: unknown) => void;
  /**
   * A push was answered `409 conflict`: the server holds results of this `client_id` for another person. Sync stopped;
   * called once. The caller deletes the local database and starts again with a new one (spec, Request errors).
   */
  onConflict?: (clientId: string) => void;
  /** Random numbers in `[0, 1)` for the backoff jitter. */
  random?: () => number;
  /** The clock of the retry times, in ms since the epoch. Defaults to `Date.now`. */
  now?: () => number;
  /**
   * The server no longer speaks this protocol version. Called at most once per engine, which then stops pushing and
   * pulling; the web reloads once (`reloadForUpgrade`).
   */
  onUpgradeRequired?: (minProtocolVersion: number) => void;
  /**
   * A pull found the confirmed copy taken over by another build (`CopyTakenError`) and wrote nothing. The web closes
   * the engine and loads the newer code.
   */
  onCopyTaken?: () => void;
};

/** How a mutation ended, as far as this tab saw it. */
export type MutationOutcome =
  | { status: 'applied'; result: Record<string, unknown> }
  | Omit<Extract<MutationResultEntry, { status: 'rejected' }>, 'mutation_id'>
  /** Rolled back without a rejection: five `error` results in a row, or the dangling rule. */
  | { status: 'dropped' }
  /**
   * Another tab pushed it and its entry left the queue before this tab saw the result. Its effect, if it was applied,
   * is in the store now; if it was refused, that tab showed the notice.
   */
  | { status: 'elsewhere' };

export type MutationHandle = {
  mutationId: string;
  /**
   * Resolves when the mutation's fate is known: this tab stored its result, rolled it back, or saw it leave the
   * queue after another tab pushed it (`elsewhere`). Never rejects; doesn't resolve if the engine closes first. For
   * online mutations, whose effect the UI waits for.
   */
  settled: Promise<MutationOutcome>;
};

/** One named mutation with its arguments, as `mutateMany` takes it: the pair `mutate` takes, as a value. */
export type MutationRequest = { [N in MutationName]: { name: N; args: MutationArgs<N> } }[MutationName];

type PushStatus =
  /** Nothing was pending. */
  | { status: 'idle' }
  /** Every pending entry got a final result. */
  | { status: 'pushed'; batches: number }
  /** A mutation got an `error` result: it stays at the head of the queue. Pushed again with backoff. */
  | { status: 'retry'; batches: number }
  /** Nothing more was sent: the last push failed and its retry time hasn't come. Push again at `retryAt`. */
  | { status: 'waiting'; batches: number; retryAt: number }
  /** No usable answer (network, 5xx, 401, an invalid body). The queue is as it was; push again later. */
  | { status: 'failed'; batches: number; error: unknown }
  /** The server refuses one change (#678): sync stopped until the person discards it. */
  | { status: 'refused'; batches: number }
  | { status: 'upgrade_required'; batches: number }
  /** `close()` was called. */
  | { status: 'closed'; batches: number };

export type PushOutcome = PushStatus & {
  /** What `onResults` threw first. The results were stored all the same, so `status` is not affected. */
  callbackError?: unknown;
};

/** How a pull ended. A pull never rejects. */
export type PullOutcome =
  /** The response was applied and the queue rebased on it. `resets`: `reset` answers handled on the way. */
  | { status: 'pulled'; cursor: string; resets: number; removedMutationIds: string[] }
  /**
   * The answer belongs to a pull sent from another state: another pull was applied meanwhile (two tabs without a
   * shared lock, a late answer). Nothing was written.
   */
  | { status: 'stale' }
  /**
   * No usable answer (network, 5xx, 401, an invalid body) or a local failure. The local copy and cursor are as they
   * were; after a `reset` (`resets > 0`) the confirmed copy is already gone, as the protocol wants.
   */
  | { status: 'failed'; error: unknown; resets: number }
  | { status: 'upgrade_required' }
  /** `close()` was called, or an earlier answer was `upgrade_required`. */
  | { status: 'closed' };

export type PushOptions = {
  /**
   * Don't wait out the backoff of a failed request, as when the connection comes back: the person signs out, and there
   * is no later. A `Retry-After` and the wait after an `error` result stay.
   */
  endBackoff?: boolean;
};

/**
 * The connection a request went out on (`connectionEpoch` when it was sent). Not when the call was made: the browser
 * runs the `online` wake-up, which starts a round, before the listener that counts the connection change.
 */
type Sent = { sentOn: number };

/** What one `push()` has done so far, kept where its error handler can read it. */
type PushProgress = Sent & { batches: number; callbackError?: unknown };

/** A mutation waiting for its outcome; `enqueuedAt` is the `epoch` when its queue write finished. */
type Waiter = { resolve: (outcome: MutationOutcome) => void; enqueuedAt: number | null };

/** Whether an error is the API's `401`: the session is gone. */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 401;
}

/**
 * Whether an error says the person lost the workspace: a `404` that is the API's own `not_found` body. A `404` from a
 * proxy or a deploy in between (any other body) says nothing and must never delete a copy (spec, Request errors).
 */
export function isRemoved(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404 && error.code === 'not_found';
}

/** The push's `409`: the `client_id` belongs to another person on the server. */
function isConflict(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 409 && error.code === 'conflict';
}

/**
 * A `400` is a bug in this client (spec, Request errors): stop syncing until the app reloads. A push's `400` about one of
 * its changes is handled before this (`refusesChange`).
 */
function isClientError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 400;
}

/** The `Retry-After` of a `429` or `503`, in ms. */
function retryAfterMs(error: unknown): number {
  return error instanceof ApiRequestError && error.retryAfterSeconds !== undefined ? error.retryAfterSeconds * 1000 : 0;
}

/**
 * A `503` with `Retry-After` from the API itself: it is at its limit of first syncs (sync-protocol.md, Request errors).
 * The person waits their turn; nothing failed.
 */
function isBusy(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === 'service_unavailable' && retryAfterMs(error) > 0;
}

/** A success that didn't arrive whole: the line dropped, or the server cut a first sync that was holding others up. */
function isCutOff(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 200;
}

const DEFAULT_PUSH_DELAY = 25;

/** Every 30 seconds while the tab is visible (ADR 0002, Seeing other people's changes). */
export const DEFAULT_PULL_INTERVAL = 30_000;

/** `reset` answers in a row one pull follows before it gives up: the follow-up pull has `cursor: null`. */
const MAX_RESETS = 2;

/** Room for the request around the envelopes. */
const REQUEST_OVERHEAD_BYTES = 1024;

const encoder = new TextEncoder();

/** The queue entry's result while its layer is replayed; it changes when the server answers. */
type LayerState = { result: Record<string, unknown> | null };

/**
 * A mutation applied to the store whose queue write may not be visible to a queue read yet. Kept until a rebuild
 * reads the queue after the write: `enqueuedAt` is the `epoch` when the write finished.
 */
type LocalLayer = { layer: OptimisticLayer; state: LayerState; enqueuedAt: number | null };

function sentSomething(outcome: PushOutcome): boolean {
  return outcome.status !== 'idle' && outcome.batches > 0;
}

/** A queue entry the dangling rule removed, with the anchor it lost. */
type Dropped = { entry: QueueEntry; reason: Extract<RollbackReason, { kind: 'dangling' }> };

/** What the transaction of a pull reads for the store, as the database holds it after the pull. */
type Committed = { dangling: Dropped[]; queue: QueueEntry[]; state: SyncState; rows: TableRows | null };

/** The cursor and held sets as one comparable key. */
function stateKey(state: Pick<SyncState, 'cursor' | 'held'>): string {
  return JSON.stringify([state.cursor, [...state.held.teams].sort(), [...state.held.projects].sort()]);
}

function isOffline(definition: MutationDefinition | undefined): definition is MutationDefinition & { online: false } {
  return definition !== undefined && !definition.online;
}

/**
 * Oldest first, at most 100 entries and `SYNC_LIMITS.pushBytes`, but always at least one. A second description save
 * of an issue, or content save of a document, waits for the next request: it is written against the version the first one makes, and the server tracks
 * no dependencies. Sent together, it could land on a version someone else's edit made and silently replace their text
 * after the first was refused. Apart, the answer to the first comes before the second is sent (`foldIntoDrafts`).
 */
function takeBatch(entries: readonly QueueEntry[]): QueueEntry[] {
  const batch: QueueEntry[] = [];
  const saving = new Set<string>();
  let bytes = REQUEST_OVERHEAD_BYTES;
  for (const entry of entries) {
    const { mutation_id, name, args } = entry;
    const saved = savedTextOf(entry);
    if (saved !== null) {
      if (saving.has(saved)) break;
      saving.add(saved);
    }
    bytes += encoder.encode(JSON.stringify({ mutation_id, name, args })).length + 1;
    if (batch.length > 0 && bytes > SYNC_LIMITS.pushBytes) break;
    batch.push(entry);
  }
  return batch;
}

/** The draft a save was made from is gone: nothing is queued. */
class DraftGone extends Error {}

export class SyncEngine {
  private readonly db: LocalDatabase;
  private readonly store: Store;
  private readonly options: SyncEngineOptions;
  private readonly lock: SyncLock;
  private readonly lockName: string;
  private readonly layerStates = new Map<string, LayerState>();
  private readonly waiters = new Map<string, Waiter>();
  private readonly abort = new AbortController();
  private readonly localLayers = new Map<string, LocalLayer>();
  private readonly draftStore = new DraftStore();
  /** The server refused a push: up to this `seq`, changes are sent one at a time, so that its answer names one. */
  private isolateThrough: number | null = null;
  /** Mutations whose queue write this tab is waiting for: their journal copy is not left over. */
  private readonly writing = new Set<string>();
  /** Another tab deleted the database (sign-out, removal): nothing of this person is written beside it any more. */
  private databaseDeleted = false;
  private readonly environment: SyncEnvironment;
  private inFlight: Promise<PushOutcome> | null = null;
  private pushAgain = false;
  private pullInFlight: Promise<PullOutcome> | null = null;
  /** A `refreshQueue` waiting for the lock. */
  private queueRefresh: Promise<void> | null = null;
  private pullAgain = false;
  /** The copy came from an older API and was dropped for a full download (`copyIsFromBeforeStatuses`). */
  private downloadedAgain = false;
  /**
   * Counts the moments the copy starts needing a pull (a connection change, a push that sent something, a failure).
   * A pull clears `catchingUp` only if none came since it started: an in-flight pull can't hold what a push sent
   * after its request left (known gap of #311).
   */
  private catchUpSeq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pullTimer: ReturnType<typeof setInterval> | null = null;
  private stopWaking: (() => void) | null = null;
  private stopWatchingServer: (() => void) | null = null;
  private started = false;
  /** `start()` was called: a sync that stopped before or since starts again after a discard. */
  private startRequested = false;
  private closed = false;
  private upgradeRequired = false;
  private stopped: SyncStopReason | null = null;
  private readonly status: SyncStatusTracker;
  private stopWatchingConnection: (() => void) | null = null;
  /** Whether the last push, or pull, failed: each recovers on its own. */
  private pushFailing = false;
  private pullFailing = false;
  /** The first sync was cut off once, and is being asked for again. */
  private firstPullCut = false;
  /**
   * Failures in a row behind the retry timers: the backoff's attempt. A push that reached the network or the server
   * counts in the database instead (`PushHold`), so only local push failures are counted here.
   */
  private pushFailures = 0;
  private pullFailures = 0;
  private pushRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private pullRetryTimer: ReturnType<typeof setTimeout> | null = null;
  /** The retry time the last push met or set, for its timer. */
  private pushHeldUntil: number | null = null;
  /** When the connection last came back, or sign-out asked to send: a backoff from before is over. */
  private backoffEndedAt = 0;
  private conflictedClientId = '';
  private stopWatchingDrafts: (() => void) | null = null;
  /** Counts connection changes: a request that failed across one says nothing about the connection now. */
  private connectionEpoch = 0;
  /** Counts queue writes and queue reads, to order them (`LocalLayer`). */
  private epoch = 0;
  /**
   * The cursor and held sets the store's confirmed copy belongs to. `null` before `load()`, and while the store shows
   * a download that is not in the database.
   */
  private storeState: string | null = null;

  constructor(options: SyncEngineOptions) {
    this.options = options;
    this.db = options.db;
    this.store = options.store;
    this.lock = options.lock ?? browserLock;
    this.lockName = syncLockName(options.db.name);
    this.environment = options.environment ?? browserEnvironment();
    this.status = new SyncStatusTracker({ online: this.environment.isOnline() });
    options.db.on('versionchange', (event) => {
      if (event.newVersion !== null) return;
      this.databaseDeleted = true;
      this.unwatchDrafts();
    });
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** The sync status the UI shows (`useSyncStatus`). The same object until it changes. */
  getStatus(): SyncStatus {
    return this.status.get();
  }

  /** Calls `listener` whenever `getStatus()` changes. */
  subscribeStatus(listener: () => void): () => void {
    return this.status.subscribe(listener);
  }

  /** Whether `mutate` may be called: sync has not stopped (a `401`, a client bug, an upgrade, `close()`). */
  get canMutate(): boolean {
    return this.stopped === null && !this.closed && !this.upgradeRequired;
  }

  /**
   * Reads the confirmed copy and the queue into the store in one batch: the person's pending changes are visible
   * from the first frame, also after a reload or a tab closed mid-push. Sends nothing: what is pending goes with the
   * first round of `start()`, once the app knows who is signed in. `onShown` is called when the screen can be drawn,
   * before comments, Activity and old IDs are read (`loadStore`).
   */
  async load(onShown?: () => void): Promise<void> {
    // What the last page showed but IndexedDB may not have (#566) goes in first, so the first read has it.
    await this.recoverLeftBehind();
    const readAt = ++this.epoch;
    const state = await loadStore(
      this.store,
      this.db,
      (queue) => this.layersOf(queue, readAt),
      (shown) => {
        this.storeState = stateKey(shown);
        onShown?.();
      },
    );
    this.storeState = stateKey(state);
    this.draftStore.load(await readDrafts(this.db));
    // A change refused before this page loaded shows at once. The first push sends it once more (#678).
    this.showRefused(refusedChangeOf(await readQueue(this.db)));
    // Every tab shows the drafts as they are now: another one may make, edit or discard them.
    this.unwatchDrafts();
    if (!this.closed) this.stopWatchingDrafts = watchDrafts(this.db, (drafts) => this.draftStore.merge(drafts));
    this.status.update({ hasCopy: state.cursor !== null });
    await this.refreshPending();
  }

  /**
   * Tells where this device has a comment, whichever tab posted it, now and as the queue changes: the store has only
   * what this tab has read. A closed engine says nothing, so nothing is taken for refused. Returns a function that
   * stops it.
   */
  watchComment(commentId: string, change: (hold: CommentHold) => void): () => void {
    return watchComment(
      this.db,
      commentId,
      (hold) => {
        if (!this.closed) change(hold);
      },
      safeReportError,
    );
  }

  /** The description draft of an issue (a save the server refused, ADR 0002), or `undefined`. */
  getDraft(issueId: string): DescriptionDraft | undefined {
    return this.draftStore.get(issueId);
  }

  /** Calls `listener` whenever a description draft appears, changes or goes. */
  subscribeDrafts = (listener: () => void): (() => void) => this.draftStore.subscribe(listener);

  /**
   * The person changed the text of a draft: it keeps their version, and nothing replaces it any more. `over` is the
   * text they typed on top of: when the draft has moved on since (another tab's save folded into it), only that is
   * replaced and the rest stays (`mergeDraftText`). No draft, or nothing to change, no change.
   */
  async editDraft(issueId: string, text: string, over?: string): Promise<void> {
    // A closed engine writes nothing, as in `mutate`: after a sign-out no text may be left in `localStorage`.
    if (this.closed) return;
    const draft = this.draftStore.get(issueId);
    if (!draft) return;
    const changed = mergeIntoDraft(draft, text, over ?? draft.text);
    if (changed === draft) return;
    const next: DescriptionDraft = {
      ...changed,
      grew_from: grownFrom(draft, changed.text, over ?? draft.text),
      source: 'edited',
    };
    // The page sees it at once (a click on Use mine right after leaving the field reads it); the table keeps up in
    // order, since Dexie runs transactions on one table in the order they were made.
    this.draftStore.set(next);
    if (!this.databaseDeleted) journalDraft(this.db.name, next);
    await this.db.drafts.put(next);
    forgetDraft(this.db.name, issueId, next);
  }

  /** Discard: the person gives their version up. */
  async discardDraft(issueId: string): Promise<void> {
    forgetDraft(this.db.name, issueId);
    await this.db.drafts.delete(issueId);
    this.draftStore.remove([issueId]);
  }

  /**
   * Use mine: queues the draft's text as a new `issue.set_description` against `baseVersion` (the version the person
   * has seen), and deletes the draft in the same local transaction, so a reload finds the text in the queue or in the
   * draft, never in neither. A refusal again makes a new draft. Returns `null` when there is no draft, or when another
   * tab has newer text on its way to the database: that text is shown, and nothing is sent. Newer text already stored
   * is not deleted either (`spendDraft`). `null` also when another tab discarded or used the draft first.
   */
  async sendDraft(issueId: string, baseVersion: number): Promise<MutationHandle | null> {
    const draft = this.draftStore.get(issueId);
    if (!draft) return null;
    // Read synchronously: the page changes before the first `await`, and a reload from then on keeps the send.
    const coming = journaledDraft(this.db.name, issueId);
    if (coming && coming.updated_at > draft.updated_at && coming.text !== draft.text) {
      this.draftStore.set(coming);
      return null;
    }
    this.draftStore.remove([issueId]);
    try {
      // `over: null`: a draft another save made meanwhile gets this text added, not replaced by it.
      const options = {
        consumeDraft: { issue_id: issueId, text: draft.text, updated_at: draft.updated_at },
        over: null,
      };
      if (draft.kind !== 'document') {
        const args = { issue_id: issueId, description: draft.text, base_version: baseVersion };
        return await this.mutate('issue.set_description', args, options);
      }
      // A version of its own in the history: the text it replaces stays there.
      const args = { document_id: issueId, content: draft.text, base_version: baseVersion, new_version: true };
      return await this.mutate('document.set_content', args, options);
    } catch (error) {
      if (error instanceof DraftGone) return null;
      this.draftStore.set(draft);
      // Another tab may have queued the save from its copy, which takes the row (`writeFailed` takes the save back).
      // `add` puts it back and leaves a row that is there.
      if (!this.closed && !this.databaseDeleted) await this.db.drafts.add(draft).catch(() => {});
      throw error;
    }
  }

  /**
   * Starts the loop: a round now (push what is pending, then pull), a round whenever the tab shows again, gets focus
   * or comes back online, a pull after each push that sent something, one when the server says the person's rows have
   * changed, and one every `pullInterval` while the tab is visible. Call it after `load()`: the store shows the local copy without waiting for the network.
   */
  start(): void {
    this.startRequested = true;
    if (this.started || this.closed || this.stopped) return;
    this.started = true;
    this.stopWaking = this.environment.onWake(() => {
      // A wake-up runs a round now; a push still waits for its retry time, and sets its timer again.
      this.cancelRetry();
      void this.round();
    });
    this.stopWatchingConnection = this.environment.onConnectionChange(() => this.connectionChanged());
    this.status.update({ online: this.environment.isOnline() });
    this.stopWatchingServer = this.environment.watchServer(this.options.workspaceId, () => this.requestPull());
    this.pullTimer = setInterval(() => this.requestPull(), this.options.pullInterval ?? DEFAULT_PULL_INTERVAL);
    void this.round();
  }

  /** One sync round: push first when the queue is not empty, so the pull that follows contains it. */
  async round(): Promise<void> {
    if (this.stopped) return;
    const outcome = await this.push();
    // A push that sent something asks for its pull itself.
    if (!sentSomething(outcome)) this.requestPull();
  }

  /** A pull, if the loop is started and the tab is visible: no pull runs while the tab is hidden. */
  requestPull(): void {
    if (!this.started || this.closed || this.upgradeRequired || this.stopped) return;
    if (!this.environment.isVisible()) return;
    void this.pull();
  }

  /** `online` or `offline`: the status follows; going offline means the copy has to catch up once back. */
  private connectionChanged(): void {
    this.connectionEpoch++;
    const online = this.environment.isOnline();
    if (!online) {
      this.cancelRetry();
      this.status.update({ online, catchingUp: this.needCatchUp() });
      return;
    }
    // Back online: what failed while offline is not an error; the round the `online` wake-up runs decides.
    this.backoffEndedAt = this.now();
    this.pushFailing = false;
    this.pullFailing = false;
    this.pushFailures = 0;
    this.pullFailures = 0;
    this.status.update({ online, failing: false, catchingUp: this.needCatchUp() });
  }

  /**
   * Validates the arguments with the shared schema (a `ZodError` for bad ones: a bug in the caller), applies an
   * offline mutation to the store at once, before the first `await`, then stores it in the queue and schedules a
   * push. A synchronous copy covers the time until the queue has it (`journal.ts`). An online mutation is only queued:
   * its effect arrives with the pull after its result. If the queue write fails, the optimistic change is rolled back
   * and the error rethrown.
   */
  async mutate<N extends MutationName>(
    name: N,
    args: MutationArgs<N>,
    options: { consumeDraft?: UsedDraft; over?: string | null } = {},
  ): Promise<MutationHandle> {
    if (this.closed) throw new Error('The sync engine is closed');
    const definition: MutationDefinition | undefined = mutationRegistry.get(name);
    if (!definition) throw new Error(`Unknown mutation "${name}"`);
    const parsed = definition.args.parse(args) as Record<string, unknown>;
    const mutationId = (this.options.newMutationId ?? uuid7)();
    const layer = this.layerOf({ mutation_id: mutationId, name, args: parsed, result: null });
    const local: LocalLayer | null = layer
      ? { layer, state: this.layerStates.get(mutationId) as LayerState, enqueuedAt: null }
      : null;
    if (local) {
      this.localLayers.set(mutationId, local);
      this.store.batch((tx) => tx.addLayers([local.layer]));
    }
    const waiter: Waiter = { resolve: () => {}, enqueuedAt: null };
    const settled = new Promise<MutationOutcome>((resolve) => {
      waiter.resolve = resolve;
    });
    this.waiters.set(mutationId, waiter);
    const { consumeDraft, over } = options;
    const queued: QueuedMutation = {
      mutation_id: mutationId,
      name,
      args: parsed,
      ...(over !== undefined && { over }),
    };
    this.journal(queued, consumeDraft);
    let newer: DescriptionDraft | undefined;

    try {
      if (consumeDraft === undefined) {
        await enqueueMutation(this.db, queued);
      } else {
        const { db } = this;
        await db.transaction('rw', db.queue, db.drafts, async () => {
          // Discarded or used in another tab before this one heard of it. Not when that tab has already queued this
          // very save from the journal (`writeFailed` takes it back).
          const gone = (await db.drafts.get(consumeDraft.issue_id)) === undefined;
          if (gone && (await db.queue.get({ mutation_id: mutationId })) === undefined) throw new DraftGone();
          await enqueueMutation(db, queued);
          newer = await spendDraft(db, consumeDraft);
        });
      }
    } catch (error) {
      this.writeFailed([mutationId]);
      this.waiters.delete(mutationId);
      this.layerStates.delete(mutationId);
      this.localLayers.delete(mutationId);
      if (layer) this.store.batch((tx) => tx.removeLayers([mutationId]));
      throw error;
    }
    this.written([mutationId]);
    if (newer) this.draftStore.set(newer);
    // Only the copy of the text that was used: another tab may have typed since.
    else if (consumeDraft !== undefined) forgetUsedDraft(this.db.name, consumeDraft);
    const enqueuedAt = ++this.epoch;
    waiter.enqueuedAt = enqueuedAt;
    if (local) local.enqueuedAt = enqueuedAt;
    this.status.update({ pending: this.status.inputsNow.pending + 1 });
    if (this.refused) void this.refreshPending();
    this.schedulePush();
    return { mutationId, settled };
  }

  /**
   * Several mutations as one step (bulk edit, #453): each is what `mutate` makes of it, an entry of its own in the
   * queue, but they reach the store in one batch (one re-render of the lists, not one per issue) and the queue in one
   * transaction, so a single push, up to `SYNC_LIMITS.mutationsPerPush` in each request, sends them together. The
   * entries keep the order given. If any argument is invalid nothing is applied (a `ZodError`, a bug in the caller); if
   * the queue write fails every optimistic change is rolled back and the error rethrown.
   */
  async mutateMany(requests: readonly MutationRequest[]): Promise<MutationHandle[]> {
    if (this.closed) throw new Error('The sync engine is closed');
    const prepared = requests.map(({ name, args }) => {
      const definition: MutationDefinition | undefined = mutationRegistry.get(name);
      if (!definition) throw new Error(`Unknown mutation "${name}"`);
      const parsed = definition.args.parse(args) as Record<string, unknown>;
      return { name, parsed, mutationId: (this.options.newMutationId ?? uuid7)() };
    });
    if (prepared.length === 0) return [];

    const locals: LocalLayer[] = [];
    for (const { name, parsed, mutationId } of prepared) {
      const layer = this.layerOf({ mutation_id: mutationId, name, args: parsed, result: null });
      if (!layer) continue;
      const local: LocalLayer = {
        layer,
        state: this.layerStates.get(mutationId) as LayerState,
        enqueuedAt: null,
      };
      this.localLayers.set(mutationId, local);
      locals.push(local);
    }
    if (locals.length > 0) this.store.batch((tx) => tx.addLayers(locals.map(({ layer }) => layer)));

    const handles = prepared.map(({ mutationId }): MutationHandle => {
      const waiter: Waiter = { resolve: () => {}, enqueuedAt: null };
      const settled = new Promise<MutationOutcome>((resolve) => {
        waiter.resolve = resolve;
      });
      this.waiters.set(mutationId, waiter);
      return { mutationId, settled };
    });
    for (const { name, parsed, mutationId } of prepared) {
      this.journal({ mutation_id: mutationId, name, args: parsed });
    }

    try {
      const { db } = this;
      await db.transaction('rw', db.queue, async () => {
        for (const { name, parsed, mutationId } of prepared) {
          await enqueueMutation(db, { mutation_id: mutationId, name, args: parsed });
        }
      });
    } catch (error) {
      const ids = prepared.map(({ mutationId }) => mutationId);
      this.writeFailed(ids);
      for (const mutationId of ids) {
        this.waiters.delete(mutationId);
        this.layerStates.delete(mutationId);
        this.localLayers.delete(mutationId);
      }
      if (locals.length > 0) this.store.batch((tx) => tx.removeLayers(ids));
      throw error;
    }
    this.written(prepared.map(({ mutationId }) => mutationId));
    const enqueuedAt = ++this.epoch;
    for (const { mutationId } of prepared) {
      const waiter = this.waiters.get(mutationId);
      if (waiter) waiter.enqueuedAt = enqueuedAt;
      const local = this.localLayers.get(mutationId);
      if (local) local.enqueuedAt = enqueuedAt;
    }
    this.status.update({ pending: this.status.inputsNow.pending + prepared.length });
    if (this.refused) void this.refreshPending();
    this.schedulePush();
    return handles;
  }

  /** The synchronous copy of a mutation, until the queue has it (#566). Before the first `await` of the caller. */
  private journal(envelope: QueuedMutation, consumeDraft?: UsedDraft): void {
    this.writing.add(envelope.mutation_id);
    if (!this.databaseDeleted) journalMutation(this.db.name, envelope, consumeDraft);
  }

  /** The queue has these: their journal copies go. */
  private written(mutationIds: readonly string[]): void {
    for (const mutationId of mutationIds) this.writing.delete(mutationId);
    forgetMutations(this.db.name, mutationIds);
  }

  /**
   * The queue write failed and the caller tells the person, so the copies go too, and so does an entry another tab
   * made from one meanwhile: nothing is sent after that. On a closed engine nobody is told, so they stay for the next
   * page.
   */
  private writeFailed(mutationIds: readonly string[]): void {
    if (this.closed) return;
    this.written(mutationIds);
    // Made after the other tab's transaction, so it runs after it and before that tab reads the queue to push.
    if (!this.databaseDeleted) void removeMutations(this.db, mutationIds).catch(safeReportError);
  }

  /** Never fails the caller: what can't be moved stays where it is for the next time. */
  private async recoverLeftBehind(): Promise<void> {
    try {
      const { written, used } = await recoverJournal(this.db, this.writing);
      // The page shows the drafts from memory: without this "use mine" would send the text from before.
      for (const draft of written) this.draftStore.set(draft);
      this.draftStore.remove(used);
    } catch (error) {
      safeReportError(error);
    }
  }

  /**
   * Pushes every pending entry, oldest first, in batches, under the sync lock. One push at a time: a call while one
   * runs returns it and pushes once more after it, for entries queued meanwhile. Never rejects.
   */
  push({ endBackoff = false }: PushOptions = {}): Promise<PushOutcome> {
    if (endBackoff) this.backoffEndedAt = this.now();
    this.cancelScheduledPush();
    if (this.inFlight) {
      this.pushAgain = true;
      return this.inFlight;
    }
    const progress: PushProgress = { batches: 0, sentOn: this.connectionEpoch };
    this.pushHeldUntil = null;
    const run = this.withSyncLock(() => this.pushPending(progress))
      // A local failure (the database closed, storage full) is a failed push too: nothing was stored, push again.
      .catch((error: unknown): PushOutcome => ({ status: 'failed', batches: progress.batches, error }))
      .then((outcome): PushOutcome => {
        const { callbackError } = progress;
        return callbackError === undefined ? outcome : { ...outcome, callbackError };
      })
      .finally(() => {
        this.inFlight = null;
        if (this.pushAgain) {
          this.pushAgain = false;
          this.schedulePush();
        }
      });
    void run.then(async (outcome) => {
      // First, before anything awaits: a `401` stops the loop before the round that ran this sends anything else.
      this.pushEnded(outcome, progress.sentOn);
      await this.refreshPending();
      this.notify(this.options.onPush, outcome);
      // The pull after a push brings its effect, and lets the `applied` entries leave the queue.
      if (sentSomething(outcome)) this.requestPull();
    });
    this.inFlight = run;
    return run;
  }

  /**
   * Brings the confirmed copy up to date under the sync lock (sync-protocol.md, What the client does with a pull):
   * purge, changes, the new cursor and held sets and the removal of covered `applied` entries in one local
   * transaction, then the store: the same writes in memory (or the whole copy again when another tab pulled since this
   * store was loaded), with the queue as stored now replayed on top. A `reset` deletes the confirmed copy at once,
   * keeps the queue, and pulls again with `cursor: null`. One pull at a time: a call while one runs returns it and
   * pulls once more after it. Never rejects.
   */
  pull(): Promise<PullOutcome> {
    if (this.pullInFlight) {
      this.pullAgain = true;
      return this.pullInFlight;
    }
    const sent: Sent = { sentOn: this.connectionEpoch };
    let startedAt = this.catchUpSeq;
    const run = this.withSyncLock(() => {
      // Taken when the lock is held: a push that ended after this point is not in the pull's answer.
      startedAt = this.catchUpSeq;
      return this.pullOnce(sent);
    })
      .catch((error: unknown): PullOutcome => {
        if (!(error instanceof CopyTakenError)) return { status: 'failed', error, resets: 0 };
        this.notify(this.options.onCopyTaken, undefined);
        return { status: 'closed' };
      })
      .finally(() => {
        this.pullInFlight = null;
        if (this.pullAgain) {
          this.pullAgain = false;
          // The tab may have been hidden meanwhile: no pull runs while it is (decision 33).
          if (!this.closed && !this.upgradeRequired && !this.stopped && this.environment.isVisible()) void this.pull();
        }
      });
    this.pullInFlight = run;
    void run.then(async (outcome) => {
      // First, before anything awaits: a `401` stops the loop before the round that ran this sends anything else.
      this.pullEnded(outcome, sent.sentOn, startedAt);
      await this.refreshPending();
      this.notify(this.options.onPull, outcome);
    });
    return run;
  }

  /**
   * Runs `run` holding this database's sync lock, shared by every tab: at most one push or pull is in flight (spec,
   * The local database). The pull loop of #167 sends its pulls through it.
   */
  withSyncLock<T>(run: () => Promise<T>): Promise<T> {
    return this.lock(this.lockName, run);
  }

  /** `close()` was called: nothing more is queued, and nothing is left to report about what was not. */
  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * Stops pushing and pulling: aborts a request in flight (its answer is not stored; the queue keeps the entries) and
   * stops the loop.
   */
  close(): void {
    this.closed = true;
    this.stopLoop();
    this.cancelScheduledPush();
    this.unwatchDrafts();
    this.abort.abort();
    this.stopWatchingConnection?.();
    this.stopWatchingConnection = null;
    this.status.update({ stopped: this.stopped ?? 'closed' });
  }

  private stopLoop(): void {
    this.stopWaking?.();
    this.stopWaking = null;
    this.stopWatchingServer?.();
    this.stopWatchingServer = null;
    if (this.pullTimer !== null) clearInterval(this.pullTimer);
    this.pullTimer = null;
    this.cancelRetry();
  }

  /** Sync stops for good (until the app reloads or the person signs in again); everything local stays. */
  private stop(reason: SyncStopReason): void {
    if (this.stopped) return;
    this.stopped = reason;
    this.stopLoop();
    this.cancelScheduledPush();
    this.status.update({ stopped: reason });
  }

  /** The queue's `pending` count, for the status. Read again after every push and pull: other tabs change it too. */
  private async refreshPending(): Promise<void> {
    try {
      const pending = await this.db.queue.filter((entry) => entry.state === 'pending').count();
      this.status.update({ pending });
      // What goes with a refused change, and what waits behind it, follow the queue too.
      if (this.refused) this.followRefused(refusedChangeOf(await readQueue(this.db)));
    } catch {
      // The database closed meanwhile: the status keeps its last count.
    }
  }

  private unwatchDrafts(): void {
    this.stopWatchingDrafts?.();
    this.stopWatchingDrafts = null;
  }

  /**
   * Discards the refused change and what depends on it, then syncs again. `told`: the `mutation_id`s the person was
   * told would go; if the queue says otherwise now, nothing is discarded (`changed`).
   */
  async discardRefused(mutationId: string, told: readonly string[]): Promise<DiscardOutcome['status']> {
    if (this.closed) return 'gone';
    const status = await this.withSyncLock(async (): Promise<DiscardOutcome['status']> => {
      if (this.closed || this.databaseDeleted) return 'gone';
      // What a closed tab left behind is queued first, so it is counted in what the person is told.
      await this.recoverLeftBehind();
      const outcome = await discardRefused(this.db, mutationId, told);
      const readAt = ++this.epoch;
      const queue = await readQueue(this.db);
      if (outcome.status === 'discarded') {
        forgetMutations(this.db.name, outcome.mutationIds);
        for (const id of outcome.mutationIds) {
          this.layerStates.delete(id);
          this.localLayers.delete(id);
          this.settle(id, { status: 'dropped' });
        }
        this.isolateThrough = null;
        const layers = this.layersOf(queue, readAt);
        this.store.batch((tx) => tx.replaceLayers(layers));
      }
      this.showRefused(refusedChangeOf(queue));
      return outcome.status;
    });
    if (status !== 'changed' && !this.refused) {
      await this.refreshPending();
      this.resume();
    }
    return status;
  }

  /** The change the server refuses, as the status has it. */
  private get refused(): RefusedChange | null {
    return this.status.inputsNow.refused ?? null;
  }

  /** Puts the refused change in the status: the same object while it and what goes with it stay the same. */
  private showRefused(next: RefusedChange | null): void {
    const key = (change: RefusedChange | null) =>
      change &&
      JSON.stringify([change.entry.mutation_id, change.dependents.map((entry) => entry.mutation_id), change.waiting]);
    if (key(next) !== key(this.refused)) this.status.update({ refused: next });
  }

  /**
   * The queue as it is now, which another tab may have changed: a change refused there stops this tab too, and one
   * discarded or taken after all there lets it go on.
   */
  private followRefused(next: RefusedChange | null): void {
    if (this.closed) return;
    const before = this.refused?.entry.mutation_id;
    this.showRefused(next);
    if (next && next.entry.mutation_id !== before) this.stop('refused');
    else if (!next && before) this.resume();
  }

  /** The refused change is gone: a sync that stopped for it starts again. */
  private resume(): void {
    if (this.closed || this.upgradeRequired) return;
    if (this.stopped !== 'refused') return;
    this.stopped = null;
    this.isolateThrough = null;
    this.pushFailing = false;
    this.pushFailures = 0;
    this.status.update({ stopped: null, failing: this.pullFailing, catchingUp: this.needCatchUp() });
    if (!this.startRequested) return;
    this.started = false;
    this.stopWatchingConnection?.();
    this.start();
  }

  /** How a push ended decides the status and whether to retry. */
  private pushEnded(outcome: PushOutcome, epoch: number): void {
    if (outcome.status === 'idle' || outcome.status === 'pushed') {
      // What the push sent shows in the copy only with the pull that follows: until it ends the copy is catching up, so
      // a row the push created (a new project) is not "missing" yet. `pullEnded` clears it.
      if (sentSomething(outcome)) this.status.update({ catchingUp: this.needCatchUp() });
      this.succeeded('push');
      return;
    }
    if (outcome.status === 'waiting') {
      // Nothing new failed: the status says what the failure said, and the timer waits for the retry time.
      if (this.closed || this.stopped || !this.environment.isOnline()) return;
      this.pushFailing = true;
      this.status.update({ failing: true });
      this.scheduleRetry('push', null);
      return;
    }
    if (outcome.status === 'refused') {
      // Discarded in another tab since: what is left goes now.
      if (this.refused) this.stop('refused');
      else this.schedulePush();
      return;
    }
    if (outcome.status === 'retry') {
      this.failed('push', null, epoch);
      return;
    }
    if (outcome.status === 'failed') this.failed('push', outcome.error, epoch);
  }

  /** The copy needs a pull from now on: a pull already in flight does not satisfy it. Returns `true` for `catchingUp`. */
  private needCatchUp(): true {
    this.catchUpSeq++;
    return true;
  }

  private pullEnded(outcome: PullOutcome, epoch: number, startedAt: number): void {
    if (outcome.status === 'pulled') {
      // Only a pull that started after the last reason to catch up clears it; the pull that follows will.
      this.status.update(startedAt === this.catchUpSeq ? { catchingUp: false, hasCopy: true } : { hasCopy: true });
      this.succeeded('pull');
      return;
    }
    if (outcome.status === 'failed') this.failed('pull', outcome.error, epoch);
  }

  /** A push that works says nothing about a failing pull, and the other way round: each keeps its own retry. */
  private succeeded(kind: 'push' | 'pull'): void {
    if (kind === 'push') {
      this.pushFailing = false;
      this.pushFailures = 0;
      this.cancelPushRetry();
    } else {
      this.pullFailing = false;
      this.pullFailures = 0;
      this.firstPullCut = false;
      this.status.update({ waiting: false });
      this.cancelPullRetry();
    }
    if (!this.pushFailing && !this.pullFailing) this.status.update({ failing: false });
  }

  /**
   * A failed push or pull: a `401` stops sync and hands over to sign-in; a `404` (removed from the workspace) stops it
   * and hands over to the caller, which deletes the copy; so does a push's `409`, after which the caller starts again;
   * a `400` stops it (a client bug); a pull the API is too busy for waits its `Retry-After` without counting as a
   * failure, and so does, once, a first sync that is cut off; anything else retries with backoff, unless the browser is offline (the `online`
   * wake-up runs the next round) or the connection changed while the request was out (the round after the change
   * decides).
   */
  private failed(kind: 'push' | 'pull', error: unknown, epoch: number): void {
    if (this.closed || this.upgradeRequired || this.stopped) return;
    if (error !== null && isUnauthorized(error)) {
      this.stop('unauthorized');
      this.notify(this.options.onUnauthorized, error);
      return;
    }
    if (error !== null && isRemoved(error)) {
      this.stop('removed');
      this.notify(this.options.onRemoved, error);
      return;
    }
    if (kind === 'push' && isConflict(error)) {
      this.stop('conflict');
      this.notify(this.options.onConflict, this.conflictedClientId);
      return;
    }
    if (error !== null && isClientError(error)) {
      safeReportError(error);
      this.stop('client_error');
      return;
    }
    if (!this.environment.isOnline() || epoch !== this.connectionEpoch) return;
    // On a new device the first answer that is cut off is asked for again without a word; a second one is a failure.
    const firstCut = kind === 'pull' && isCutOff(error) && !this.status.inputsNow.hasCopy && !this.firstPullCut;
    if (firstCut || (kind === 'pull' && isBusy(error))) {
      if (firstCut) this.firstPullCut = true;
      // The server answered, so what failed before is over and the backoff starts again. The status stays `syncing`:
      // on a new device the lists keep loading instead of saying they couldn't be loaded.
      this.pullFailing = false;
      this.pullFailures = 0;
      this.status.update({ failing: this.pushFailing, catchingUp: this.needCatchUp(), waiting: !firstCut });
      this.scheduleRetry(kind, error);
      return;
    }
    if (kind === 'push') this.pushFailing = true;
    else {
      this.pullFailing = true;
      this.status.update({ waiting: false });
    }
    this.status.update({ failing: true, catchingUp: this.needCatchUp() });
    this.scheduleRetry(kind, error);
  }

  /**
   * One retry of each kind at a time. A push's retry time is the database's when it has one; otherwise a failure while
   * a timer is waiting doesn't move it or count again.
   */
  private scheduleRetry(kind: 'push' | 'pull', error: unknown): void {
    if (!this.started) return;
    const until = kind === 'push' ? this.pushHeldUntil : null;
    if (until !== null) this.cancelPushRetry();
    else if ((kind === 'push' ? this.pushRetryTimer : this.pullRetryTimer) !== null) return;
    let delay: number;
    if (until !== null) delay = Math.max(0, until - this.now());
    else {
      const attempt = kind === 'push' ? ++this.pushFailures : ++this.pullFailures;
      delay = backoffDelay(attempt, this.options.random, retryAfterMs(error));
    }
    const timer = setTimeout(() => {
      if (kind === 'push') this.pushRetryTimer = null;
      else this.pullRetryTimer = null;
      // Paused while offline or hidden: the `online` or `visibilitychange` wake-up runs the round instead.
      if (this.closed || this.stopped || this.upgradeRequired) return;
      if (!this.environment.isOnline() || !this.environment.isVisible()) return;
      void this.round();
    }, delay);
    if (kind === 'push') this.pushRetryTimer = timer;
    else this.pullRetryTimer = timer;
  }

  private cancelRetry(): void {
    this.cancelPushRetry();
    this.cancelPullRetry();
  }

  private cancelPushRetry(): void {
    if (this.pushRetryTimer === null) return;
    clearTimeout(this.pushRetryTimer);
    this.pushRetryTimer = null;
  }

  private cancelPullRetry(): void {
    if (this.pullRetryTimer === null) return;
    clearTimeout(this.pullRetryTimer);
    this.pullRetryTimer = null;
  }

  /** When the next push may be sent; `null`: now. */
  private heldUntil(hold: PushHold | undefined): number | null {
    const now = this.now();
    if (!hold || now < hold.at) return null;
    const until = hold.at < this.backoffEndedAt ? hold.firm_until : hold.until;
    return now < until ? until : null;
  }

  /**
   * After a push that failed: nothing is pushed again before the backoff ends, or the server's `Retry-After`
   * (sync-protocol.md, Retries).
   */
  private holdPush(retryAfter: number): Promise<void> {
    return this.writeHold((failures, at) => ({
      failures: failures + 1,
      until: at + backoffDelay(failures + 1, this.options.random, retryAfter),
      firm: retryAfter > 0 ? at + retryAfter : 0,
    }));
  }

  /**
   * After an `error` result. The server answered, so the connection coming back says nothing new and the whole wait
   * stays. The attempt is at least the entry's `errors`, which every tab and a reload share: the waits before it is
   * dropped are never cut short. `progressed`: the server settled something first, so the count starts again.
   */
  private holdErrored(errors: number, progressed: boolean): Promise<void> {
    return this.writeHold((failures, at) => {
      const next = Math.max(progressed ? 1 : failures + 1, errors);
      const until = at + backoffDelay(next, this.options.random);
      return { failures: next, until, firm: until };
    });
  }

  /** The server told a pull to wait: the queue waits too. No push failed, so the backoff does not grow. */
  private holdPushFor(retryAfter: number): Promise<void> {
    return this.writeHold((failures, at, until) => ({
      failures,
      until: Math.max(until, at + retryAfter),
      firm: at + retryAfter,
    }));
  }

  private async writeHold(
    make: (failures: number, at: number, until: number) => { failures: number; until: number; firm: number },
  ): Promise<void> {
    try {
      const previous = (await readSyncMeta(this.db)).push_hold;
      // A count from before the backoff was ended is over.
      const counts = previous && previous.at >= this.backoffEndedAt ? previous : undefined;
      const at = this.now();
      const { failures, until, firm } = make(counts?.failures ?? 0, at, this.heldUntil(previous) ?? at);
      // The longest wait still running stays: a shorter `Retry-After` never replaces a longer one.
      const firm_until = Math.max(firm, previous && previous.at <= at ? previous.firm_until : 0);
      const hold = { at, until: Math.max(until, firm_until), failures, firm_until };
      this.pushHeldUntil = hold.until;
      await writePushHold(this.db, hold);
    } catch (error) {
      // The database closed or is full: the retry timer of this tab still waits.
      safeReportError(error);
    }
  }

  /** Calls one of the outcome callbacks; what it throws goes to the global handler, not into the loop. */
  private notify<T>(callback: ((value: T) => void) | undefined, value: T): void {
    try {
      callback?.(value);
    } catch (error) {
      safeReportError(error);
    }
  }

  /** `upgrade_required`, from a push or a pull: stop syncing and tell the app, once. */
  private requireUpgrade(minProtocolVersion: number): void {
    if (this.upgradeRequired) return;
    this.upgradeRequired = true;
    this.stopLoop();
    this.cancelScheduledPush();
    this.status.update({ stopped: 'upgrade_required' });
    this.notify(this.options.onUpgradeRequired, minProtocolVersion);
  }

  private async pullOnce(sent: Sent): Promise<PullOutcome> {
    for (let resets = 0; ; ) {
      if (this.closed || this.upgradeRequired || this.stopped) return { status: 'closed' };
      // Read under the lock, just before sending: what another tab applied meanwhile is in it.
      const state = await getSyncState(this.db);
      const resultMark = await getResultMark(this.db);
      if (this.closed || this.upgradeRequired || this.stopped) return { status: 'closed' };
      const request: PullRequest = {
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: this.options.workspaceId,
        cursor: state.cursor,
        held: state.cursor === null ? { teams: [], projects: [] } : state.held,
      };
      let response: ReturnType<typeof parsePullResponse>;
      sent.sentOn = this.connectionEpoch;
      try {
        const body = await this.options.sendPull(request, this.abort.signal, () =>
          this.status.update({ waiting: false }),
        );
        response = body instanceof ParsedPull ? body.response : parsePullResponse(body);
        // Initiative and document notifications (#810) are kept with the others.
        if (response.type === 'changes') response = { ...response, changes: asNotificationChanges(response.changes) };
      } catch (error) {
        if (this.closed) return { status: 'closed' };
        // "Wait" from the server is for the queue too.
        if (retryAfterMs(error) > 0) await this.holdPushFor(retryAfterMs(error));
        return { status: 'failed', error, resets };
      }
      if (this.closed) return { status: 'closed' };

      if (response.type === 'upgrade_required') {
        this.requireUpgrade(response.min_protocol_version);
        return { status: 'upgrade_required' };
      }
      if (response.type === 'reset') {
        // Delete first: even if the follow-up pull fails, the device holds nothing the person may not see.
        await this.resetLocalCopy();
        resets++;
        if (resets >= MAX_RESETS) {
          return { status: 'failed', error: new Error(`The pull was reset ${resets} times in a row`), resets };
        }
        continue;
      }
      // The web went live before the API: what the old API left out never comes by itself. Once, so that no answer can
      // make this tab download the workspace over and over.
      if (request.cursor !== null && !this.downloadedAgain && (await copyIsFromBeforeStatuses(this.db, response))) {
        this.downloadedAgain = true;
        await this.resetLocalCopy();
        continue;
      }
      return this.applyPull(response, request, resultMark, resets);
    }
  }

  /** `reset`: the confirmed copy, cursor and held sets go, on disk and in the store; the queue stays and replays. */
  private async resetLocalCopy(): Promise<void> {
    await resetConfirmedCopy(this.db);
    this.options.pulls?.announceReset();
    this.storeState = stateKey({ cursor: null, held: { teams: [], projects: [] } });
    this.store.batch((tx) => tx.replaceConfirmed({}));
    this.status.update({ hasCopy: false });
  }

  private async applyPull(
    response: PullChanges,
    sent: PullRequest,
    resultMarkAtSend: number,
    resets: number,
  ): Promise<PullOutcome> {
    const sentState = stateKey(sent);
    // Another tab applied pulls since this store was filled: their changes go in first. Not all of them here: the
    // whole copy is read again.
    const missed = this.pullsUpTo(sentState);
    // A draft another tab's push made is here before the text that refused it shows. No push runs meanwhile.
    try {
      this.draftStore.merge(await readDrafts(this.db));
    } catch (error) {
      safeReportError(error);
    }
    // A download of the whole copy into an empty store shows at once: writing a large workspace to the database takes
    // several times as long as reading its answer (#610). The queue is replayed on top, as after the write.
    const shownFirst = sent.cursor === null && this.storeState === sentState;
    if (shownFirst) this.store.batch((tx) => tx.applyPull(response));
    const readAt = ++this.epoch;
    let applied: Awaited<ReturnType<typeof applyPullChanges<Committed>>>;
    try {
      applied = await applyPullChanges(this.db, response, {
        resultMarkAtSend,
        sentWith: sent,
        inTransaction: async (db) => {
          // Step 4: entries whose rows the purge or the changes took away leave the queue in the same transaction.
          const dangling = await this.dropDangling(db);
          return {
            dangling,
            queue: await readQueue(db),
            state: await getSyncState(db),
            rows: missed === null ? await readConfirmedRows(db) : null,
          };
        },
      });
    } catch (error) {
      if (sent.cursor === null) {
        // The database holds no copy, so this download is the newest there is to show: what the store has from before
        // may hold rows deleted or revoked since.
        if (!shownFirst && !this.closed && !this.databaseDeleted) {
          this.store.batch((tx) => tx.replaceConfirmed(snapshotRows(response)));
        }
        // The store has rows the database does not: the next pull that commits reads the copy, whatever it holds.
        this.storeState = null;
      }
      throw error;
    }
    if (applied.stale || !applied.result) {
      if (shownFirst) this.storeState = null;
      return { status: 'stale' };
    }
    const { dangling, queue, state, rows } = applied.result;
    // Named as the person saw them, before the store loses the rows.
    const rollbacks = dangling.map(({ entry, reason }) => this.rollbackOf(entry, reason));
    for (const { entry } of dangling) this.settle(entry.mutation_id, { status: 'dropped' });
    // Rebase: the queue as stored now, so entries other tabs added or removed are replayed too.
    const layers = this.layersOf(queue, readAt);
    this.store.batch((tx) => {
      if (rows) tx.replaceConfirmed(rows);
      else if (!shownFirst) {
        for (const other of missed ?? []) tx.applyPull(other);
        tx.applyPull(response);
      }
      tx.replaceLayers(layers);
    });
    this.storeState = stateKey(state);
    // Nothing to hand over when the pull changed nothing: the state is the same then.
    if (this.storeState !== sentState) {
      this.options.pulls?.announce({ from: sentState, to: this.storeState, response });
    }
    if (rollbacks.length > 0) this.notify(this.options.onRollback, rollbacks);
    await this.pruneDraftsOfLostIssues();
    return { status: 'pulled', cursor: response.cursor, resets, removedMutationIds: applied.removedMutationIds };
  }

  /** What other tabs' pulls changed between the store's state and `state`; `null`: the copy has to be read. */
  private pullsUpTo(state: string): PullChanges[] | null {
    if (this.storeState === state) return [];
    if (this.storeState === null) return null;
    return this.options.pulls?.path(this.storeState, state) ?? null;
  }

  /** A purge took an issue away: its draft goes too, nothing of it stays on this device (ADR 0002, Access loss). */
  private async pruneDraftsOfLostIssues(): Promise<void> {
    try {
      const gone = await pruneDrafts(this.db);
      for (const issueId of gone) forgetDraft(this.db.name, issueId);
      this.draftStore.remove(gone);
    } catch (error) {
      safeReportError(error);
    }
  }

  /**
   * The dangling rule (sync-protocol.md, Dangling mutations) over the stored queue: removes `pending` entries whose
   * anchor is neither in the confirmed copy nor created by an entry kept before them. Run it inside a transaction
   * over the queue, the sync state and the entity tables. Not without a confirmed copy (before the first pull, after a
   * `reset` or a schema change): every anchor would look missing. The rejection itself still removes its entry, the
   * server answers for the rest, and the next pull runs the rule.
   */
  private async dropDangling(db: LocalDatabase): Promise<Dropped[]> {
    if ((await readSyncMeta(db)).cursor === null) return [];
    const queue = await readQueue(db);
    // Every anchor looked up first, with Dexie calls awaited directly: no other promise inside the transaction.
    const wanted = new Map<SyncEntity, Set<string>>();
    for (const entry of queue) {
      for (const anchor of anchorsOf(entry)) {
        const ids = wanted.get(anchor.entity) ?? new Set<string>();
        ids.add(anchor.id);
        wanted.set(anchor.entity, ids);
      }
    }
    const present = new Set<string>();
    for (const [entity, ids] of wanted) {
      const keys = [...ids];
      const found = await db[entity].bulkGet(keys);
      found.forEach((row, index) => {
        if (row !== undefined) present.add(`${entity}:${keys[index]}`);
      });
    }
    const missing = new Map<string, Dropped['reason']>();
    const dangling = findDangling(
      queue,
      (anchor) => present.has(`${anchor.entity}:${anchor.id}`),
      (entry) => entry.state === 'applied',
      (entry, anchor) => missing.set(entry.mutation_id, { kind: 'dangling', anchor }),
    );
    if (dangling.length === 0) return [];
    await this.markPurgedComments(db, missing);
    await removeMutations(
      db,
      dangling.map((entry) => entry.mutation_id),
    );
    return dangling.map((entry) => ({ entry, reason: missing.get(entry.mutation_id) as Dropped['reason'] }));
  }

  /**
   * A comment anchor is gone either because the comment was deleted or because the purge took its whole issue along
   * (the person lost access). The comment's issue, as the store still has it, tells them apart: when that issue is
   * gone from the confirmed copy too, the notice says access was lost. A comment the store never held stays
   * "deleted".
   */
  private async markPurgedComments(db: LocalDatabase, missing: Map<string, Dropped['reason']>): Promise<void> {
    const issueOf = new Map<string, string>();
    for (const reason of missing.values()) {
      if (reason.anchor.entity !== 'comment') continue;
      const issueId = this.store.row('comment', reason.anchor.id)?.issue_id;
      if (issueId) issueOf.set(reason.anchor.id, issueId);
    }
    if (issueOf.size === 0) return;
    const issueIds = [...new Set(issueOf.values())];
    const found = await db.issue.bulkGet(issueIds);
    const gone = new Set(issueIds.filter((_, index) => found[index] === undefined));
    for (const reason of missing.values()) {
      const issueId = reason.anchor.entity === 'comment' ? issueOf.get(reason.anchor.id) : undefined;
      if (issueId && gone.has(issueId)) reason.purged = true;
    }
  }

  /** `dropDangling` in a transaction of its own: after a push answer rolled something back. */
  private dropDanglingNow(): Promise<Dropped[]> {
    const { db } = this;
    const tables = [db.queue, db.meta, ...ENTITY_TABLES.map((entity) => db[entity])];
    return db.transaction('rw', tables, () => this.dropDangling(db));
  }

  /** A rollback as the person saw it: the issue it was about, named from the store before the rollback. */
  private rollbackOf(entry: Pick<QueueEntry, 'mutation_id' | 'name' | 'args'>, reason: RollbackReason): Rollback {
    return { mutationId: entry.mutation_id, name: entry.name, args: entry.args, reason, issue: this.issueOf(entry) };
  }

  private issueOf(entry: Pick<QueueEntry, 'name' | 'args'>): Rollback['issue'] {
    const { args } = entry;
    let issueId: string | null = null;
    if (typeof args.issue_id === 'string') issueId = args.issue_id;
    else if (entry.name === 'issue.create' && typeof args.id === 'string') issueId = args.id;
    else if (typeof args.comment_id === 'string')
      issueId = this.store.row('comment', args.comment_id)?.issue_id ?? null;
    if (issueId === null) return null;
    const issue = this.store.row('issue', issueId);
    const project = issue && this.store.row('project', issue.project_id);
    if (!issue || !project) return { id: issueId, key: null };
    return { id: issueId, key: issueKey(project.prefix, issue) };
  }

  /**
   * Layers for queue entries, in queue order, read at `readAt`. Online mutations have none. Mutations of this tab
   * whose queue write the read may have missed are kept at the end, in the order they were made.
   */
  private layersOf(queue: readonly QueueEntry[], readAt: number): OptimisticLayer[] {
    this.layerStates.clear();
    const layers = queue.flatMap((entry) => this.layerOf(entry) ?? []);
    const queued = new Set(queue.map((entry) => entry.mutation_id));
    this.settleSeenElsewhere(queue, queued, readAt);
    for (const [mutationId, local] of this.localLayers) {
      // In the queue, or written before the read and gone since (pushed and pulled by another tab): stored truth wins.
      if (queued.has(mutationId) || (local.enqueuedAt !== null && local.enqueuedAt < readAt)) {
        this.localLayers.delete(mutationId);
        continue;
      }
      this.layerStates.set(mutationId, local.state);
      layers.push(local.layer);
    }
    return layers;
  }

  /** The store layer of a queue entry: its mutator with its arguments, re-checked, and its result once known. */
  private layerOf(entry: Pick<QueueEntry, 'mutation_id' | 'name' | 'args' | 'result'>): OptimisticLayer | null {
    const definition: MutationDefinition | undefined = mutationRegistry.get(entry.name);
    if (!isOffline(definition)) return null;
    // An entry from an older version may not match today's schema: the server will reject it, show nothing.
    const parsed = definition.args.safeParse(entry.args);
    if (!parsed.success) return null;
    const name = definition.name as OfflineMutationName;
    const mutator = optimisticMutators[name] as (view: SyncView, args: unknown, context: MutatorContext) => void;
    const state: LayerState = { result: entry.result };
    this.layerStates.set(entry.mutation_id, state);
    const base = {
      userId: this.options.userId,
      workspaceId: this.options.workspaceId,
      mutationId: entry.mutation_id,
      at: uuid7Timestamp(entry.mutation_id),
    };
    return {
      id: entry.mutation_id,
      apply: (view) => mutator(view, parsed.data, { ...base, result: state.result as MutatorContext['result'] }),
    };
  }

  /**
   * Waiters whose mutation another tab pushed: `applied` in the stored queue with its result, or gone from a queue
   * read after it was written (that tab stored the result and a pull removed it, or it was refused there).
   */
  private settleSeenElsewhere(queue: readonly QueueEntry[], queued: ReadonlySet<string>, readAt: number): void {
    if (this.waiters.size === 0) return;
    for (const entry of queue) {
      if (entry.state === 'applied') this.settle(entry.mutation_id, { status: 'applied', result: entry.result ?? {} });
    }
    for (const [mutationId, waiter] of [...this.waiters]) {
      if (queued.has(mutationId) || waiter.enqueuedAt === null || waiter.enqueuedAt >= readAt) continue;
      this.settle(mutationId, { status: 'elsewhere' });
    }
  }

  private schedulePush(): void {
    const delay = this.options.pushDelay === undefined ? DEFAULT_PUSH_DELAY : this.options.pushDelay;
    if (this.closed || this.upgradeRequired || this.stopped || delay === null || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.push();
    }, delay);
  }

  private cancelScheduledPush(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private async pushPending(progress: PushProgress): Promise<PushOutcome> {
    // A tab closed while this one stayed open may have left a change behind: it goes out with this push.
    if (!this.closed && !this.stopped && !this.upgradeRequired) await this.recoverLeftBehind();
    for (;;) {
      const { batches } = progress;
      if (this.closed || this.stopped) return { status: 'closed', batches };
      if (this.upgradeRequired) return { status: 'upgrade_required', batches };
      // Read under the lock: entries another tab pushed meanwhile are `applied` by now and not sent again.
      const pending = await pendingMutations(this.db);
      let entries = takeBatch(await this.foldIntoDrafts(pending));
      const [head] = entries;
      // A change refused before, and each one of a push the server refused, goes alone (#678).
      if (head && (head.refused || this.isolated(head))) entries = [head];
      // A whole batch folded into a draft: what is queued behind it goes next.
      if (entries.length === 0 && pending.length > 0) continue;
      if (entries.length === 0) return batches === 0 ? { status: 'idle' } : { status: 'pushed', batches };

      const { client_id: clientId, push_hold: hold } = await readSyncMeta(this.db);
      // Closed or stopped while reading: send nothing more (a `401`, sign-out, the provider gone).
      if (this.closed || this.stopped) return { status: 'closed', batches };
      const retryAt = this.heldUntil(hold);
      if (retryAt !== null) {
        this.pushHeldUntil = retryAt;
        return { status: 'waiting', batches, retryAt };
      }
      const request: PushRequest = {
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: this.options.workspaceId,
        client_id: clientId,
        mutations: entries.map(({ mutation_id, name, args }) => ({ mutation_id, name, args })),
      };
      let results: MutationResultEntry[];
      progress.sentOn = this.connectionEpoch;
      try {
        const response = pushResponseSchema.parse(await this.options.send(request, this.abort.signal));
        if (this.closed) return { status: 'closed', batches };
        if (response.type === 'upgrade_required') {
          this.requireUpgrade(response.min_protocol_version);
          return { status: 'upgrade_required', batches };
        }
        results = response.results;
        // `results[i]` belongs to `mutations[i]` (spec, Batch semantics). Anything else is not this request's answer.
        // No result at all records nothing: the loop would send the same batch again at once, without end.
        if (results.length === 0) throw new Error('The push answered no results');
        if (results.length > entries.length || results.some((r, i) => r.mutation_id !== entries[i]?.mutation_id)) {
          throw new Error('The push results do not match the mutations sent');
        }
      } catch (error) {
        if (this.closed) return { status: 'closed', batches };
        if (refusesChange(error)) {
          const first = entries[0] as QueueEntry;
          // Refused alone, after the push that held it was: it is the one.
          if (entries.length === 1 && (first.refused || this.isolated(first))) {
            if (!first.refused) safeReportError(error);
            await markMutationRefused(this.db, first.mutation_id);
            this.showRefused(refusedChangeOf(await readQueue(this.db)));
            return { status: 'refused', batches };
          }
          this.isolateThrough = (entries.at(-1) as QueueEntry).seq;
          continue;
        }
        if (isConflict(error)) this.conflictedClientId = clientId;
        // Held before the lock is let go, so no other tab sends meanwhile. Not for an answer that stops sync, nor for a
        // request lost with the connection: coming back online runs the next one.
        const stops = isUnauthorized(error) || isRemoved(error) || isClientError(error) || isConflict(error);
        if (!stops && this.environment.isOnline() && progress.sentOn === this.connectionEpoch) {
          await this.holdPush(retryAfterMs(error));
        }
        return { status: 'failed', batches, error };
      }

      const recorded = await recordPushResults(this.db, results);
      progress.batches++;
      // A refused description save left its text as a draft in the same transaction that removed it from the queue;
      // the page gets it before the rollback shows the other text.
      for (const draft of recorded.drafts) this.draftStore.set(draft);
      // A rollback can strand entries that needed what it created: the dangling rule runs after every one.
      const dangling = recorded.rejected.length > 0 || recorded.dropped.length > 0 ? await this.dropDanglingNow() : [];
      const rollbacks = [
        ...recorded.rejected.map(({ entry, result }) => {
          const { code, details } = result;
          return this.rollbackOf(
            entry,
            details === undefined ? { kind: 'rejected', code } : { kind: 'rejected', code, details },
          );
        }),
        ...recorded.dropped.map((entry) => this.rollbackOf(entry, { kind: 'failed' })),
        ...dangling.map(({ entry, reason }) => this.rollbackOf(entry, reason)),
      ];
      this.applyRecorded(recorded, dangling);
      // After the results are in the store, so the notice names the issue by its number. Last, so a refusal of the
      // same issue is what its one notice tells.
      for (const entry of recorded.applied) {
        if (entry.result?.estimate_dropped === true)
          rollbacks.push(this.rollbackOf(entry, { kind: 'estimate_dropped' }));
        if (entry.result?.milestone_dropped === true)
          rollbacks.push(this.rollbackOf(entry, { kind: 'milestone_dropped' }));
      }
      if (rollbacks.length > 0) this.notify(this.options.onRollback, rollbacks);
      try {
        this.options.onResults?.(recorded);
      } catch (error) {
        progress.callbackError ??= error;
        // Also to the global handler: nobody reads the outcome of a scheduled push.
        safeReportError(error);
      }
      if (recorded.errored.length > 0) {
        const settled = recorded.applied.length + recorded.rejected.length + recorded.dropped.length;
        await this.holdErrored(Math.max(...recorded.errored.map(({ count }) => count)), settled > 0);
        return { status: 'retry', batches: progress.batches };
      }
      if (hold) await writePushHold(this.db, undefined);
    }
  }

  private isolated(entry: QueueEntry): boolean {
    return this.isolateThrough !== null && entry.seq <= this.isolateThrough;
  }

  /**
   * Description saves queued behind a refused one (the person kept typing): each is written against the version the
   * refused one would have made, so none may be sent while the issue has a draft. They fold into the draft instead
   * (`foldSave`: a save typed on the draft's text replaces it, one that never saw it is added beside it), leave the
   * queue and roll back without a notice of their own: the refusal already told the person. Returns the entries that
   * stay.
   */
  private async foldIntoDrafts(pending: QueueEntry[]): Promise<QueueEntry[]> {
    const saves = pending.flatMap((entry) => {
      const save = descriptionSaveOf(entry);
      return save ? [{ entry, ...save }] : [];
    });
    if (saves.length === 0) return pending;
    const issueIds = [...new Set(saves.map((save) => save.issueId))];
    const folded = new Set<string>();
    const changed = new Map<string, DescriptionDraft>();
    const { db } = this;
    // The drafts are read in the transaction that writes them: what is typed into one meanwhile is not written over.
    await db.transaction('rw', db.queue, db.drafts, async () => {
      const found = await db.drafts.bulkGet(issueIds);
      const drafts = new Map<string, DescriptionDraft>();
      found.forEach((draft, index) => {
        if (draft) drafts.set(issueIds[index] as string, draft);
      });
      for (const save of saves) {
        const draft = drafts.get(save.issueId);
        if (!draft) continue;
        folded.add(save.entry.mutation_id);
        const next = foldSave(draft, save);
        if (next === draft) continue;
        drafts.set(save.issueId, next);
        changed.set(save.issueId, next);
      }
      if (folded.size === 0) return;
      await removeMutations(db, [...folded]);
      await db.drafts.bulkPut([...changed.values()]);
    });
    if (folded.size === 0) return pending;
    for (const draft of changed.values()) this.draftStore.set(draft);
    for (const mutationId of folded) {
      this.layerStates.delete(mutationId);
      this.localLayers.delete(mutationId);
      this.settle(mutationId, { status: 'dropped' });
    }
    this.store.batch((tx) => tx.removeLayers([...folded]));
    return pending.filter((entry) => !folded.has(entry.mutation_id));
  }

  /** Brings the store in line with stored results: applied results replayed, rejected and dropped entries removed. */
  private applyRecorded(recorded: RecordedPushResults, dangling: readonly Dropped[]): void {
    let rebase = false;
    for (const entry of recorded.applied) {
      const state = this.layerStates.get(entry.mutation_id);
      if (state && entry.result && Object.keys(entry.result).length > 0) {
        state.result = entry.result;
        rebase = true;
      }
      this.settle(entry.mutation_id, { status: 'applied', result: entry.result ?? {} });
    }
    const removed: string[] = [];
    for (const { entry, result } of recorded.rejected) {
      removed.push(entry.mutation_id);
      const { mutation_id: _, ...outcome } = result;
      this.settle(entry.mutation_id, outcome);
    }
    for (const entry of [...recorded.dropped, ...dangling.map((dropped) => dropped.entry)]) {
      removed.push(entry.mutation_id);
      this.settle(entry.mutation_id, { status: 'dropped' });
    }
    for (const id of removed) {
      this.layerStates.delete(id);
      this.localLayers.delete(id);
    }
    if (!rebase && removed.length === 0) return;
    this.store.batch((tx) => {
      if (removed.length > 0) tx.removeLayers(removed);
      if (rebase) tx.rebase();
    });
  }

  private settle(mutationId: string, outcome: MutationOutcome): void {
    const waiter = this.waiters.get(mutationId);
    if (!waiter) return;
    this.waiters.delete(mutationId);
    waiter.resolve(outcome);
  }

  /**
   * Another tab queued a change (#580), or marked, discarded or sent a refused one (#678): shows the queue as stored
   * now, without a request. Reads the confirmed copy
   * again too when another tab pulled since, or what that pull covered would flicker back. Waits for the sync lock, so
   * no push or pull of this tab is between storing its results and showing them.
   */
  refreshQueue(): Promise<void> {
    this.queueRefresh ??= this.withSyncLock(async () => {
      // What is queued from here on needs another read.
      this.queueRefresh = null;
      if (this.closed) return;
      const { db } = this;
      const readAt = ++this.epoch;
      const tables = [...ENTITY_TABLES.map((entity) => db[entity]), db.queue, db.meta, db.drafts];
      const { state, unstored, queue, missed, rows, drafts } = await db.transaction('r', tables, async () => {
        const state = await getSyncState(db);
        // A download that could not be stored stays on screen while the database still holds no copy.
        const unstored = this.storeState === null && state.cursor === null;
        const missed = unstored ? [] : this.pullsUpTo(stateKey(state));
        return {
          state,
          unstored,
          queue: await readQueue(db),
          missed,
          rows: missed === null ? await readConfirmedRows(db) : null,
          drafts: await readDrafts(db),
        };
      });
      if (this.closed) return;
      const layers = this.layersOf(queue, readAt);
      // Before the rows, as in a pull: the text that refused a draft is not shown ahead of the draft.
      this.draftStore.merge(drafts);
      this.store.batch((tx) => {
        if (rows) tx.replaceConfirmed(rows);
        for (const other of missed ?? []) tx.applyPull(other);
        tx.replaceLayers(layers);
      });
      if (!unstored) this.storeState = stateKey(state);
      this.followRefused(refusedChangeOf(queue));
      await this.refreshPending();
    }).catch((error: unknown) => {
      if (!this.closed) safeReportError(error);
    });
    return this.queueRefresh;
  }
}
