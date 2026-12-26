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
import { useReturnFocus } from '../lib/use-return-focus';
import { Button } from './button';
import { useOpenCommandStep } from './command-menu-provider';
import { Field } from './field';
import { Icon } from './icon';
import { useRelationSteps } from './issue-relation-commands';
import { LazyTimeChoiceDialog } from './lazy-time-choice-dialog';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { RowMenu } from './row-menu';
import { Textarea } from './textarea';

/** What a key does on a triage row, by the button it presses (Linear's keys). */
export const TRIAGE_KEYS: Record<string, string> = { '1': 'accept', '2': 'duplicate', '3': 'decline', h: 'snooze' };

/**
 * What the team does with an issue in triage (#708, docs/product/triage.md): accept it into the backlog, mark it as a
 * duplicate, decline it (canceled, with a reason if wanted) or snooze it. All queued offline like any change. Each
 * button says its key in `data-triage`, so a row can press it from the keyboard. A touch phone's row has no room for
 * four buttons: `menu` puts them behind its "…", which opens as a sheet there.
 */
export function TriageActions({ issueId, className, menu }: { issueId: string; className?: string; menu?: boolean }) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const { canEdit, mutate } = useIssueEditing(issueId);
  const relationSteps = useRelationSteps(issueId);
  const openStep = useOpenCommandStep();
  const now = useNow();
  const [declining, setDeclining] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const closeSnooze = useCallback(() => setSnoozing(false), []);
  if (!issue || !project || issue.status !== 'triage') return null;
  const name = hasIssueNumber(issue) ? issueKey(project.prefix, issue) : issue.title;
  const snooze = (until: Date | null) =>
    void mutate(
      'issue.snooze',
      { issue_id: issueId, until: until?.toISOString() ?? null },
      until === null ? `${name} is back in triage` : `Snoozed ${name}`,
    );
  const accept = () => void mutate('issue.set_status', { issue_id: issueId, status: 'backlog' }, `Accepted ${name}`);
  const duplicate = () => {
    if (relationSteps) openStep?.(relationSteps('duplicate_of'));
  };
  const noDuplicate = !canEdit || !relationSteps || !openStep;
  const snoozeLabel = isSnoozed(issue, now) ? 'Snoozed' : 'Snooze';
  // A narrow window has room for the four words and no icons.
  const button = 'shrink-0 max-md:px-8 max-md:[&>svg]:hidden';

  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group of buttons, not a form control group (a `fieldset`).
    <div role="group" aria-label={`Triage ${name}`} className={cx('flex flex-wrap items-center gap-4', className)}>
      {menu ? (
        <RowMenu
          label={`Triage actions for ${name}`}
          items={[
            { id: 'accept', label: 'Accept', icon: IconCheck, disabled: !canEdit, onSelect: accept },
            { id: 'duplicate', label: 'Duplicate', icon: IconCopy, disabled: noDuplicate, onSelect: duplicate },
            { id: 'decline', label: 'Decline', icon: IconX, disabled: !canEdit, onSelect: () => setDeclining(true) },
            {
              id: 'snooze',
              label: snoozeLabel,
              icon: IconClockPause,
              disabled: !canEdit,
              onSelect: () => setSnoozing(true),
            },
          ]}
        />
      ) : (
        <>
          <Button
            size="small"
            className={button}
            data-triage="accept"
            aria-keyshortcuts="1"
            disabled={!canEdit}
            onClick={accept}
          >
            <Icon as={IconCheck} aria-hidden />
            Accept
          </Button>
          <Button
            size="small"
            variant="text"
            className={button}
            data-triage="duplicate"
            aria-keyshortcuts="2"
            disabled={noDuplicate}
            onClick={duplicate}
          >
            <Icon as={IconCopy} aria-hidden />
            Duplicate
          </Button>
          <Button
            size="small"
            variant="text"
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
            variant="text"
            // As wide as "Snoozed", so a snoozed row's buttons stay in line with the others.
            className={cx(button, 'md:min-w-92')}
            data-triage="snooze"
            aria-keyshortcuts="H"
            disabled={!canEdit}
            onClick={() => setSnoozing(true)}
          >
            <Icon as={IconClockPause} aria-hidden />
            {snoozeLabel}
          </Button>
        </>
      )}
      {declining && (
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
        open={snoozing}
        onClose={closeSnooze}
        onPick={snooze}
        current={
          isSnoozed(issue, now) && issue.snoozed_until
            ? { at: issue.snoozed_until, removeLabel: 'Unsnooze', remove: () => snooze(null) }
            : undefined
        }
      />
    </div>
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
  const returnFocus = useReturnFocus(true);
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
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">Decline {name}?</Dialog.Title>
          <form noValidate onSubmit={submit} className="mt-16 flex flex-col gap-16">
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
            <div className="flex justify-end gap-8">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" aria-disabled={pending || undefined} aria-busy={pending}>
                Decline
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
