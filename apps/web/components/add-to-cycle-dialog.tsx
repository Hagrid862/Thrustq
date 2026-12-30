'use client';

import { Dialog } from '@base-ui/react/dialog';
import { cycleLabel, fold, type SyncRow } from '@thrustq/shared';
import { useDeferredValue, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { cycleChangeText } from '../lib/cycle/cycles';
import { bulkAnnouncement, cycleRequests } from '../lib/issue/bulk';
import { issueKey } from '../lib/issue/issue-key';
import { useBulkChange } from '../lib/issue/use-bulk-change';
import { useListMotion } from '../lib/list/use-list-motion';
import { type CycleCandidate, useCycleCandidates } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { stateArrival } from './list-heading';
import { modalSurface, phoneSheet, scrimClass } from './overlay';
import { PriorityIcon } from './priority-icon';
import { TextInput } from './text-input';

/** How many rows are drawn: the list isn't windowed, and a search narrows what is longer. */
const SHOWN_MAX = 100;

type Props = {
  cycle: SyncRow<'cycle'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * "Add issues" of a cycle page: the team's open issues that are not in the cycle, to pick several of and put in it at
 * once. Each is the ordinary `issue.set_cycle`, so it works offline. Read from the local copy.
 */
export function AddToCycleDialog({ cycle, open, onOpenChange }: Props) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            modalSurface,
            'fixed top-1/2 left-1/2 z-modal flex w-140 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col rounded-xl p-6',
            'h-[min(40rem,calc(100dvh-var(--space-32)))] wrap-anywhere',
            phoneSheet,
            'max-md:h-[calc(100dvh-16px)]',
          )}
        >
          <Picking cycle={cycle} onDone={() => onOpenChange(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const matches = ({ issue, project }: CycleCandidate, needle: string) =>
  fold(`${issueKey(project.prefix, issue)} ${issue.title}`).includes(needle);

/** Mounted anew with the dialog, so each time it starts with nothing picked and nothing typed. */
function Picking({ cycle, onDone }: { cycle: SyncRow<'cycle'>; onDone: () => void }) {
  const viewerId = useSyncIdentity()?.userId;
  const candidates = useCycleCandidates(cycle.id, viewerId);
  const bulk = useBulkChange();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const needle = fold(useDeferredValue(text).trim());
  const found = needle ? candidates.filter((candidate) => matches(candidate, needle)) : candidates;
  const shown = found.slice(0, SHOWN_MAX);
  // Only what is still on offer counts: an issue picked and then added elsewhere drops out.
  const chosen = candidates.filter(({ issue }) => picked.has(issue.id));
  const list = useRef<HTMLUListElement>(null);
  const countId = useId();
  useListMotion(
    list,
    shown.map(({ issue }) => issue.id),
  );

  const add = async () => {
    if (chosen.length === 0 || sending || !bulk.canEdit) return;
    setSending(true);
    const issues = chosen.map(({ issue }) => issue);
    const sent = await bulk.run(
      cycleRequests(issues, cycle.id),
      bulkAnnouncement(cycleChangeText(cycle), issues.length),
    );
    // Nothing sent: the toast has said why, and what was picked stays.
    if (sent) onDone();
    else setSending(false);
  };

  return (
    <form
      className="flex min-h-0 grow flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <div className="flex flex-col gap-1">
        <Dialog.Title className="text-section text-text-primary">Add issues to {cycleLabel(cycle)}</Dialog.Title>
        <Dialog.Description className="text-body text-text-secondary">
          Open issues of the team. One that is in another cycle moves to this one.
        </Dialog.Description>
      </div>
      <TextInput
        type="search"
        aria-label="Find an issue"
        placeholder="Find by title or ID…"
        value={text}
        onChange={(event) => setText(event.target.value)}
        // `Enter` in the search would add what was picked before the search: it only narrows.
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
      />
      <div className="-mx-2 min-h-0 grow overflow-y-auto px-2">
        {shown.length === 0 && (
          <p className={cx('m-0 py-6 text-center text-body text-text-tertiary', stateArrival)}>
            {candidates.length === 0 ? 'No open issues left to add.' : 'No issues match.'}
          </p>
        )}
        <ul ref={list} aria-label="Issues to add" className="relative m-0 flex list-none flex-col p-0">
          {shown.map(({ issue, project, cycle: current }) => {
            const key = issueKey(project.prefix, issue);
            return (
              <li
                key={issue.id}
                data-motion-key={issue.id}
                className="flex min-h-row items-center gap-2 rounded-md px-1 motion-state hover:bg-surface-pressed max-md:min-h-11"
              >
                <Checkbox
                  className="min-w-0 grow"
                  checked={picked.has(issue.id)}
                  onCheckedChange={(checked) =>
                    setPicked((before) => {
                      const next = new Set(before);
                      if (checked) next.add(issue.id);
                      else next.delete(issue.id);
                      return next;
                    })
                  }
                  label={
                    <span className="flex min-w-0 items-center gap-2 text-body">
                      <PriorityIcon priority={issue.priority} />
                      <span className="shrink-0 text-small text-text-tertiary tabular-nums">{key}</span>
                      <span className="min-w-0 truncate text-text-primary">{issue.title}</span>
                    </span>
                  }
                />
                {current && (
                  <span className="max-w-28 shrink-0 truncate text-small text-text-tertiary">
                    {cycleLabel(current)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {found.length > shown.length && (
          <p className="m-0 py-2 text-center text-small text-text-tertiary">
            {found.length - shown.length} more. Search to narrow them down.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p id={countId} aria-live="polite" className="m-0 mr-auto text-small text-text-tertiary tabular-nums">
          {chosen.length} selected
        </p>
        <Button variant="text" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          aria-describedby={countId}
          aria-disabled={chosen.length === 0 || sending || !bulk.canEdit || undefined}
        >
          {chosen.length === 1 ? 'Add 1 issue' : chosen.length > 1 ? `Add ${chosen.length} issues` : 'Add issues'}
        </Button>
      </div>
    </form>
  );
}
