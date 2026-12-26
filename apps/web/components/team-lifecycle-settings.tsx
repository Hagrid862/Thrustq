'use client';

import { IconChevronDown } from '@tabler/icons-react';
import { useId, useRef, useState } from 'react';
import { useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { type LifecycleChange, MONTH_ITEMS, monthsLabel, setLifecycleSettings } from '../lib/team/lifecycle-settings';
import { Button } from './button';
import { Picker } from './picker';
import { SettingRow } from './setting-row';
import { settingsSection } from './settings-layout';

const ROWS = [
  {
    field: 'auto_close_months',
    name: 'Auto-close',
    hint: 'Cancels an open issue that nobody has touched for this long.',
  },
  {
    field: 'auto_archive_months',
    name: 'Auto-archive',
    hint: 'Archives a done or canceled issue that nobody has touched for this long.',
  },
] as const;

/**
 * The "Old issues" section of team settings (#697, docs/product/issue-lifecycle.md): auto-close and auto-archive, both off
 * until an owner turns them on. Each change is one online `team.set_lifecycle_settings`, so offline the pickers are
 * disabled with "Needs a connection", and the value shown is the one the pull has brought.
 */
export function TeamLifecycleSettings({ teamId }: { teamId: string }) {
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

  const change = async (values: LifecycleChange) => {
    if (sending.current || !engine) return;
    sending.current = true;
    setPending(true);
    setError(null);
    const problem = await setLifecycleSettings(engine, teamId, values);
    sending.current = false;
    setPending(false);
    setError(problem);
  };

  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <div className="-mb-4 flex items-center">
        <h2 id={headingId} className="text-section text-text-primary">
          Old issues
        </h2>
      </div>
      {ROWS.map(({ field, name, hint }) => {
        const months = team[field] ?? null;
        return (
          <SettingRow key={field} label={name} hint={hint}>
            <Picker
              label={name}
              placeholder="Find a period…"
              items={MONTH_ITEMS}
              value={String(months ?? 'off')}
              onValueChange={(value) => {
                const next = value === 'off' ? null : Number(value);
                if (value === null || inert || next === months) return;
                void change({ [field]: next } as LifecycleChange);
              }}
              disabled={inert}
              trigger={
                <Button
                  variant="text"
                  aria-label={`${name}: ${monthsLabel(months)}`}
                  aria-disabled={inert || undefined}
                  className="-mr-8 shrink-0"
                >
                  {monthsLabel(months)}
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
