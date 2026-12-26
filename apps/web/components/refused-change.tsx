'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCloudOff } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState } from 'react';
import { announce } from '../lib/announce';
import { pendingPosts } from '../lib/issue/comment-drafts';
import { copyWithToast } from '../lib/issue/copy';
import { safeReportError } from '../lib/report-error';
import { useQuery } from '../lib/store';
import { REFUSED_TEXT } from '../lib/sync/connection-guard';
import { type ChangeText, describeChange } from '../lib/sync/describe-change';
import { useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import type { RefusedChange } from '../lib/sync/refused';
import { toast } from '../lib/toast';
import { contentId } from './app-shell';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Icon } from './icon';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Textarea } from './textarea';

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`);

export const GONE_TEXT = 'This change is no longer waiting to be sent.';

/** The line and its button are gone with the change: focus goes to the page, not to nowhere. */
const focusContent = () => document.getElementById(contentId)?.focus();

type LineProps = {
  change: RefusedChange;
  /** What the line says: the sync line's words, or a form's. */
  text?: string;
  textId?: string;
  className?: string;
  /** Where focus goes once the change is gone and its dialog with it. */
  focusAfter?: () => void;
};

/**
 * The sync line while the server refuses a change (#678): "Sync stopped. A change couldn’t be sent." with "Review
 * change", which opens what it is, the typed text to copy, and Discard. Sync stays stopped until the person discards.
 * A form that cannot be sent meanwhile shows it too, since a modal leaves the sync line out of reach.
 */
export function RefusedChangeLine({
  change,
  text = REFUSED_TEXT,
  textId,
  className = 'px-8',
  focusAfter = focusContent,
}: LineProps) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`flex min-h-sidebar-item min-w-0 flex-wrap items-center gap-x-8 gap-y-4 py-4 text-small text-text-secondary ${className}`}
    >
      <Icon as={IconCloudOff} className="shrink-0" />
      <p id={textId} className="min-w-0 flex-1 basis-160">
        {text}
      </p>
      <Button size="small" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Review change
      </Button>
      {/* Keyed: another change never takes over a dialog, or a confirmation, that is open. */}
      {open && (
        <RefusedChangeDialog
          key={change.entry.mutation_id}
          change={change}
          focusAfter={focusAfter}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

type DialogProps = { change: RefusedChange; focusAfter: () => void; onClose: () => void };

function RefusedChangeDialog({ change, focusAfter, onClose }: DialogProps) {
  const engine = useSyncEngine();
  const identity = useSyncIdentity();
  const { entry, dependents, waiting } = change;
  const all = [entry, ...dependents];
  const ids = all.map((each) => each.mutation_id);
  const texts = useQuery(`refused:${ids.join()}`, (query) => all.map((each) => describeChange(query, each)));
  const [first, ...rest] = texts as [ChangeText, ...ChangeText[]];
  const [confirming, setConfirming] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = ids.length;
  // A comment that was posted here and is discarded goes back into the box of its issue (`CommentComposer`).
  const comesBack =
    entry.name === 'comment.create' &&
    identity !== null &&
    pendingPosts({
      userId: identity.userId,
      workspaceId: identity.workspaceId,
      issueId: String(entry.args.issue_id),
      ...(typeof entry.args.parent_id === 'string' && { threadId: entry.args.parent_id }),
    }).some(([commentId]) => commentId === entry.args.id);
  const editedSince = dependents.some((each) => each.name === 'comment.edit');

  // Whether this dialog discards the change itself, and so says so itself.
  const discarding = useRef(false);
  const gone = () => {
    toast(GONE_TEXT);
    requestAnimationFrame(focusAfter);
  };
  const goneRef = useRef(gone);
  goneRef.current = gone;
  // Gone while the dialog was open without this dialog doing it (another tab discarded it, or the server took it):
  // the dialog goes with it, so say why.
  useEffect(
    () => () => {
      if (!discarding.current && engine && !engine.getStatus().refused) goneRef.current();
    },
    [engine],
  );

  const discard = async () => {
    if (!engine) return;
    discarding.current = true;
    try {
      const status = await engine.discardRefused(entry.mutation_id, ids);
      if (status === 'changed') {
        discarding.current = false;
        toast('More changes now depend on this one. Check the list and try again.', { kind: 'rollback' });
        return;
      }
      if (status === 'gone') {
        gone();
        return;
      }
      announce(count === 1 ? 'Change discarded.' : `${changes(count)} discarded.`);
      requestAnimationFrame(focusAfter);
    } catch (error) {
      discarding.current = false;
      safeReportError(error);
      toast('Couldn’t discard the change.', { kind: 'rollback' });
      throw error;
    }
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        {/* `forceRender`: opened over a drawer or another dialog, it still dims what is under it. */}
        <Dialog.Backdrop forceRender className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          initialFocus={closeRef}
          className={`${levelThree} ${modalMotion} fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-var(--space-16))] w-480 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col rounded-12 wrap-anywhere`}
        >
          <Dialog.Title className="px-16 pt-16 text-section text-text-primary">A change couldn’t be sent</Dialog.Title>
          {/* Scrolls when the text is long, so Close and Discard stay in reach; focusable to scroll by keyboard. */}
          <section
            aria-label="Changes"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs the keyboard
            tabIndex={0}
            className="flex min-h-0 scroll-py-4 flex-col gap-16 overflow-y-auto px-16 py-8"
          >
            <Dialog.Description className="text-reading text-text-secondary">
              The server won’t accept this change, so nothing after it has been sent. Copy any text you want to keep,
              then discard the change to start syncing again.
            </Dialog.Description>
            <Change change={first} />
            {rest.length > 0 && (
              <>
                <p className="text-reading text-text-primary">
                  Discarding it also discards {changes(rest.length)} that {rest.length === 1 ? 'needs' : 'need'} it:
                </p>
                <ul className="flex flex-col gap-16">
                  {rest.map((each, index) => (
                    <li key={dependents[index]?.mutation_id}>
                      <Change change={each} />
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="text-reading text-text-secondary">
              {waiting === 0
                ? 'No other changes are waiting.'
                : waiting === 1
                  ? '1 other change is waiting. It is sent after that.'
                  : `${waiting} other changes are waiting. They are sent after that.`}
            </p>
          </section>
          <div className="flex flex-wrap items-center justify-end gap-8 px-16 pt-16 pb-16">
            <Button ref={closeRef} variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button variant="danger" aria-haspopup="dialog" onClick={() => setConfirming(true)}>
              {count === 1 ? 'Discard change' : `Discard ${changes(count)}`}
            </Button>
          </div>
          <ConfirmDialog
            tone="danger"
            open={confirming}
            onOpenChange={setConfirming}
            title={count === 1 ? 'Discard this change?' : `Discard ${changes(count)}?`}
            confirmLabel="Discard"
            onConfirm={discard}
          >
            {first.summary}
            {count === 1 ? '' : ` and ${changes(count - 1)} that ${count === 2 ? 'needs' : 'need'} it`} will never be
            sent. You can’t undo this.
            {comesBack &&
              (editedSince
                ? ' The comment as first posted stays in its comment box, without your later edit.'
                : ' The comment’s text stays in its comment box.')}
          </ConfirmDialog>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** One change: what and on which issue, then each text the person typed, to read and to copy. */
function Change({ change }: { change: ChangeText }) {
  return (
    <div className="flex flex-col gap-8">
      <h3 className="text-body-medium text-text-primary">{change.summary}</h3>
      {change.fields.map((field) => (
        <TypedText key={field.label} label={field.label} text={field.text} of={change.summary} />
      ))}
    </div>
  );
}

function TypedText({ label, text, of }: { label: string; text: string; of: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-8">
        <label htmlFor={id} className="text-small-medium text-text-secondary">
          {label}
        </label>
        <Button
          size="small"
          variant="text"
          aria-label={`Copy ${label.toLowerCase()}: ${of}`}
          onClick={() => void copyWithToast(text, `${label} copied`)}
        >
          Copy
        </Button>
      </div>
      <Textarea id={id} readOnly value={text} rows={2} className="max-h-160 text-reading text-text-primary" />
    </div>
  );
}
