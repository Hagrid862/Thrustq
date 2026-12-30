'use client';

import { IconChevronDown } from '@tabler/icons-react';
import {
  CYCLE_COOLDOWN_WEEKS_MAX,
  CYCLE_DATES_MAX_DAYS_AHEAD,
  CYCLE_LENGTH_WEEKS_MAX,
  CYCLE_LENGTH_WEEKS_MIN,
  CYCLE_MAX_DAYS,
  cycleLabel,
  daysBetween,
  type SyncRow,
} from '@thrustq/shared';
import {
  type FormEvent,
  type KeyboardEvent,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { cx } from '../lib/cx';
import { cycleRange, cycleStage, liveCycles, todayOf, WEEKDAY_NAMES } from '../lib/cycle/cycles';
import {
  type CycleOptionsChange,
  type CycleSettingsChange,
  type CycleSettingsOutcome,
  cycleFailureText,
  endCycle,
  renameCycle,
  setCycleDates,
  setCycleOptions,
  setCycleSettings,
} from '../lib/cycle/settings';
import { useNow } from '../lib/issue/use-now';
import { useListMotion } from '../lib/list/use-list-motion';
import { useCyclesOf, useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { nameProblem } from '../lib/workspace/rename-workspace';
import { Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { DateInput, fromDay, toDay } from './date-input';
import { Picker } from './picker';
import { arrival, SettingRow, SettingsMessage, SettingsSection, settingsRow } from './settings-section';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

const weeksLabel = (weeks: number) => (weeks === 1 ? '1 week' : `${weeks} weeks`);
const LENGTH_ITEMS = Array.from({ length: CYCLE_LENGTH_WEEKS_MAX - CYCLE_LENGTH_WEEKS_MIN + 1 }, (_, index) => {
  const weeks = CYCLE_LENGTH_WEEKS_MIN + index;
  return { value: String(weeks), label: weeksLabel(weeks) };
});
const COOLDOWN_ITEMS = Array.from({ length: CYCLE_COOLDOWN_WEEKS_MAX + 1 }, (_, weeks) => ({
  value: String(weeks),
  label: weeks === 0 ? 'None' : weeksLabel(weeks),
}));
const WEEKDAY_ITEMS = WEEKDAY_NAMES.map((name, index) => ({ value: String(index), label: name }));

/** The cycle settings of a team as one string: it changes when a pull brings a new value of any of them. */
const settingsKey = (team: SyncRow<'team'>) =>
  [
    team.cycles_enabled,
    team.cycle_length_weeks,
    team.cycle_start_weekday,
    team.cycle_cooldown_weeks,
    team.cycle_auto_add,
  ].join(':');

type Sent = CycleSettingsChange & CycleOptionsChange;

/** The cycle whose early end is being confirmed. */
type Ending = { id: string; label: string; returnFocus: RefObject<HTMLElement | null> };

/**
 * The Cycles section of team settings (#426, #705, docs/product/cycles.md): on or off, the length (1 to 8 weeks), the
 * day a cycle starts on, the cooldown, auto-add, and the list of the running and upcoming cycles, where one is renamed,
 * ended early or given new dates. Owners only: the page around it already shows Not found to anyone else. Every change
 * is one online mutation (`team.set_cycle_settings` or `team.set_cycle_options`, ADR 0002), so offline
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
  const [sent, setSent] = useState<{ values: Sent; replaces: string } | null>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string>();
  const headingId = useId();
  const noteId = useId();
  const [ending, setEnding] = useState<Ending | null>(null);
  const dialog = useKeptDialog(ending);
  const list = useRef<HTMLUListElement>(null);
  useListMotion(
    list,
    live.map((cycle) => cycle.id),
  );

  // The stored settings changed since the send: the pull brought ours, or another owner's. Either way it takes over.
  if (sent && team && settingsKey(team) !== sent.replaces) setSent(null);
  if (!team) return null;

  const enabled = sent?.values.cycles_enabled ?? team.cycles_enabled;
  const lengthWeeks = sent?.values.cycle_length_weeks ?? team.cycle_length_weeks;
  const startWeekday = sent?.values.cycle_start_weekday ?? team.cycle_start_weekday;
  const cooldown = sent?.values.cooldown_weeks ?? team.cycle_cooldown_weeks;
  const autoAdd = sent?.values.auto_add ?? team.cycle_auto_add;
  const inert = pending || !online;

  const send = async (values: Sent, mutate: () => Promise<CycleSettingsOutcome>) => {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError(undefined);
    const outcome = await mutate();
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'applied') {
      setSent((current) => ({ values: { ...current?.values, ...values }, replaces: settingsKey(team) }));
      if (values.cycles_enabled !== undefined) toast(values.cycles_enabled ? 'Cycles turned on' : 'Cycles turned off');
    } else {
      setError(cycleFailureText(outcome, 'settings') ?? undefined);
    }
  };
  const change = (values: CycleSettingsChange) => {
    if (engine) void send(values, () => setCycleSettings(engine, teamId, values));
  };
  const changeOptions = (values: CycleOptionsChange) => {
    if (engine) void send(values, () => setCycleOptions(engine, teamId, values));
  };
  const end = async ({ id, label }: Ending) => {
    if (!engine) return;
    const outcome = await endCycle(engine, id);
    const text = outcome.kind === 'applied' ? `${label} ended` : cycleFailureText(outcome, 'end');
    if (text) toast(text);
  };
  const target = dialog.target;

  return (
    <SettingsSection title="Cycles" headingId={headingId}>
      <Toggle
        label="Use cycles"
        description="A cycle is a stretch of whole weeks in which the team plans its work. Turning them off keeps the running cycle and the past ones."
        checked={enabled}
        aria-disabled={inert || undefined}
        aria-describedby={online ? undefined : noteId}
        onCheckedChange={(next) => {
          if (!inert) change({ cycles_enabled: next });
        }}
      />
      <div className="flex flex-col gap-1">
        <SettingPicker
          caption="Length"
          label="Cycle length"
          placeholder="Find a length…"
          items={LENGTH_ITEMS}
          value={lengthWeeks}
          inert={inert}
          onChange={(weeks) => change({ cycle_length_weeks: weeks })}
        />
        <SettingPicker
          caption="Starts on"
          label="Start day"
          placeholder="Find a day…"
          items={WEEKDAY_ITEMS}
          value={startWeekday}
          inert={inert}
          onChange={(day) => change({ cycle_start_weekday: day })}
        />
        <SettingPicker
          caption="Cooldown"
          label="Cooldown"
          placeholder="Find a length…"
          items={COOLDOWN_ITEMS}
          value={cooldown}
          inert={inert}
          onChange={(weeks) => changeOptions({ cooldown_weeks: weeks })}
        />
      </div>
      <Toggle
        label="Add started issues to the current cycle"
        description="An issue with no cycle joins the running one when it moves to In progress or In review."
        checked={autoAdd}
        aria-disabled={inert || undefined}
        aria-describedby={online ? undefined : noteId}
        onCheckedChange={(next) => {
          if (!inert) changeOptions({ auto_add: next });
        }}
      />
      <SettingsMessage id={noteId}>{!online && needsConnection}</SettingsMessage>
      {/* Only while there is something to say: the page also holds the rename form's own alert. */}
      <SettingsMessage role="alert" tone="danger">
        {error}
      </SettingsMessage>
      <Fold outer="-mt-3 -mx-2" className="pt-3">
        {live.length > 0 ? (
          <ul ref={list} aria-label="Current and upcoming cycles" className="relative m-0 flex list-none flex-col p-0">
            {live.map((cycle) => (
              <CycleListRow
                key={cycle.id}
                cycle={cycle}
                today={today}
                online={online}
                enabled={enabled}
                onEnd={setEnding}
              />
            ))}
          </ul>
        ) : null}
      </Fold>
      <ConfirmDialog
        title={`End ${target?.label} now?`}
        confirmLabel="End cycle"
        tone="danger"
        open={dialog.open}
        onOpenChange={(open) => {
          if (!open) setEnding(null);
        }}
        returnFocus={target?.returnFocus}
        unavailable={online ? undefined : needsConnection}
        onConfirm={() => (target ? end(target) : undefined)}
      >
        Yesterday becomes its last day. Issues that are not done or canceled move to the next cycle.
      </ConfirmDialog>
    </SettingsSection>
  );
}

/** One setting of a list of values, with its name beside it. The button says both to a screen reader. */
function SettingPicker({
  caption,
  label,
  placeholder,
  items,
  value,
  inert,
  onChange,
}: {
  caption: string;
  label: string;
  placeholder: string;
  items: readonly { value: string; label: string }[];
  value: number;
  inert: boolean;
  onChange: (value: number) => void;
}) {
  const shown = items.find((item) => item.value === String(value))?.label ?? String(value);
  return (
    <SettingRow name={caption}>
      <Picker
        label={label}
        placeholder={placeholder}
        items={items}
        value={String(value)}
        onValueChange={(next) => {
          if (next !== null && !inert && Number(next) !== value) onChange(Number(next));
        }}
        disabled={inert}
        trigger={
          <Button aria-label={`${label}: ${shown}`} aria-disabled={inert || undefined}>
            {shown}
            <IconChevronDown aria-hidden size={14} />
          </Button>
        }
      />
    </SettingRow>
  );
}

function CycleListRow({
  cycle,
  today,
  online,
  enabled,
  onEnd,
}: {
  cycle: SyncRow<'cycle'>;
  today: string;
  online: boolean;
  /** Cycles are on. Off, the server takes no new dates and no early end. */
  enabled: boolean;
  onEnd: (ending: Ending) => void;
}) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const [editing, setEditing] = useState<'name' | 'dates' | null>(null);
  const endButton = useRef<HTMLButtonElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const datesButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<'name' | 'dates' | null>(null);
  const current = cycleStage(cycle, today) === 'current';
  const label = cycleLabel(cycle);

  const close = () => {
    returnFocus.current = editing;
    setEditing(null);
  };

  // The button is back only once the row is drawn again, and no timer or frame is sure to come after that.
  useEffect(() => {
    if (editing || !returnFocus.current) return;
    (returnFocus.current === 'name' ? renameButton : datesButton).current?.focus();
    returnFocus.current = null;
  }, [editing]);

  const unlessOffline = (run: () => void) => () => {
    if (online) run();
    else toast(needsConnection);
  };

  return (
    <li data-motion-key={cycle.id} className={cx(settingsRow, 'flex-wrap gap-y-1 py-1')}>
      {editing === 'name' && engine ? (
        <CycleNameForm cycle={cycle} onDone={close} />
      ) : editing === 'dates' && engine ? (
        <CycleDatesForm cycle={cycle} today={today} onDone={close} />
      ) : (
        <>
          <div className={cx(arrival, 'flex min-w-0 flex-1 flex-col')}>
            <span className="truncate text-body text-text-primary">{label}</span>
            <span className="text-small text-text-tertiary">
              {current ? 'Current' : 'Upcoming'} · {cycleRange(cycle, today)}
            </span>
          </div>
          <Button
            ref={renameButton}
            variant="text"
            size="small"
            aria-label={`Rename ${label}`}
            aria-disabled={online ? undefined : true}
            onClick={unlessOffline(() => setEditing('name'))}
          >
            Rename
          </Button>
          {!enabled ? null : current ? (
            // On its first day there is no day left to end it on.
            cycle.starts_on < today && (
              <Button
                ref={endButton}
                variant="text"
                size="small"
                aria-label={`End ${label}`}
                aria-haspopup="dialog"
                aria-disabled={online ? undefined : true}
                onClick={unlessOffline(() => onEnd({ id: cycle.id, label, returnFocus: endButton }))}
              >
                End
              </Button>
            )
          ) : (
            <Button
              ref={datesButton}
              variant="text"
              size="small"
              aria-label={`Edit dates of ${label}`}
              aria-disabled={online ? undefined : true}
              onClick={unlessOffline(() => setEditing('dates'))}
            >
              Edit dates
            </Button>
          )}
        </>
      )}
    </li>
  );
}

/** What is wrong with a pair of dates, before they are sent; the server checks the cycles around them. */
function datesProblem(startsOn: string, endsOn: string, today: string): string | null {
  if (!startsOn || !endsOn) return 'Enter both dates.';
  if (startsOn <= today) return 'The first day must be after today.';
  if (daysBetween(today, startsOn) > CYCLE_DATES_MAX_DAYS_AHEAD) return 'The first day is at most two years ahead.';
  if (endsOn < startsOn) return 'The last day is before the first.';
  return daysBetween(startsOn, endsOn) < CYCLE_MAX_DAYS ? null : 'A cycle is at most 8 weeks.';
}

/** The first and last day of an upcoming cycle, edited in its row: `Enter` saves, `Esc` cancels. */
function CycleDatesForm({ cycle, today, onDone }: { cycle: SyncRow<'cycle'>; today: string; onDone: () => void }) {
  const engine = useSyncEngine();
  const [startsOn, setStartsOn] = useState(cycle.starts_on);
  const [endsOn, setEndsOn] = useState(cycle.ends_on);
  const [problem, setProblem] = useState<string>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const first = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => first.current?.focus(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || !engine) return;
    const wrong = datesProblem(startsOn, endsOn, today);
    if (wrong) return setProblem(wrong);
    if (startsOn === cycle.starts_on && endsOn === cycle.ends_on) return onDone();
    sending.current = true;
    setPending(true);
    const outcome = await setCycleDates(engine, cycle.id, { starts_on: startsOn, ends_on: endsOn });
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'applied') {
      toast('Cycle dates changed');
      onDone();
    } else {
      setProblem(cycleFailureText(outcome, 'dates') ?? undefined);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return;
    // With a calendar open, `Esc` is the field's own.
    if (event.currentTarget.getAttribute('aria-expanded') === 'true') return;
    event.preventDefault();
    event.stopPropagation();
    onDone();
  };

  const field = (
    name: string,
    id: string,
    value: string,
    set: (value: string) => void,
    ref?: Ref<HTMLInputElement>,
  ) => (
    <div className="flex items-center gap-1.5">
      <label htmlFor={id} className="text-small text-text-secondary">
        {name}
      </label>
      <DateInput
        id={id}
        ref={ref}
        // No `min`: the field empties itself of a day it refuses, and the form could not say what is wrong with it.
        value={toDay(value || null)}
        readOnly={pending}
        aria-describedby={problem ? errorId : undefined}
        onValueChange={(day) => {
          set(day ? fromDay(day) : '');
          setProblem(undefined);
        }}
        onKeyDown={onKeyDown}
        className="w-52"
      />
    </div>
  );

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={`Dates of ${cycleLabel(cycle)}`}
      aria-busy={pending}
      className={cx(arrival, 'flex min-w-0 flex-1 flex-wrap items-center gap-2')}
    >
      {field('First day', `${errorId}-first`, startsOn, setStartsOn, first)}
      {field('Last day', `${errorId}-last`, endsOn, setEndsOn)}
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
    <form
      noValidate
      onSubmit={submit}
      aria-busy={pending}
      className={cx(arrival, 'flex min-w-0 flex-1 flex-wrap items-center gap-2')}
    >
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
        className="min-w-40 flex-1"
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
