'use client';

import { IconChevronDown } from '@tabler/icons-react';
import { CYCLE_LENGTH_WEEKS_MAX, CYCLE_LENGTH_WEEKS_MIN, cycleLabel, type SyncRow } from '@thrustq/shared';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { cycleRange, cycleStage, liveCycles, todayOf, WEEKDAY_NAMES } from '../lib/cycle/cycles';
import {
  type CycleSettingsChange,
  type CycleSettingsOutcome,
  cycleFailureText,
  renameCycle,
  setCycleSettings,
} from '../lib/cycle/settings';
import { useNow } from '../lib/issue/use-now';
import { useCyclesOf, useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { nameProblem } from '../lib/workspace/rename-workspace';
import { Button } from './button';
import { Picker } from './picker';
import { SegmentedControl } from './segmented-control';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

const LENGTHS = Array.from({ length: CYCLE_LENGTH_WEEKS_MAX - CYCLE_LENGTH_WEEKS_MIN + 1 }, (_, index) =>
  String(CYCLE_LENGTH_WEEKS_MIN + index),
);
const WEEKDAY_ITEMS = WEEKDAY_NAMES.map((name, index) => ({ value: String(index), label: name }));

/** The three settings of a team as one string: it changes when a pull brings a new value of any of them. */
const settingsKey = (team: SyncRow<'team'>) =>
  `${team.cycles_enabled}:${team.cycle_length_weeks}:${team.cycle_start_weekday}`;

/**
 * The Cycles section of team settings (#426, P1, docs/product/cycles.md): on or off, the length (1 to 4 weeks), the day a
 * cycle starts on and the list of the running and upcoming cycles with Rename. Owners only: the page around it
 * already shows Not found to anyone else. Every change is one online `team.set_cycle_settings` (ADR 0002), so offline
 * the controls are disabled with "Needs a connection". An online mutation has no optimistic effect: the control shows
 * the value just sent until the pull brings the team row, and goes back to the stored one when the server refuses.
 * While a change is pending, or offline, the controls are `aria-disabled` and ignore input, so focus stays where it was.
 */
export function TeamCycleSettings({ teamId }: { teamId: string }) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const team = useRow('team', teamId);
  const cycles = useCyclesOf(teamId);
  const today = todayOf(useNow());
  const live = useMemo(() => liveCycles(cycles, today), [cycles, today]);

  /** What was sent and the server applied, until the pull brings news of the team's settings (`settingsKey`). */
  const [sent, setSent] = useState<{ values: CycleSettingsChange; replaces: string } | null>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string>();
  const headingId = useId();
  const noteId = useId();

  // The stored settings changed since the send: the pull brought ours, or another owner's. Either way it takes over.
  if (sent && team && settingsKey(team) !== sent.replaces) setSent(null);
  if (!team) return null;

  const enabled = sent?.values.cycles_enabled ?? team.cycles_enabled;
  const lengthWeeks = sent?.values.cycle_length_weeks ?? team.cycle_length_weeks;
  const startWeekday = sent?.values.cycle_start_weekday ?? team.cycle_start_weekday;
  const inert = pending || !online;

  const change = async (values: CycleSettingsChange) => {
    if (sending.current || !engine) return;
    sending.current = true;
    setPending(true);
    setError(undefined);
    const outcome = await setCycleSettings(engine, teamId, values);
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'applied') {
      setSent((current) => ({ values: { ...current?.values, ...values }, replaces: settingsKey(team) }));
      if (values.cycles_enabled !== undefined) toast(values.cycles_enabled ? 'Cycles turned on' : 'Cycles turned off');
    } else {
      setError(cycleFailureText(outcome, 'settings') ?? undefined);
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-16 px-24 pb-24">
      <div className="flex h-44 items-center border-border-default border-t pt-16">
        <h2 id={headingId} className="text-section text-text-primary">
          Cycles
        </h2>
      </div>
      <Toggle
        label="Use cycles"
        description="A cycle is a stretch of whole weeks in which the team plans its work. Turning them off keeps the running cycle and the past ones."
        checked={enabled}
        aria-disabled={inert || undefined}
        aria-describedby={online ? undefined : noteId}
        onChange={(event) => {
          if (!inert) void change({ cycles_enabled: event.currentTarget.checked });
        }}
      />
      <div className="flex flex-wrap items-center gap-x-24 gap-y-12">
        <div className="flex flex-wrap items-center gap-8">
          <span id={`${headingId}-length`} className="text-body text-text-secondary">
            Length
          </span>
          <SegmentedControl
            label="Cycle length"
            options={LENGTHS.map((weeks) => ({ value: weeks, label: weeks === '1' ? '1 week' : `${weeks} weeks` }))}
            value={String(lengthWeeks)}
            onValueChange={(value) => {
              if (!inert && Number(value) !== lengthWeeks) void change({ cycle_length_weeks: Number(value) });
            }}
          />
        </div>
        <div className="flex items-center gap-8">
          <span className="text-body text-text-secondary">Starts on</span>
          <Picker
            label="Start day"
            placeholder="Find a day…"
            items={WEEKDAY_ITEMS}
            value={String(startWeekday)}
            onValueChange={(value) => {
              if (value !== null && !inert && Number(value) !== startWeekday)
                void change({ cycle_start_weekday: Number(value) });
            }}
            disabled={inert}
            trigger={
              <Button aria-label={`Start day: ${WEEKDAY_NAMES[startWeekday]}`} aria-disabled={inert || undefined}>
                {WEEKDAY_NAMES[startWeekday]}
                <IconChevronDown aria-hidden size={14} />
              </Button>
            }
          />
        </div>
      </div>
      {!online && (
        <p id={noteId} className="text-small text-text-tertiary">
          {needsConnection}
        </p>
      )}
      {/* Only while there is something to say: the page also holds the rename form's own alert. */}
      {error && (
        <p role="alert" className="text-small text-danger-text">
          {error}
        </p>
      )}
      {live.length > 0 && (
        <ul aria-label="Current and upcoming cycles" className="-mx-12 flex flex-col">
          {live.map((cycle) => (
            <CycleListRow key={cycle.id} cycle={cycle} today={today} online={online} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CycleListRow({ cycle, today, online }: { cycle: SyncRow<'cycle'>; today: string; online: boolean }) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const [editing, setEditing] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const stage = cycleStage(cycle, today) === 'current' ? 'Current' : 'Upcoming';

  const close = () => {
    returnFocus.current = true;
    setEditing(false);
  };

  // The button is back only once the row is drawn again, and no timer or frame is sure to come after that.
  useEffect(() => {
    if (editing || !returnFocus.current) return;
    returnFocus.current = false;
    renameButton.current?.focus();
  }, [editing]);

  return (
    <li className="flex min-h-44 items-center gap-12 rounded-6 px-12 py-4 hover:bg-surface-hover">
      {editing && engine ? (
        <CycleNameForm cycle={cycle} onDone={close} />
      ) : (
        <>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body text-text-primary">{cycleLabel(cycle)}</span>
            <span className="text-small text-text-tertiary">
              {stage} · {cycleRange(cycle, today)}
            </span>
          </div>
          <Button
            ref={renameButton}
            variant="text"
            size="small"
            aria-label={`Rename ${cycleLabel(cycle)}`}
            aria-disabled={online ? undefined : true}
            onClick={() => {
              if (online) setEditing(true);
              else toast(needsConnection);
            }}
          >
            Rename
          </Button>
        </>
      )}
    </li>
  );
}

/**
 * The name of a cycle, edited in its row: `Enter` saves, `Esc` cancels. An empty field takes the name off, so the
 * cycle reads "Cycle {number}" again (`name: null`; the server refuses an empty string).
 */
function CycleNameForm({ cycle, onDone }: { cycle: SyncRow<'cycle'>; onDone: () => void }) {
  const engine = useSyncEngine();
  const [value, setValue] = useState(cycle.name ?? '');
  const [problem, setProblem] = useState<string>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => input.current?.focus(), []);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending.current || !engine) return;
    const trimmed = value.trim();
    const next = trimmed === '' ? null : trimmed;
    if (next !== null && nameProblem(next)) {
      setProblem(nameProblem(next) === 'too-long' ? 'Use 80 characters or fewer.' : "This name can't be used.");
      input.current?.focus();
      return;
    }
    if (next === cycle.name) return onDone();
    sending.current = true;
    setPending(true);
    const outcome: CycleSettingsOutcome = await renameCycle(engine, cycle.id, next);
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'applied') {
      toast(next === null ? 'Cycle name removed' : 'Cycle renamed');
      onDone();
    } else {
      setProblem(cycleFailureText(outcome, 'name') ?? undefined);
      input.current?.focus();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onDone();
  };

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex min-w-0 flex-1 flex-wrap items-center gap-8">
      <TextInput
        ref={input}
        aria-label={`Name of Cycle ${cycle.number}`}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
        placeholder={`Cycle ${cycle.number}`}
        autoComplete="off"
        value={value}
        readOnly={pending}
        onChange={(event) => {
          setValue(event.target.value);
          setProblem(undefined);
        }}
        onKeyDown={onKeyDown}
        className="min-w-160 flex-1"
      />
      <Button type="submit" variant="primary" size="small" aria-disabled={pending || undefined}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" variant="text" size="small" onClick={onDone}>
        Cancel
      </Button>
      <p id={errorId} role="alert" className="w-full text-small text-danger-text empty:hidden">
        {problem}
      </p>
    </form>
  );
}
