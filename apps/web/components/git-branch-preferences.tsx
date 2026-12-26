'use client';

import { useId, useSyncExternalStore } from 'react';
import { cx } from '../lib/cx';
import { type BranchCopyAction, branchCopyDoes, setBranchCopyDoes, subscribeToBranchCopy } from '../lib/git/preference';
import { sectionHeading } from './section-heading';
import { settingsSection } from './settings-layout';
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
    <section aria-labelledby={headingId} className={settingsSection}>
      <h2 id={headingId} className={cx(sectionHeading, '-mb-4')}>
        Copy git branch name
      </h2>
      <p className="m-0 text-body text-text-secondary">These apply in this browser only.</p>
      {CHOICES.map((choice) => (
        <Choice key={choice.action} {...choice} />
      ))}
    </section>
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
