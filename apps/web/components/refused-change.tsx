'use client';

import { IconCloudOff } from '@tabler/icons-react';
import { useState } from 'react';
import { REFUSED_TEXT } from '../lib/sync/connection-guard';
import type { RefusedChange } from '../lib/sync/refused';
import { contentId } from './app-shell';
import { Button } from './button';
import { Icon } from './icon';
import { useLazy } from './use-lazy';

/** The dialog and what it takes to put a change in words are not in a first load: they are seldom needed. */
const loadDialog = () => import('./refused-change-dialog').then((module) => module.RefusedChangeDialog);

export const GONE_TEXT = 'This change is no longer waiting to be sent.';

/** The line and its button are gone with the change: focus goes to the page, not to nowhere. */
const focusContent = () => document.getElementById(contentId)?.focus();

type LineProps = {
  change: RefusedChange;
  /** What the line says: the sync line's words, or a form's. */
  text?: string;
  textId?: string;
  className?: string;
  /** Where focus goes once the change is gone and its dialog with it. */
  focusAfter?: () => void;
};

/**
 * The sync line while the server refuses a change (#678): "Sync stopped. A change couldn’t be sent." with "Review
 * change", which opens what it is, the typed text to copy, and Discard. Sync stays stopped until the person discards.
 * A form that cannot be sent meanwhile shows it too, since a modal leaves the sync line out of reach.
 */
export function RefusedChangeLine({
  change,
  text = REFUSED_TEXT,
  textId,
  className = 'px-8',
  focusAfter = focusContent,
}: LineProps) {
  const [open, setOpen] = useState(false);
  const RefusedChangeDialog = useLazy(loadDialog, open);
  return (
    <div
      className={`flex min-h-sidebar-item min-w-0 flex-wrap items-center gap-x-8 gap-y-4 py-4 text-small text-text-secondary ${className}`}
    >
      <Icon as={IconCloudOff} className="shrink-0" />
      <p id={textId} className="min-w-0 flex-1 basis-160">
        {text}
      </p>
      <Button size="small" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Review change
      </Button>
      {/* Keyed: another change never takes over a dialog, or a confirmation, that is open. */}
      {open && RefusedChangeDialog && (
        <RefusedChangeDialog
          key={change.entry.mutation_id}
          change={change}
          focusAfter={focusAfter}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
