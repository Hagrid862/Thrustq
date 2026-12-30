'use client';

import { Dialog } from '@base-ui/react/dialog';
import {
  capacityUsed,
  cycleLabel,
  isWorkspaceAdmin,
  MARKDOWN_MAX_LENGTH,
  type SyncRow,
  type Velocity,
} from '@thrustq/shared';
import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { cycleRange, cycleStage, shortDate, todayOf } from '../lib/cycle/cycles';
import { cycleFailureText, setCycleDescription } from '../lib/cycle/settings';
import { useNow } from '../lib/issue/use-now';
import {
  useCycleDays,
  useCyclePoints,
  useCycleShares,
  useStorePartial,
  useTeamVelocity,
  useWorkspaceRole,
} from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useContentHeight } from '../lib/use-content-height';
import { useFadeBack } from '../lib/writing-motion';
import { Appear } from './appear';
import { Button } from './button';
import { CycleBreakdown } from './cycle-breakdown';
import { CycleChart } from './cycle-chart';
import { LazyMarkdown } from './lazy-markdown';
import { stateArrival } from './list-heading';
import { MarkdownEditor } from './markdown-editor';
import { modalSurface, phoneSheet, scrimClass } from './overlay';

type Props = {
  cycle: SyncRow<'cycle'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * "Cycle details" of a cycle page (#705): what the cycle is for, its burn-up chart, how its scope splits by person,
 * label, priority and project, and how it compares with the team's capacity, the issues it completed per cycle lately. Everything is read from the local copy; only the
 * description is written, by an owner or admin and while online.
 */
export function CycleDetailsDialog({ cycle, open, onOpenChange }: Props) {
  /** Whether the description holds text that isn't saved. */
  const unsaved = useRef(false);
  // The dialog grows and shrinks to what it holds, as when the editor opens.
  const { viewport, content } = useContentHeight();
  return (
    // Neither a click beside it nor `Esc` may drop a description being written.
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === 'escape-key' && unsaved.current) details.cancel();
        else onOpenChange(next);
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            modalSurface,
            'fixed top-1/2 left-1/2 z-modal w-160 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-xl p-6',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
            phoneSheet,
          )}
        >
          {/* The margin and the padding leave the focus rings inside what is clipped while the height moves. */}
          <div
            ref={viewport}
            className="-m-2 box-content overflow-clip p-2 transition-[height] duration-(--lurt-duration-base) ease-(--lurt-ease-standard)"
          >
            <div ref={content} className="flex flex-col gap-6">
              <Details cycle={cycle} unsaved={unsaved} />
              <div className="flex justify-end">
                <Button onClick={() => onOpenChange(false)}>Close</Button>
              </div>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Stat({ label, value, note }: { label: string; value: number; note?: string | null }) {
  return (
    <div className="flex min-w-28 flex-1 flex-col gap-0.5 rounded-lg bg-surface-group-header px-4 py-3 forced-colors:border">
      <dt className="text-small text-text-tertiary">{label}</dt>
      <dd className="m-0 flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-section text-text-primary tabular-nums">{value}</span>
        {note && <span className="text-small text-text-tertiary">{note}</span>}
      </dd>
    </div>
  );
}

/** "Average of the last 3 cycles", and how much of it the scope takes. */
function capacityNote(scope: number, velocity: Velocity): string {
  const used = capacityUsed(scope, velocity);
  const over = velocity.cycles === 1 ? 'last cycle' : `last ${velocity.cycles} cycles`;
  return used === null ? `from the ${over}` : `${used}% used, from the ${over}`;
}

function Details({ cycle, unsaved }: { cycle: SyncRow<'cycle'>; unsaved: RefObject<boolean> }) {
  const viewerId = useSyncIdentity()?.userId;
  const today = todayOf(useNow());
  const stage = cycleStage(cycle, today);
  const days = useCycleDays(cycle.id, viewerId, today);
  // What the cycle holds: as it is now, and for a past one as it ended, what has rolled over since included.
  const shares = useCycleShares(cycle.id, viewerId, today);
  const points = useCyclePoints(cycle.id, viewerId);
  const velocity = useTeamVelocity(cycle.team_id, viewerId, today);
  // The days are read from Activity, which the first load brings last.
  const loading = useStorePartial();
  const scope = shares?.scope ?? 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Dialog.Title className="text-section text-text-primary">{cycleLabel(cycle)}</Dialog.Title>
        <Dialog.Description className="text-body text-text-secondary">
          {cycleRange(cycle, today)}
          {stage === 'current' && ' · Current'}
        </Dialog.Description>
      </div>
      {loading ? (
        <p className="text-body text-text-tertiary">Loading…</p>
      ) : (
        <div className={cx('flex flex-col gap-4', stateArrival)}>
          <dl className="m-0 flex flex-wrap gap-2">
            <Stat label="Scope" value={scope} />
            <Stat label="Started" value={shares?.started ?? 0} />
            <Stat label="Completed" value={shares?.completed ?? 0} />
            {/* The unfinished issues of a past cycle have moved on, so only what it completed still adds up. */}
            {points && stage !== 'past' && <Stat label="Points" value={points.total} />}
            {points && <Stat label="Points completed" value={points.done} />}
            {stage !== 'past' && velocity && (
              <Stat label="Capacity" value={velocity.issues} note={capacityNote(scope, velocity)} />
            )}
          </dl>
          {days.length > 0 ? (
            <CycleChart days={days} startsOn={cycle.starts_on} endsOn={cycle.ends_on} today={today} />
          ) : (
            <p className="text-body text-text-tertiary">The chart starts on {shortDate(cycle.starts_on, today)}.</p>
          )}
          {shares && shares.scope > 0 && <CycleBreakdown shares={shares} />}
        </div>
      )}
      <Description cycle={cycle} unsaved={unsaved} />
    </div>
  );
}

const focusOnMount = (field: HTMLTextAreaElement | null) => field?.focus();

/** The cycle's description: read as Markdown, edited by an owner or admin behind "Edit" and saved with "Save". */
function Description({ cycle, unsaved }: { cycle: SyncRow<'cycle'>; unsaved: RefObject<boolean> }) {
  const engine = useSyncEngine();
  const viewerId = useSyncIdentity()?.userId;
  const manages = isWorkspaceAdmin(useWorkspaceRole(viewerId));
  const { unavailable } = useConnectionGuard();
  const headingId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  /** The description when Edit was clicked: what the editor started with. */
  const [base, setBase] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  /** The text just saved, until the pull brings it. */
  const [saved, setSaved] = useState<{ text: string; replaces: string } | null>(null);
  unsaved.current = draft !== null && draft !== base;
  // The text and its editor take each other's place with a fade.
  const swap = useFadeBack(draft !== null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  // "Save" and "Cancel" go away with the editor: focus goes back to "Edit" once it is drawn again.
  useEffect(() => {
    if (draft !== null || !returnFocus.current) return;
    returnFocus.current = false;
    editButton.current?.focus();
  }, [draft]);
  const close = () => {
    returnFocus.current = true;
    setDraft(null);
  };
  if (saved && cycle.description !== saved.replaces) setSaved(null);
  const shown = saved && cycle.description === saved.replaces ? saved.text : cycle.description;

  const save = async () => {
    if (draft === null || saving || unavailable || !engine) return;
    // Nothing was changed here: sending it would put back the old text over what someone else wrote meanwhile.
    if (draft === base) {
      close();
      return;
    }
    if (draft.length > MARKDOWN_MAX_LENGTH) {
      setError('This description is too long.');
      return;
    }
    setSaving(true);
    setError(undefined);
    const outcome = await setCycleDescription(engine, cycle.id, draft);
    setSaving(false);
    if (outcome.kind !== 'applied') {
      setError(cycleFailureText(outcome, 'description') ?? undefined);
      return;
    }
    setSaved({ text: draft, replaces: cycle.description });
    close();
  };

  if (!manages && shown.trim() === '') return null;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 id={headingId} className="text-body-medium text-text-primary">
          Description
        </h3>
        {manages && draft === null && (
          <Button
            ref={editButton}
            size="small"
            variant="text"
            aria-label="Edit description"
            onClick={() => {
              setBase(shown);
              setDraft(shown);
              setError(undefined);
            }}
          >
            Edit
          </Button>
        )}
      </div>
      <div key={draft === null ? 'read' : 'edit'} className={cx('flex flex-col gap-2', swap)}>
        {draft !== null ? (
          <>
            <MarkdownEditor
              // "Edit" goes away when it is pressed, so the field takes the focus.
              ref={focusOnMount}
              aria-label="Description"
              placeholder="What is this cycle for?"
              value={draft}
              onChange={setDraft}
              onSubmit={() => void save()}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="small" aria-disabled={saving || unavailable ? true : undefined} onClick={() => void save()}>
                Save description
              </Button>
              <Button size="small" variant="text" onClick={close}>
                Cancel
              </Button>
              {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
            </div>
          </>
        ) : shown.trim() === '' ? (
          <p className="text-body text-text-tertiary">No description.</p>
        ) : (
          <LazyMarkdown>{shown}</LazyMarkdown>
        )}
      </div>
      <Appear>
        {Boolean(error) && (
          <p role="alert" className="motion-fade text-small text-danger-text">
            {error}
          </p>
        )}
      </Appear>
    </section>
  );
}
