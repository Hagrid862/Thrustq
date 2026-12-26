'use client';

import {
  IconAlertTriangle,
  IconDeviceLaptop,
  IconDeviceMobile,
  IconDevices,
  IconDeviceTablet,
  IconDots,
  IconLogout,
} from '@tabler/icons-react';
import type { UserSession } from '@thrustq/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { dateText, lastUsedText } from '../lib/api-token/tokens';
import { holdSignInRedirect, redirectToSignIn } from '../lib/auth/redirect';
import { prepareSignOut, signOut } from '../lib/auth/sign-out';
import { unsentElsewhere, unsentElsewhereText } from '../lib/auth/unsent-elsewhere';
import { cx } from '../lib/cx';
import { countUnsentDrafts } from '../lib/local-db';
import { safeReportError } from '../lib/report-error';
import {
  deviceKind,
  deviceName,
  endAllSessions,
  endSessionById,
  listSessions,
  sessionTroubleText,
} from '../lib/session/sessions';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyBody } from './empty-state';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { DropdownMenu } from './menu';
import { sectionHeading } from './section-heading';
import { SettingsLayout, settingsSection, settingsSurface } from './settings-layout';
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
        <SettingsLayout page="sessions">
          <SessionList
            state={state}
            unavailable={unavailable}
            onRetry={() => {
              setState({ status: 'loading' });
              setAttempt((count) => count + 1);
            }}
            onEnded={removed}
          />
          <SignOutEverywhere unavailable={unavailable} prepare={prepare} countDrafts={countDrafts} perform={perform} />
        </SettingsLayout>
      </ShellContent>
    </>
  );
}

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
  const rows = useFocusAfterRemoval(state.status === 'ready' ? state.sessions.map((session) => session.id) : null);
  return (
    <div className={settingsSurface}>
      <div className="flex flex-col gap-8 px-16 pt-16 pb-4">
        <h2 className={sectionHeading}>Signed-in devices</h2>
        <p className="m-0 max-w-480 text-body text-text-secondary">
          Where you’re signed in. A session you end stops working at once. API tokens are separate and keep working.
        </p>
      </div>
      {state.status === 'loading' && <p className="m-0 px-16 pt-8 pb-16 text-small text-text-tertiary">Loading…</p>}
      {state.status === 'failed' && (
        <EmptyBody
          icon={IconAlertTriangle}
          sentence="Couldn’t load your sessions"
          hint={unavailable ?? 'Try again in a moment.'}
        >
          <Button onClick={onRetry}>Try again</Button>
        </EmptyBody>
      )}
      {state.status === 'ready' && (
        <ul aria-label="Your sessions" onFocus={rows.onFocus} onBlur={rows.onBlur} className="pb-8">
          {state.sessions.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              unavailable={unavailable}
              onEnded={() => onEnded(session.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

const deviceIcons = {
  phone: IconDeviceMobile,
  tablet: IconDeviceTablet,
  computer: IconDeviceLaptop,
  other: IconDevices,
} as const;

function SessionRow({
  session,
  unavailable,
  onEnded,
}: {
  session: UserSession;
  unavailable: string | undefined;
  onEnded: () => void;
}) {
  const name = deviceName(session.userAgent);
  const started = dateText(session.createdAt);
  const more = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const moreName = `More for ${name}, signed in ${started}`;

  const end = async () => {
    const answer = await endSessionById(session.id);
    if (!answer.ok) {
      toast(sessionTroubleText(answer.trouble, `sign out ${name}`));
      throw new Error('revoke failed');
    }
    toast(`Signed out ${name}`);
    onEnded();
  };

  return (
    <li
      data-row={session.id}
      className="flex min-h-56 items-center gap-12 border-border-default px-16 py-8 not-first:border-t"
    >
      <span
        aria-hidden
        className="grid size-32 shrink-0 place-items-center rounded-8 bg-surface-chip text-text-secondary"
      >
        <Icon as={deviceIcons[deviceKind(session.userAgent)]} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-8">
          <span className="truncate text-body text-text-primary" title={session.userAgent ?? undefined}>
            {name}
          </span>
          {session.current && (
            <span className="inline-flex h-20 shrink-0 items-center rounded-full bg-surface-chip px-8 text-small text-text-secondary">
              This device
            </span>
          )}
        </span>
        <span className="text-small text-text-tertiary">
          Signed in {started}
          {session.current ? '' : ` · Last active ${lastUsedText(session.lastUsedAt)}`}
        </span>
      </div>
      {!session.current && (
        <>
          <DropdownMenu
            // The title of its sheet on a phone: which session it is, without the button's "More for".
            label={`${name} · signed in ${started}`}
            align="end"
            items={[
              {
                id: 'sign-out',
                label: `Sign out ${name}`,
                icon: IconLogout,
                tone: 'danger',
                onSelect: () => setAsking(true),
              },
            ]}
            trigger={<IconButton ref={more} icon={IconDots} label={moreName} size="small" />}
          />
          <ConfirmDialog
            open={asking}
            onOpenChange={setAsking}
            tone="danger"
            title={`Sign out ${name}?`}
            confirmLabel="Sign out session"
            unavailable={unavailable}
            returnFocus={more}
            onConfirm={end}
          >
            That browser goes to sign-in with its next request. Changes it has not sent yet are sent after signing in
            again.
          </ConfirmDialog>
        </>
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
    <section aria-labelledby={headingId} className={cx(settingsSection, 'items-start')}>
      <h2 id={headingId} className={sectionHeading}>
        Sign out everywhere
      </h2>
      <p className="m-0 max-w-480 text-body text-text-secondary">
        Ends every session, this one too. Use it when a device is lost or someone else may be signed in as you. What
        another device has already downloaded stays on it, and API tokens keep working.
      </p>
      <Button
        type="button"
        variant="secondary"
        // Destructive, so its words are red; it opens a question first.
        className="text-danger-text!"
        aria-disabled={unavailable !== undefined || busy || undefined}
        aria-busy={busy || undefined}
        onClick={() => void start()}
      >
        Sign out everywhere
      </Button>
      {unavailable && <p className="m-0 text-small text-text-tertiary">{unavailable}</p>}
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
    </section>
  );
}

function unsentWarning({ total, drafts, elsewhere }: Unsent): string {
  const changes = total - drafts;
  const parts: string[] = [];
  if (changes > 0) parts.push(changes === 1 ? '1 unsent change' : `${changes} unsent changes`);
  if (drafts > 0) parts.push(drafts === 1 ? '1 unsaved description draft' : `${drafts} unsaved description drafts`);
  return `${parts.join(' and ')} on this browser will be lost. ${unsentElsewhereText(elsewhere)}`.trim();
}
