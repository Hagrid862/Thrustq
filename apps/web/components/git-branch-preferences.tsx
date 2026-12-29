'use client';

import { useId, useSyncExternalStore } from 'react';
import { type BranchCopyAction, branchCopyDoes, setBranchCopyDoes, subscribeToBranchCopy } from '../lib/git/preference';
import { SettingsSection } from './settings-section';
import { Toggle } from './toggle';

const CHOICES: readonly { action: BranchCopyAction; label: string; description: string }[] = [
  {
    action: 'start',
    label: 'Move to In Progress',
    description: 'An issue in Backlog or To Do moves to In Progress when you copy its branch name.',
  },
  {
    action: 'assign',
    label: 'Assign to me',
    description: 'The issue is assigned to you when you copy its branch name.',
  },
];

/** What "Copy git branch name" does besides copying (#693), on the Profile page. Kept in this browser. */
export function GitBranchPreferences() {
  const headingId = useId();
  return (
    <SettingsSection title="Copy git branch name" headingId={headingId} description="These apply in this browser only.">
      {CHOICES.map((choice) => (
        <Choice key={choice.action} {...choice} />
      ))}
    </SettingsSection>
  );
}

function Choice({ action, label, description }: (typeof CHOICES)[number]) {
  const checked = useSyncExternalStore(
    subscribeToBranchCopy,
    () => branchCopyDoes(action),
    () => false,
  );
  return (
    <Toggle
      label={label}
      description={description}
      checked={checked}
      onChange={(event) => setBranchCopyDoes(action, event.currentTarget.checked)}
    />
  );
}
