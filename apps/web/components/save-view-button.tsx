'use client';

import type { DisplayOptions, SavedViewLayout } from '@thrustq/shared';
import { useState } from 'react';
import type { IssueFilters } from '../lib/filters/model';
import type { SavedViewTarget } from '../lib/saved-views/model';
import { useCreateView } from '../lib/saved-views/use-create-view';
import { useSavedViewActions } from '../lib/saved-views/use-saved-view-actions';
import { useShareTeamOfTarget } from '../lib/saved-views/use-view-sharing';
import { useSyncIdentity } from '../lib/sync/provider';
import { Button } from './button';
import { Popover } from './popover';
import { SaveViewForm } from './save-view-form';

type Props = {
  /** The workspace slug of the address: the new view opens under it. */
  workspace: string;
  /** What the page shows: its project, its team, or My issues. */
  target: SavedViewTarget;
  /** The filters on screen. */
  filters: IssueFilters;
  /** The layout on screen. */
  layout: SavedViewLayout;
  /** The display options on screen (#694). */
  display?: DisplayOptions;
};

/**
 * "Save view" in the filter bar (F19 step 1): a small text button that opens a popover with one field, the name. The
 * view stores the page's scope, the filters, the layout and the display options on screen. Saving opens the new view, which is in the
 * sidebar from then on. It works offline.
 */
export function SaveViewButton({ workspace, target, filters, layout, display }: Props) {
  const [open, setOpen] = useState(false);
  const save = useCreateView(workspace);
  const { canEdit } = useSavedViewActions();
  const identity = useSyncIdentity();
  const team = useShareTeamOfTarget(target, identity?.userId ?? '');

  return (
    <Popover
      label="Save view"
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-70 p-3"
      trigger={
        <Button variant="text" size="small" aria-haspopup="dialog">
          Save view
        </Button>
      }
    >
      <SaveViewForm
        disabled={!canEdit}
        onCancel={() => setOpen(false)}
        shareWith={team}
        onSubmit={async (name, share) => {
          const shareWith = share ? team?.id : undefined;
          if (await save({ name, target, filters, layout, display, shareWith })) setOpen(false);
        }}
      />
    </Popover>
  );
}
