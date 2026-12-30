'use client';

import type { UserSession } from '@thrustq/shared';
import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { dateText, lastUsedText } from '../lib/api-token/tokens';
import { holdSignInRedirect, redirectToSignIn } from '../lib/auth/redirect';
import { prepareSignOut, signOut } from '../lib/auth/sign-out';
import { unsentElsewhere, unsentElsewhereText } from '../lib/auth/unsent-elsewhere';
import { cx } from '../lib/cx';
import { useListMotion } from '../lib/list/use-list-motion';
import { countUnsentDrafts } from '../lib/local-db';
import { safeReportError } from '../lib/report-error';
import { deviceName, endAllSessions, endSessionById, listSessions, sessionTroubleText } from '../lib/session/sessions';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { SettingsColumns, SettingsPageColumn } from './settings-page';
import { arrival, SettingsMessage, SettingsSection, settingsRow } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

const TITLE = 'Sessions';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; sessions: UserSession[] };

type Props = {
  /** For tests: the steps of signing out that touch the local copy. */
  prepare?: typeof prepareSignOut;
  countDrafts?: typeof countUnsentDrafts;
  perform?: typeof signOut;
};

/**
 * The "Sessions" page (#700, no Figma frame: built from `docs/design` with the parts of the API tokens page): where the
 * person is signed in, ending one of the others, and "Sign out everywhere". Every member has it. All of it needs a
 * connection. A session ended here stops working with its next request, which sends that browser to sign-in.
 */
export function SessionsPage({
  prepare = prepareSignOut,
  countDrafts = countUnsentDrafts,
  perform = signOut,
}: Props = {}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { unavailable } = useConnectionGuard();

  useEffect(() => {
    const controller = new AbortController();
    // `attempt` re-runs it after "Try again".
    void attempt;
    listSessions(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setState(answer.ok ? { status: 'ready', sessions: answer.value } : { status: 'failed' });
    });
    return () => controller.abort();
  }, [attempt]);

  const removed = (id: string) =>
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', sessions: current.sessions.filter((session) => session.id !== id) }
        : current,
    );

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsColumns
            side={
              <SignOutEverywhere
                unavailable={unavailable}
                prepare={prepare}
                countDrafts={countDrafts}
                perform={perform}
              />
            }
          >
            <SettingsSection
              title="Where you’re signed in"
              headingId="sessions-heading"
              description="A session you end stops working at once. API tokens are separate and keep working."
            >
              <SessionList
                state={state}
                unavailable={unavailable}
                onRetry={() => {
                  setState({ status: 'loading' });
                  setAttempt((count) => count + 1);
                }}
                onEnded={removed}
              />
            </SettingsSection>
          </SettingsColumns>
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

/** The session whose sign-out is being confirmed. */
type Ending = { id: string; name: string; returnFocus: RefObject<HTMLElement | null> };

function SessionList({
  state,
  unavailable,
  onRetry,
  onEnded,
}: {
  state: State;
  unavailable: string | undefined;
  onRetry: () => void;
  onEnded: (id: string) => void;
}) {
  const ids = state.status === 'ready' ? state.sessions.map((session) => session.id) : null;
  const rows = useFocusAfterRemoval(ids);
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, ids);
  const [ending, setEnding] = useState<Ending | null>(null);
  const dialog = useKeptDialog(ending);

  const end = async ({ id, name }: Ending) => {
    const answer = await endSessionById(id);
    if (!answer.ok) {
      toast(sessionTroubleText(answer.trouble, `sign out ${name}`));
      throw new Error('revoke failed');
    }
    toast(`Signed out ${name}`);
    onEnded(id);
  };

  if (state.status === 'loading') return <p className="m-0 text-small text-text-tertiary">Loading…</p>;
  if (state.status === 'failed') {
    return (
      <p className={cx(arrival, 'm-0 text-small text-text-secondary')}>
        {unavailable ?? 'Couldn’t load your sessions.'}{' '}
        <Button variant="text" size="small" onClick={onRetry}>
          Try again
        </Button>
      </p>
    );
  }
  const target = dialog.target;
  return (
    <>
      <ul
        ref={list}
        aria-label="Your sessions"
        onFocus={rows.onFocus}
        onBlur={rows.onBlur}
        className={cx(arrival, 'relative -mx-2 my-0 flex list-none flex-col p-0')}
      >
        {state.sessions.map((session) => (
          <SessionRow key={session.id} session={session} onEnd={setEnding} />
        ))}
      </ul>
      {target && (
        <ConfirmDialog
          key={dialog.opening}
          open={dialog.open}
          onOpenChange={(open) => {
            if (!open) setEnding(null);
          }}
          tone="danger"
          title={`Sign out ${target.name}?`}
          confirmLabel="Sign out session"
          unavailable={unavailable}
          returnFocus={target.returnFocus}
          onConfirm={() => end(target)}
        >
          That browser goes to sign-in with its next request. Changes it has not sent yet are sent after signing in
          again.
        </ConfirmDialog>
      )}
    </>
  );
}

function SessionRow({ session, onEnd }: { session: UserSession; onEnd: (ending: Ending) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const name = deviceName(session.userAgent);
  const started = dateText(session.createdAt);

  return (
    <li data-row={session.id} data-motion-key={session.id} className={cx(settingsRow, 'py-1')}>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body text-text-primary" title={session.userAgent ?? undefined}>
          {name}
        </span>
        <span className="text-small text-text-tertiary">
          Signed in {started}
          {session.current ? '' : ` · Last active ${lastUsedText(session.lastUsedAt)}`}
        </span>
      </div>
      {session.current ? (
        <span className="shrink-0 pr-2 text-small text-text-secondary">This device</span>
      ) : (
        <Button
          ref={button}
          variant="danger-text"
          size="small"
          aria-haspopup="dialog"
          aria-label={`Sign out ${name}, signed in ${started}`}
          onClick={() => onEnd({ id: session.id, name, returnFocus: button })}
        >
          Sign out
        </Button>
      )}
    </li>
  );
}

/** `total` changes would be lost, `drafts` of them description drafts. */
type Unsent = { total: number; drafts: number; elsewhere: readonly string[] };

/**
 * "Sign out everywhere". Like signing out here (F21), the queue is sent first and unsent changes are named before
 * anything is lost. Then the server ends every session, and only when it has, this browser's local copy goes.
 */
function SignOutEverywhere({
  unavailable,
  prepare,
  countDrafts,
  perform,
}: {
  unavailable: string | undefined;
  prepare: typeof prepareSignOut;
  countDrafts: typeof countUnsentDrafts;
  perform: typeof signOut;
}) {
  const engine = useSyncEngine();
  const open = useSyncIdentity()?.workspaceId ?? null;
  const [ask, setAsk] = useState<Unsent | null>(null);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  const start = async () => {
    if (busy || unavailable) return;
    setBusy(true);
    try {
      const total = await prepare(engine);
      const drafts = total > 0 ? await countDrafts().catch(() => 0) : 0;
      setAsk({ total, drafts, elsewhere: total > 0 ? await unsentElsewhere(open).catch(() => []) : [] });
    } catch (error) {
      safeReportError(error);
      toast('Couldn’t sign out. Reload the page and try again.');
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    // From here a 401 of another request is this sign-out's own, and must not leave the page before the copy is gone.
    const release = holdSignInRedirect();
    const answer = await endAllSessions();
    if (!answer.ok) {
      release();
      // This session is over already, so nothing more can be ended from here. The hold kept the redirect back: go now.
      if (answer.trouble === 'signed-out') {
        redirectToSignIn();
        return;
      }
      toast(sessionTroubleText(answer.trouble, 'sign out everywhere'));
      throw new Error('sign out everywhere failed');
    }
    try {
      await perform(engine, { end: async () => true });
    } catch (error) {
      release();
      safeReportError(error);
      // A reload only leads to sign-in, which deletes nothing: the browser's own settings are what is left.
      toast(
        'You are signed out everywhere, but this browser’s copy could not be deleted. Clear this site’s data in the browser settings.',
      );
      throw error;
    }
  };

  return (
    <SettingsSection
      title="Sign out everywhere"
      headingId={headingId}
      description="Ends every session, this one too. Use it when a device is lost or someone else may be signed in as you. What another device has already downloaded stays on it, and API tokens keep working."
    >
      <Button
        type="button"
        variant="secondary"
        className="self-start"
        aria-disabled={unavailable !== undefined || busy || undefined}
        aria-busy={busy || undefined}
        onClick={() => void start()}
      >
        Sign out everywhere
      </Button>
      <SettingsMessage>{unavailable}</SettingsMessage>
      <ConfirmDialog
        open={ask !== null}
        onOpenChange={(open) => {
          if (!open) setAsk(null);
        }}
        tone="danger"
        title="Sign out everywhere?"
        confirmLabel="Sign out everywhere"
        unavailable={unavailable}
        onConfirm={confirm}
      >
        {ask !== null && ask.total > 0 && <>{unsentWarning(ask)} </>}
        Every browser you’re signed in with, this one too, goes to sign-in. The local copy on this browser is deleted.
      </ConfirmDialog>
    </SettingsSection>
  );
}

function unsentWarning({ total, drafts, elsewhere }: Unsent): string {
  const changes = total - drafts;
  const parts: string[] = [];
  if (changes > 0) parts.push(changes === 1 ? '1 unsent change' : `${changes} unsent changes`);
  if (drafts > 0) parts.push(drafts === 1 ? '1 unsaved description draft' : `${drafts} unsaved description drafts`);
  return `${parts.join(' and ')} on this browser will be lost. ${unsentElsewhereText(elsewhere)}`.trim();
}
