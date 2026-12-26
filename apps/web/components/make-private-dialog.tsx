'use client';

import { Dialog } from '@base-ui/react/dialog';
import type { ProjectAccessImpact, SyncRow } from '@thrustq/shared';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api/client';
import { cx } from '../lib/cx';
import { accessImpactText } from '../lib/project/project-settings';
import { useSelfOnList } from '../lib/project/use-self-on-list';
import { safeReportError } from '../lib/report-error';
import { personLabel } from '../lib/store';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { levelThree, modalMotion, scrimClass } from './overlay';

type Impact =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; impact: ProjectAccessImpact; refreshing: boolean };

type Props = {
  projectId: string;
  projectName: string;
  /** The people of the project's team: the "who stays" list. Owners see every project and need no tick (D20). */
  candidates: readonly SyncRow<'user'>[];
  /** What a user ID is called in the impact sentence (a person who left the workspace still has a directory entry). */
  nameOf: (userId: string) => string;
  /** Whether the connection is up. The change is online-only (ADR 0002): Make private waits for it. */
  online: boolean;
  /** Runs the change; rejects (after telling the person) when it didn't happen, so the dialog stays open. */
  onConfirm: (memberIds: string[]) => Promise<void>;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * Making a project private (F5, D20): the owner picks who stays, then the dialog says what that does. Both steps are one
 * dialog (`dialog` in components.md: 400 wide, `radius/12`, `space/24`), so there is a Back and focus goes back to
 * the access toggle once.
 *
 * 1. "Who stays": the team's people with a checkbox each, nobody ticked to start with (as in the create dialog: owners
 *    always see the project, so "Owner alone" is nobody ticked). Continue.
 * 2. The impact: `POST /api/projects/{id}/access-impact` with the very change that will be pushed, so the numbers are the
 *    server's dry run of `project.set_access`: who loses access and how many issues will be unassigned (D9). It also
 *    says that the project's pending invitations are revoked. "Make private" is unavailable (not hidden) until the numbers are in and while there is no connection. Focus moves
 *    to Back, the safe action; `Esc` closes without changing anything.
 */
export function MakePrivateDialog({
  projectId,
  projectName,
  candidates,
  nameOf,
  online,
  onConfirm,
  onClose,
  returnFocus,
}: Props) {
  const [step, setStep] = useState<'pick' | 'confirm'>('pick');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second confirm in the same tick.
  const sending = useRef(false);
  const self = useSelfOnList();
  const staying = self === null ? picked : new Set([...picked, self]);

  // Only people still in the team: someone ticked who has left it since is dropped, not sent.
  const memberIds = candidates.filter((user) => staying.has(user.id)).map((user) => user.id);
  const key = memberIds.join(',');

  const confirm = async () => {
    if (sending.current || !online) return;
    sending.current = true;
    setPending(true);
    try {
      await onConfirm(memberIds);
      onClose();
    } catch {
      // Stays open: the caller told the person why, and they can retry or cancel.
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(next, details) => {
        // A running change can't be cancelled from here; it settles first.
        if (!next && pending) {
          details.cancel();
          return;
        }
        if (!next) onClose();
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-var(--space-16))] w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 overflow-y-auto rounded-12 p-16',
          )}
        >
          {step === 'pick' ? (
            <PickStep
              projectName={projectName}
              candidates={candidates}
              picked={staying}
              self={self}
              onToggle={(userId, checked) =>
                setPicked((current) => {
                  const next = new Set(current);
                  if (checked) next.add(userId);
                  else next.delete(userId);
                  return next;
                })
              }
              onCancel={onClose}
              onContinue={() => setStep('confirm')}
            />
          ) : (
            <ConfirmStep
              key={key}
              projectId={projectId}
              projectName={projectName}
              memberIds={memberIds}
              nameOf={nameOf}
              online={online}
              pending={pending}
              onBack={() => setStep('pick')}
              onConfirm={confirm}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PickStep({
  projectName,
  candidates,
  picked,
  self,
  onToggle,
  onCancel,
  onContinue,
}: {
  projectName: string;
  candidates: readonly SyncRow<'user'>[];
  picked: ReadonlySet<string>;
  /** The admin making the change, who stays on the list; `null` for an owner. */
  self: string | null;
  onToggle: (userId: string, checked: boolean) => void;
  onCancel: () => void;
  onContinue: () => void;
}) {
  const count = candidates.filter((user) => picked.has(user.id)).length;
  const outside = self !== null && !candidates.some((user) => user.id === self);
  return (
    <>
      <Dialog.Title className="text-section text-text-primary">Make {projectName} private</Dialog.Title>
      <Dialog.Description className="mt-8 text-reading text-text-secondary">
        Pick who stays. Everyone else in the team loses access. Owners always see every project.
      </Dialog.Description>
      <fieldset className="mt-16 flex min-w-0 flex-col gap-6">
        <legend className="mb-6 text-small-medium text-text-secondary">Who stays</legend>
        {candidates.length > 0 && (
          <ul className="flex max-h-240 flex-col gap-8 overflow-y-auto rounded-12 border border-transparent p-8 shadow-card max-md:gap-24 max-md:py-12">
            {candidates.map((user) => (
              <li key={user.id}>
                <Checkbox
                  label={personLabel(user)}
                  checked={picked.has(user.id)}
                  disabled={user.id === self}
                  onChange={(event) => onToggle(user.id, event.target.checked)}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="text-small text-text-tertiary">
          {outside
            ? 'Join the team first: as an admin you see a private project only as its member.'
            : self !== null
              ? `${count} picked, you included: as an admin you see a private project only as its member.`
              : candidates.length === 0
                ? 'This team has no members. Only owners will see the project.'
                : count === 0
                  ? 'Nobody picked: only owners will see the project.'
                  : `${count} picked. Owners always see the project, so you don't need to pick them.`}
        </p>
      </fieldset>
      <div className="mt-16 flex items-center justify-end gap-8">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" onClick={onContinue}>
          Continue
        </Button>
      </div>
    </>
  );
}

function ConfirmStep({
  projectId,
  projectName,
  memberIds,
  nameOf,
  online,
  pending,
  onBack,
  onConfirm,
}: {
  projectId: string;
  projectName: string;
  memberIds: readonly string[];
  nameOf: (userId: string) => string;
  online: boolean;
  pending: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const needsConnection = useNeedsConnectionText();
  const [state, setState] = useState<Impact>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const backRef = useRef<HTMLButtonElement>(null);
  // The step replaces the one that held focus (Continue), so focus is put on the safe action.
  useEffect(() => backRef.current?.focus(), []);

  // Asked when the step opens with a connection, again when it comes back (the numbers may be stale after a long
  // offline stretch; the old ones stay on screen meanwhile) and on "Try again".
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` only re-runs the request, `memberIds` is the dialog's key
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    // The old numbers stay on screen meanwhile, but Make private waits for the new ones.
    setState((current) => (current.status === 'ready' ? { ...current, refreshing: true } : { status: 'loading' }));
    api('post', '/api/projects/{projectId}/access-impact', {
      path: { projectId },
      body: { access: 'private', member_ids: [...memberIds] },
      signal: controller.signal,
    }).then(
      (impact) => setState({ status: 'ready', impact, refreshing: false }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        safeReportError(error);
        setState({ status: 'failed' });
      },
    );
    return () => controller.abort();
  }, [projectId, online, attempt]);

  const unavailable = !online
    ? needsConnection
    : state.status === 'loading' || (state.status === 'ready' && state.refreshing)
      ? 'Checking who will lose access…'
      : state.status === 'failed'
        ? 'Couldn’t check who will lose access'
        : undefined;
  const blocked = pending || unavailable !== undefined;

  return (
    <>
      <Dialog.Title className="text-section text-text-primary">Make {projectName} private?</Dialog.Title>
      <Dialog.Description render={<div />} className="mt-8 text-reading text-text-secondary">
        {state.status === 'ready' ? (
          <>
            {accessImpactText(projectName, state.impact.lostAccessUserIds.map(nameOf), state.impact)}
            <p className="mt-8">Pending invitations to {projectName} will be revoked.</p>
          </>
        ) : state.status === 'failed' ? (
          <>
            Couldn’t check who will lose access.{' '}
            <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </Button>
          </>
        ) : (
          'Checking who will lose access…'
        )}
      </Dialog.Description>
      <div className="mt-16 flex items-center justify-end gap-8">
        {unavailable && <p className="mr-auto text-small text-text-tertiary">{unavailable}</p>}
        <Button
          ref={backRef}
          variant="secondary"
          aria-disabled={pending || undefined}
          onClick={pending ? undefined : onBack}
        >
          Back
        </Button>
        <Button
          variant="danger"
          aria-disabled={blocked ? true : undefined}
          aria-busy={pending || undefined}
          onClick={blocked ? undefined : onConfirm}
        >
          Make private
        </Button>
      </div>
    </>
  );
}
