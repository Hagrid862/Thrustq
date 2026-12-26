'use client';

import { useId, useRef } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { settingsSection } from './settings-layout';
import { useLeaveWorkspace } from './use-leave-workspace';

/**
 * "Leave workspace" (#700) on the Profile page: every member's, since leaving is about their own account. Off for the only
 * owner and without a connection, with the reason beside it; the button stays focusable. It asks before it leaves.
 */
export function LeaveWorkspaceSection() {
  const button = useRef<HTMLButtonElement>(null);
  const { start, disabled, dialog } = useLeaveWorkspace(button);
  const headingId = useId();
  const noteId = useId();
  return (
    <section aria-labelledby={headingId} className={cx(settingsSection, 'items-start')}>
      <div className="flex flex-col gap-8">
        <h3 id={headingId} className="m-0 text-section text-text-primary">
          Leave workspace
        </h3>
        <p className="m-0 max-w-480 text-body text-text-secondary">
          You lose access to its teams, projects and issues. An owner can invite you again.
        </p>
      </div>
      <Button
        ref={button}
        type="button"
        variant="secondary"
        // Destructive, so its words are red; it opens a question first.
        className="text-danger-text!"
        aria-haspopup="dialog"
        aria-disabled={disabled !== undefined || undefined}
        aria-describedby={disabled ? noteId : undefined}
        onClick={() => {
          if (!disabled) start();
        }}
      >
        Leave workspace…
      </Button>
      {disabled && (
        <p id={noteId} className="m-0 text-small text-text-tertiary">
          {disabled}
        </p>
      )}
      {dialog}
    </section>
  );
}
