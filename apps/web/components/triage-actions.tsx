'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCheck, IconClockPause, IconCopy, IconX } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import { type FormEvent, useCallback, useState } from 'react';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { useIssueEditing } from '../lib/issue/use-archived';
import { useNow } from '../lib/issue/use-now';
import { uuid7 } from '../lib/local-db/uuid7';
import { useIssue, useRow } from '../lib/store';
import { isSnoozed } from '../lib/triage/model';
import { Appear } from './appear';
import { Button } from './button';
import { useOpenCommandStep } from './command-menu-provider';
import { Field } from './field';
import { Icon } from './icon';
import { useRelationSteps } from './issue-relation-commands';
import { LazyTimeChoiceDialog } from './lazy-time-choice-dialog';
import { modalSurface, scrimClass } from './overlay';
import { Textarea } from './textarea';

/** What a key does on a triage row, by the button it presses (Linear's keys). */
export const TRIAGE_KEYS: Record<string, string> = { '1': 'accept', '2': 'duplicate', '3': 'decline', h: 'snooze' };

/**
 * What the team does with an issue in triage (#708, docs/product/triage.md): accept it into the backlog, mark it as a
 * duplicate, decline it (canceled, with a reason if wanted) or snooze it. All queued offline like any change. Each
 * button says its key in `data-triage`, so a row can press it from the keyboard.
 */
export function TriageActions({
  issueId,
  className,
  fold = false,
}: {
  issueId: string;
  className?: string;
  /** The row opens its height as the issue enters triage and folds as it leaves (the issue page). */
  fold?: boolean;
}) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const { canEdit, mutate } = useIssueEditing(issueId);
  const relationSteps = useRelationSteps(issueId);
  const openStep = useOpenCommandStep();
  const now = useNow();
  const [declining, setDeclining] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const closeSnooze = useCallback(() => setSnoozing(false), []);
  const inTriage = Boolean(issue && project && issue.status === 'triage');
  if (!issue || !project || (!inTriage && !fold)) return null;
  const name = hasIssueNumber(issue) ? issueKey(project.prefix, issue) : issue.title;
  const snooze = (until: Date | null) =>
    void mutate(
      'issue.snooze',
      { issue_id: issueId, until: until?.toISOString() ?? null },
      until === null ? `${name} is back in triage` : `Snoozed ${name}`,
    );
  const button = 'shrink-0';

  const actions = (
    // biome-ignore lint/a11y/useSemanticElements: a named group of buttons, not a form control group (a `fieldset`).
    <div
      role="group"
      aria-label={`Triage ${name}`}
      className={cx('flex flex-wrap items-center gap-1', !fold && className)}
    >
      <Button
        size="small"
        className={button}
        data-triage="accept"
        aria-keyshortcuts="1"
        disabled={!canEdit}
        onClick={() => void mutate('issue.set_status', { issue_id: issueId, status: 'backlog' }, `Accepted ${name}`)}
      >
        <Icon as={IconCheck} aria-hidden />
        Accept
      </Button>
      <Button
        size="small"
        className={button}
        data-triage="duplicate"
        aria-keyshortcuts="2"
        disabled={!canEdit || !relationSteps || !openStep}
        onClick={() => relationSteps && openStep?.(relationSteps('duplicate_of'))}
      >
        <Icon as={IconCopy} aria-hidden />
        Duplicate
      </Button>
      <Button
        size="small"
        className={button}
        data-triage="decline"
        aria-keyshortcuts="3"
        disabled={!canEdit}
        onClick={() => setDeclining(true)}
      >
        <Icon as={IconX} aria-hidden />
        Decline
      </Button>
      <Button
        size="small"
        className={button}
        data-triage="snooze"
        aria-keyshortcuts="H"
        disabled={!canEdit}
        onClick={() => setSnoozing(true)}
      >
        <Icon as={IconClockPause} aria-hidden />
        {isSnoozed(issue, now) ? 'Snoozed' : 'Snooze'}
      </Button>
    </div>
  );

  // The dialogs stand beside the row, not in it: they stay open while a row that left triage folds.
  return (
    <>
      {fold ? (
        <Appear>
          {inTriage && (
            <div className="motion-fold motion-fold-bleed">
              <div className={className}>{actions}</div>
            </div>
          )}
        </Appear>
      ) : (
        actions
      )}
      {inTriage && declining && (
        <DeclineDialog
          name={name}
          onClose={() => setDeclining(false)}
          onDecline={async (reason) => {
            if (reason !== '') {
              const added = await mutate('comment.create', { id: uuid7(), issue_id: issueId, body: reason });
              // The reason is what the person wrote: keep the form if it couldn't be queued.
              if (!added) return false;
            }
            void mutate('issue.set_status', { issue_id: issueId, status: 'canceled' }, `Declined ${name}`);
            return true;
          }}
        />
      )}
      <LazyTimeChoiceDialog
        title="Snooze until"
        open={inTriage && snoozing}
        onClose={closeSnooze}
        onPick={snooze}
        current={
          isSnoozed(issue, now) && issue.snoozed_until
            ? { at: issue.snoozed_until, removeLabel: 'Unsnooze', remove: () => snooze(null) }
            : undefined
        }
      />
    </>
  );
}

function DeclineDialog({
  name,
  onClose,
  onDecline,
}: {
  name: string;
  onClose: () => void;
  onDecline: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (pending) return;
    setPending(true);
    const done = await onDecline(reason.trim());
    setPending(false);
    if (done) onClose();
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            modalSurface,
            'fixed top-1/2 left-1/2 z-modal w-100 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-xl p-6',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">Decline {name}?</Dialog.Title>
          <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
            <Field label="Reason (optional)">
              <Textarea
                autoFocus
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit();
                }}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" aria-disabled={pending || undefined} aria-busy={pending}>
                Decline
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
