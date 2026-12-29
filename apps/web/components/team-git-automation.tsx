'use client';

import { IconChevronDown } from '@tabler/icons-react';
import {
  GIT_BRANCH_RULES_MAX,
  type GitAutomation,
  type GitAutomationEvent,
  type GitBranchRule,
  type GitStatusRule,
  gitAutomationEvents,
  gitAutomationSchema,
} from '@thrustq/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { githubTrouble, readGitAutomation, saveGitAutomation } from '../lib/git/github';
import { useListMotion } from '../lib/list/use-list-motion';
import { useConnectionGuard } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Button } from './button';
import { Picker } from './picker';
import { arrival, SettingRow, SettingsMessage, SettingsSection } from './settings-section';
import { statusNames } from './status-icon';
import { TextInput } from './text-input';

const EVENT_LABELS: Record<GitAutomationEvent, string> = {
  draft: 'Draft opened',
  open: 'Opened or ready',
  review: 'Review requested',
  merged: 'Merged',
};

/** A branch rule's "keep the team's rule" (`null`). */
const TEAM = 'team';

const STATUS_ITEMS = [
  { value: 'none', label: 'No change' },
  ...Object.entries(statusNames).map(([value, label]) => ({ value, label })),
];
const RULE_ITEMS = [{ value: TEAM, label: 'Team’s rule' }, ...STATUS_ITEMS];

/** A rule being edited: the key keeps its row through a removal above it. */
type Draft = GitBranchRule & { key: number };

let lastKey = 0;
const drafted = (rule: GitBranchRule): Draft => ({ ...rule, key: ++lastKey });

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready' };

/**
 * The "Pull request automations" section of team settings (#693, docs/guides/github.md): the status an issue gets at each
 * moment of its pull request, and rules for the branch merged into. Owners only, as the page around it. A plain endpoint,
 * so it loads and saves with a connection.
 */
export function TeamGitAutomation({ teamId }: { teamId: string }) {
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [rules, setRules] = useState<Omit<GitAutomation, 'branchRules'> | null>(null);
  const [branches, setBranches] = useState<Draft[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const headingId = useId();
  const list = useRef<HTMLDivElement>(null);
  const ids = state.status === 'ready' ? branches.map((rule) => String(rule.key)) : null;
  useListMotion(list, ids);
  const rows = useFocusAfterRemoval(ids);
  // Read once, when there is a connection: reading it again would drop what was typed.
  const unread = state.status !== 'ready' && online;

  useEffect(() => {
    if (!unread) return;
    const controller = new AbortController();
    // `attempt` re-runs it after "Try again".
    void attempt;
    readGitAutomation(teamId, controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      if (!answer.ok) {
        setState({ status: 'failed' });
        return;
      }
      const { branchRules, ...base } = answer.value;
      setRules(base);
      setBranches(branchRules.map(drafted));
      setState({ status: 'ready' });
    });
    return () => controller.abort();
  }, [teamId, attempt, unread]);

  const change = (key: number, patch: Partial<GitBranchRule>) => {
    setBranches((current) => current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)));
    setError(undefined);
  };

  const save = async () => {
    if (pending || !rules) return;
    const parsed = gitAutomationSchema.safeParse({
      ...rules,
      branchRules: branches.map(({ key: _, ...rule }) => rule),
    });
    if (!parsed.success) {
      setError('Give each branch rule a branch, and list each branch once.');
      return;
    }
    setPending(true);
    setError(undefined);
    const answer = await saveGitAutomation(teamId, parsed.data);
    setPending(false);
    if (answer.ok) toast('Automations saved');
    else setError(githubTrouble(answer, 'save the automations'));
  };

  return (
    <SettingsSection
      title="Pull request automations"
      headingId={headingId}
      headingRef={rows.headingRef}
      description="The status an issue gets when its GitHub pull request reaches a step. With several pull requests it moves when the last one gets there."
    >
      {state.status === 'loading' && (
        <p className="m-0 text-small text-text-tertiary">{online ? 'Loading…' : needsConnection}</p>
      )}
      {state.status === 'failed' && (
        <p className={cx(arrival, 'm-0 text-small text-text-secondary')}>
          Couldn’t load the automations.{' '}
          <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
            Try again
          </Button>
        </p>
      )}
      {state.status === 'ready' && rules && (
        <div className={cx(arrival, 'flex flex-col gap-3')}>
          <div className="flex flex-col gap-1">
            {gitAutomationEvents.map((event) => (
              <RulePicker
                key={event}
                label={EVENT_LABELS[event]}
                items={STATUS_ITEMS}
                value={rules[event]}
                onChange={(value) => setRules({ ...rules, [event]: value as GitStatusRule })}
              />
            ))}
          </div>
          {/* The gap is each rule's own, so the box is nothing while there are none. */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: it only notes which rule had the focus. */}
          <div ref={list} onFocus={rows.onFocus} onBlur={rows.onBlur} className="relative -mt-3 flex flex-col">
            {branches.map((rule, index) => (
              <fieldset
                key={rule.key}
                data-row={rule.key}
                data-motion-key={rule.key}
                className="m-0 min-w-0 border-0 p-0 pt-3"
              >
                <legend className="sr-only">Branch rule {index + 1}</legend>
                <div className="flex flex-col gap-2 rounded-md bg-surface-panel p-3 forced-colors:border">
                  <span aria-hidden className="text-small-medium text-text-secondary">
                    Branch rule {index + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <TextInput
                      aria-label={`Branch of rule ${index + 1}`}
                      placeholder="main or release/*"
                      autoComplete="off"
                      spellCheck={false}
                      value={rule.pattern}
                      onChange={(event) => change(rule.key, { pattern: event.target.value })}
                      className="min-w-0 max-w-80 flex-1"
                    />
                    <Button
                      type="button"
                      variant="danger-text"
                      size="small"
                      aria-label={`Remove branch rule ${index + 1}`}
                      onClick={() => setBranches((current) => current.filter((other) => other.key !== rule.key))}
                    >
                      Remove
                    </Button>
                  </div>
                  <div className="flex flex-col gap-1">
                    {gitAutomationEvents.map((event) => (
                      <RulePicker
                        key={event}
                        label={EVENT_LABELS[event]}
                        name={`${EVENT_LABELS[event]}, branch rule ${index + 1}`}
                        items={RULE_ITEMS}
                        value={rule[event] ?? TEAM}
                        onChange={(value) =>
                          change(rule.key, { [event]: value === TEAM ? null : (value as GitStatusRule) })
                        }
                      />
                    ))}
                  </div>
                </div>
              </fieldset>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {branches.length < GIT_BRANCH_RULES_MAX && (
              <Button
                type="button"
                variant="text"
                size="small"
                onClick={() =>
                  setBranches((current) => [
                    ...current,
                    drafted({ pattern: '', draft: null, open: null, review: null, merged: null }),
                  ])
                }
              >
                Add branch rule
              </Button>
            )}
            <Button
              type="button"
              size="small"
              aria-disabled={pending || !online || undefined}
              onClick={() => {
                if (online) void save();
              }}
            >
              {pending ? 'Saving…' : 'Save automations'}
            </Button>
          </div>
          <SettingsMessage>{!online && needsConnection}</SettingsMessage>
          <SettingsMessage role="alert" tone="danger">
            {error}
          </SettingsMessage>
        </div>
      )}
    </SettingsSection>
  );
}

function RulePicker({
  label,
  name = label,
  items,
  value,
  onChange,
}: {
  label: string;
  /** The accessible name, where the label alone repeats. */
  name?: string;
  items: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const chosen = items.find((item) => item.value === value)?.label ?? value;
  return (
    <SettingRow name={label}>
      <Picker
        label={name}
        placeholder="Find a status…"
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
        trigger={
          <Button variant="secondary" size="small" aria-label={`${name}: ${chosen}`}>
            {chosen}
            <IconChevronDown aria-hidden size={14} />
          </Button>
        }
      />
    </SettingRow>
  );
}
