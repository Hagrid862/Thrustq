'use client';

import { IconChevronDown } from '@tabler/icons-react';
import type { SyncRow, TeamAccess } from '@thrustq/shared';
import { useId, useRef, useState } from 'react';
import { selectVisibleTeams, useQuery, useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { changeTeamAccess, TEAM_ACCESS_HINT, type TeamAccessChange } from '../lib/team/access';
import { toast } from '../lib/toast';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Picker } from './picker';
import { SegmentedControl } from './segmented-control';
import { SettingRow, SettingsMessage, SettingsSection } from './settings-section';

const NO_PARENT = 'none';

/**
 * The Access section of team settings (#715): whether the team is private or public, and the team it is a sub-team of,
 * one level only. Owners and admins only, as the page around it. Each change is one online mutation; a change of access
 * asks first, because it changes who sees the team. The value shown is the one the pull has brought.
 */
export function TeamAccessSettings({ teamId }: { teamId: string }) {
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? '';
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const team = useRow('team', teamId);
  const teams = useQuery(`team-parents:${userId}`, (query) => selectVisibleTeams(query, userId));
  const [asked, setAsked] = useState<TeamAccess | null>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const dialog = useKeptDialog(asked);
  const access = dialog.target;

  if (!team) return null;

  const parent = teams.find((other) => other.id === team.parent_id);
  const hasSubTeams = teams.some((other) => other.parent_id === teamId);
  const candidates = teams.filter((other) => other.id !== teamId && other.parent_id === null);
  const inert = pending || unavailable !== undefined;
  const privateParent = parent?.access === 'private';

  const change = async (next: TeamAccessChange, done: string) => {
    if (sending.current || !engine) return;
    sending.current = true;
    setPending(true);
    setError(null);
    const problem = await changeTeamAccess(engine, teamId, next);
    sending.current = false;
    setPending(false);
    if (problem) setError(problem);
    else toast(done);
  };

  return (
    <SettingsSection title="Access" headingId={headingId}>
      <div className="flex flex-col gap-1.5">
        <SegmentedControl
          label="Team access"
          options={[
            { value: 'private', label: 'Private', disabled: inert },
            { value: 'public', label: 'Public', disabled: inert || privateParent },
          ]}
          value={team.access}
          onValueChange={(next) => next !== team.access && setAsked(next)}
          className="self-start bg-surface-panel"
        />
        <p className="text-small text-text-tertiary">
          {TEAM_ACCESS_HINT[team.access]}
          {privateParent && ' A sub-team of a private team is private.'}
        </p>
      </div>
      <ParentPicker
        team={team}
        parent={parent}
        candidates={candidates}
        disabled={inert || (hasSubTeams && team.parent_id === null)}
        onChange={(parentId) =>
          void change(
            { name: 'team.set_parent', parentId },
            parentId === null ? `${team.name} is no longer a sub-team.` : `${team.name} is now a sub-team.`,
          )
        }
      />
      <SettingsMessage>{hasSubTeams && 'A team with sub-teams can’t be a sub-team.'}</SettingsMessage>
      <SettingsMessage>{unavailable}</SettingsMessage>
      <SettingsMessage role="alert" tone="danger">
        {error}
      </SettingsMessage>
      <ConfirmDialog
        tone={access === 'private' ? 'danger' : 'default'}
        open={dialog.open}
        onOpenChange={(open) => !open && setAsked(null)}
        title={`Make ${team.name} ${access}?`}
        confirmLabel={`Make ${access}`}
        unavailable={unavailable}
        onConfirm={async () => {
          if (access) await change({ name: 'team.set_access', access }, `${team.name} is now ${access}.`);
          setAsked(null);
        }}
      >
        {access === 'private'
          ? 'People who aren’t members lose access to the team and its projects, and its issues are unassigned from them.'
          : 'Everyone in the workspace except guests will see the team and its public projects, and can join it.'}
      </ConfirmDialog>
    </SettingsSection>
  );
}

function ParentPicker({
  team,
  parent,
  candidates,
  disabled,
  onChange,
}: {
  team: SyncRow<'team'>;
  parent: SyncRow<'team'> | undefined;
  candidates: readonly SyncRow<'team'>[];
  disabled: boolean;
  onChange: (parentId: string | null) => void;
}) {
  // The parent's row is missing for someone who can't see it: the team still says it has one.
  const label = team.parent_id === null ? 'No parent team' : (parent?.name ?? 'A team you can’t see');
  return (
    <SettingRow name="Parent team">
      <Picker
        label="Parent team"
        placeholder="Find a team…"
        items={[
          { value: NO_PARENT, label: 'No parent team' },
          ...candidates.map((other) => ({ value: other.id, label: other.name })),
        ]}
        value={team.parent_id ?? NO_PARENT}
        onValueChange={(value) => {
          const next = value === NO_PARENT ? null : value;
          if (value === null || disabled || next === team.parent_id) return;
          onChange(next);
        }}
        disabled={disabled}
        trigger={
          <Button aria-label={`Parent team: ${label}`} aria-disabled={disabled || undefined}>
            {label}
            <IconChevronDown aria-hidden size={14} />
          </Button>
        }
      />
    </SettingRow>
  );
}
