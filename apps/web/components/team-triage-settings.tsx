'use client';

import { IconChevronDown } from '@tabler/icons-react';
import { slaHoursOf } from '@thrustq/shared';
import { useId, useRef, useState } from 'react';
import { useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import {
  HOUR_ITEMS,
  hoursLabel,
  type RuledPriority,
  type SlaRulesChange,
  setSlaRules,
  setTriage,
} from '../lib/team/triage-settings';
import { Button } from './button';
import { Picker } from './picker';
import { priorityNames } from './priority-icon';
import { SettingRow } from './setting-row';
import { settingsSection } from './settings-layout';
import { Toggle } from './toggle';

const PRIORITIES: readonly RuledPriority[] = ['urgent', 'high', 'medium', 'low'];

/**
 * The "Triage and SLA" section of team settings (#708, docs/product/triage.md): the triage queue, off until an owner or admin
 * turns it on, and the SLA of each priority. Each change is one online mutation, so offline the controls are disabled
 * with "Needs a connection", and the values shown are the ones the pull has brought.
 */
export function TeamTriageSettings({ teamId }: { teamId: string }) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const team = useRow('team', teamId);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  if (!team) return null;
  const inert = pending || !online;

  const change = async (request: () => Promise<string | null>) => {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError(null);
    const problem = await request();
    sending.current = false;
    setPending(false);
    setError(problem);
  };

  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <div className="-mb-4 flex items-center">
        <h2 id={headingId} className="text-section text-text-primary">
          Triage and SLA
        </h2>
      </div>
      <Toggle
        label="Triage queue"
        description="Issues from people outside the team and from integrations wait there until someone accepts them."
        checked={team.triage_enabled}
        disabled={inert}
        onChange={(event) => {
          const enabled = event.target.checked;
          if (engine) void change(() => setTriage(engine, teamId, enabled));
        }}
      />
      <p className="text-body text-text-secondary">
        SLA: how long an issue may take, by its priority. It applies to issues created or changed from now on.
      </p>
      {PRIORITIES.map((priority) => {
        const hours = slaHoursOf(team, priority);
        const name = `${priorityNames[priority]} SLA`;
        return (
          <SettingRow key={priority} label={priorityNames[priority]}>
            <Picker
              label={name}
              placeholder="Find a time…"
              items={HOUR_ITEMS}
              value={String(hours ?? 'off')}
              onValueChange={(value) => {
                const next = value === 'off' ? null : Number(value);
                if (value === null || inert || next === hours || !engine) return;
                void change(() => setSlaRules(engine, teamId, { [priority]: next } as SlaRulesChange));
              }}
              disabled={inert}
              trigger={
                <Button
                  variant="text"
                  aria-label={`${name}: ${hoursLabel(hours)}`}
                  aria-disabled={inert || undefined}
                  className="-mr-8"
                >
                  {hoursLabel(hours)}
                  <IconChevronDown aria-hidden size={14} />
                </Button>
              }
            />
          </SettingRow>
        );
      })}
      {!online && <p className="text-small text-text-tertiary">{needsConnection}</p>}
      {error && (
        <p role="alert" className="text-small text-danger-text">
          {error}
        </p>
      )}
    </section>
  );
}
