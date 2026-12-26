'use client';

import { IconChevronDown } from '@tabler/icons-react';
import { type EstimateScale, estimateScaleSchema } from '@thrustq/shared';
import { useId, useRef, useState } from 'react';
import { scaleValuesText } from '../lib/issue/estimate';
import { setEstimateScale } from '../lib/issue/estimate-settings';
import { useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { Button } from './button';
import { Picker } from './picker';
import { SettingRow } from './setting-row';
import { settingsSection } from './settings-layout';

export const SCALE_NAMES: Readonly<Record<EstimateScale, string>> = {
  none: 'No estimates',
  exponential: 'Exponential',
  fibonacci: 'Fibonacci',
  linear: 'Linear',
  tshirt: 'T-shirt sizes',
};

const SCALE_ITEMS = estimateScaleSchema.options.map((scale) => ({
  value: scale,
  label: scale === 'none' ? SCALE_NAMES.none : `${SCALE_NAMES[scale]}: ${scaleValuesText(scale)}`,
}));

/**
 * The Estimates section of team settings (#702, docs/product/estimates.md): which scale the team sizes its issues on,
 * or none. Owners only, as the page around it. A change is one online `team.set_estimate_scale`, handled as the cycle
 * settings are: offline the control is disabled with "Needs a connection", and the value just sent shows until the pull
 * brings the team row.
 */
export function TeamEstimateSettings({ teamId }: { teamId: string }) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const team = useRow('team', teamId);
  /** What was sent and applied, until the pull brings news of the stored scale. */
  const [sent, setSent] = useState<{ scale: EstimateScale; replaces: EstimateScale } | null>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string>();
  const headingId = useId();
  const noteId = useId();

  if (sent && team && team.estimate_scale !== sent.replaces) setSent(null);
  if (!team) return null;

  const scale = sent?.scale ?? team.estimate_scale;
  const inert = pending || !online;

  const change = async (next: EstimateScale) => {
    if (sending.current || !engine) return;
    sending.current = true;
    setPending(true);
    setError(undefined);
    const outcome = await setEstimateScale(engine, teamId, next);
    sending.current = false;
    setPending(false);
    if (outcome.applied) {
      setSent({ scale: next, replaces: team.estimate_scale });
      toast(next === 'none' ? 'Estimates turned off' : 'Estimate scale changed');
    } else {
      setError(outcome.problem ?? undefined);
    }
  };

  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <div className="-mb-4 flex items-center">
        <h2 id={headingId} className="text-section text-text-primary">
          Estimates
        </h2>
      </div>
      <p className="text-body text-text-secondary">
        Size issues on a scale of your choice. Changing the scale or turning estimates off keeps the ones already set.
      </p>
      <SettingRow label="Scale">
        <Picker
          label="Estimate scale"
          placeholder="Find a scale…"
          items={SCALE_ITEMS}
          value={scale}
          onValueChange={(value) => {
            const picked = estimateScaleSchema.safeParse(value);
            if (picked.success && !inert && picked.data !== scale) void change(picked.data);
          }}
          disabled={inert}
          trigger={
            <Button
              variant="text"
              className="-mr-8"
              aria-label={`Estimate scale: ${SCALE_NAMES[scale]}`}
              aria-describedby={online ? undefined : noteId}
              aria-disabled={inert || undefined}
            >
              {SCALE_NAMES[scale]}
              <IconChevronDown aria-hidden size={14} />
            </Button>
          }
        />
      </SettingRow>
      {!online && (
        <p id={noteId} className="text-small text-text-tertiary">
          {needsConnection}
        </p>
      )}
      {error && (
        <p role="alert" className="text-small text-danger-text">
          {error}
        </p>
      )}
    </section>
  );
}
