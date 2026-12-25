'use client';

import { IconDots, IconFileExport, IconPlus, IconTrash, IconUsers, IconUsersMinus } from '@tabler/icons-react';
import type { DisplayOptions, SavedViewLayout, SyncRow } from '@thrustq/shared';
import { useRef, useState } from 'react';
import type { IssueFilters } from '../lib/filters/model';
import type { SavedViewTarget } from '../lib/saved-views/model';
import { ConfirmDialog } from './confirm-dialog';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItems } from './menu';
import { SaveViewDialog } from './save-view-dialog';

type Props = {
  workspace: string;
  view: Pick<SyncRow<'saved_view'>, 'id' | 'name'>;
  /** What the view is a view of: "Save as new view" makes another of the same. */
  target: SavedViewTarget;
  /** The filters on screen: the new view's. */
  filters: IssueFilters;
  /** The layout on screen: the new view's. */
  layout: SavedViewLayout;
  /** The display options on screen: the new view's. */
  display?: DisplayOptions;
  /**
   * What the person may do with the view (P5, #444). Its creator changes, shares and deletes it; a person it is shared
   * with can only save what they see as a view of their own. Leave out for a personal view of the person.
   */
  sharing?: {
    /** Whether the person made the view. A shared view of somebody else's has no Share and no Delete. */
    creator: boolean;
    /** The team the view is shared with, or `null` while it is personal. */
    sharedWith: { id: string; name: string } | null;
    /** The team the creator can share it with, or `null` for My issues. */
    shareable: { id: string; name: string } | null;
    /** Shares the view with the team (`null`: makes it personal again). Runs after the confirmation. */
    onSetSharing: (teamId: string | null) => void | PromiseLike<void>;
  };
  /** Deletes the view and leaves its page. Runs after the confirmation. */
  onDelete: () => void | PromiseLike<void>;
  /** "Export as CSV" (#712): what the view lists now, as a file. */
  onExport: () => void;
};

/**
 * The "⋯" menu of a saved view's header (F19 steps 3 and 4, P5): "Save as new view" keeps what is on screen under a new
 * name and leaves this view as it was; "Export as CSV" saves what it lists as a file (#712); "Share with team" and "Stop sharing" (its creator only, each asks first); "Delete
 * view" is last behind a divider, in the danger tone, and asks first. Somebody a view is shared with only gets the first two.
 */
export function SavedViewMenu({
  workspace,
  view,
  target,
  filters,
  layout,
  display,
  sharing,
  onDelete,
  onExport,
}: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sharingOpen, setSharingOpen] = useState(false);
  const [unsharingOpen, setUnsharingOpen] = useState(false);
  const creator = sharing?.creator ?? true;
  const sharedWith = sharing?.sharedWith ?? null;
  const shareable = sharing?.shareable ?? null;

  const items: MenuItems = [
    {
      id: 'new',
      items: [
        { id: 'save-as-new', label: 'Save as new view', icon: IconPlus, onSelect: () => setSaving(true) },
        { id: 'export', label: 'Export as CSV', icon: IconFileExport, onSelect: onExport },
      ],
    },
    ...(creator && sharedWith
      ? [
          {
            id: 'sharing',
            items: [
              {
                id: 'stop-sharing',
                label: 'Stop sharing',
                icon: IconUsersMinus,
                onSelect: () => setUnsharingOpen(true),
              },
            ],
          },
        ]
      : []),
    ...(creator && !sharedWith && shareable
      ? [
          {
            id: 'sharing',
            items: [{ id: 'share', label: 'Share with team', icon: IconUsers, onSelect: () => setSharingOpen(true) }],
          },
        ]
      : []),
    ...(creator
      ? [
          {
            id: 'danger',
            items: [
              {
                id: 'delete',
                label: 'Delete view',
                icon: IconTrash,
                tone: 'danger' as const,
                onSelect: () => setDeleting(true),
              },
            ],
          },
        ]
      : []),
  ];

  return (
    <>
      <DropdownMenu
        label="View menu"
        align="end"
        items={items}
        trigger={
          <IconButton ref={button} icon={IconDots} label="View menu" aria-haspopup="menu" className="max-md:size-44" />
        }
      />
      <SaveViewDialog
        open={saving}
        onOpenChange={setSaving}
        workspace={workspace}
        target={target}
        filters={filters}
        layout={layout}
        display={display}
        returnFocus={button}
      />
      {shareable && (
        <ConfirmDialog
          title={`Share “${view.name}” with ${shareable.name}?`}
          confirmLabel="Share with team"
          open={sharingOpen}
          onOpenChange={setSharingOpen}
          returnFocus={button}
          onConfirm={() => sharing?.onSetSharing(shareable.id)}
        >
          Everyone in {shareable.name} will see it under Team views. They see only the issues they can see, and only you
          can change it, share it or delete it.
        </ConfirmDialog>
      )}
      {sharedWith && (
        <ConfirmDialog
          title={`Stop sharing “${view.name}”?`}
          confirmLabel="Stop sharing"
          open={unsharingOpen}
          onOpenChange={setUnsharingOpen}
          returnFocus={button}
          onConfirm={() => sharing?.onSetSharing(null)}
        >
          It leaves Team views for everyone in {sharedWith.name} and stays in your Saved views.
        </ConfirmDialog>
      )}
      <ConfirmDialog
        tone="danger"
        title={`Delete “${view.name}”?`}
        confirmLabel="Delete view"
        open={deleting}
        onOpenChange={setDeleting}
        returnFocus={button}
        onConfirm={onDelete}
      >
        {sharedWith
          ? `It leaves Team views for everyone in ${sharedWith.name}. The issues in it are not touched.`
          : 'It leaves Saved views. The issues in it are not touched.'}
      </ConfirmDialog>
    </>
  );
}
