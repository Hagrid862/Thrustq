'use client';

import { IconDots, IconPlus, IconTrash } from '@tabler/icons-react';
import type { SavedViewLayout, SyncRow } from '@thrustq/shared';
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
  /** Deletes the view and leaves its page. Runs after the confirmation. */
  onDelete: () => void | PromiseLike<void>;
};

/**
 * The "⋯" menu of a saved view's header (F19 steps 3 and 4): "Save as new view" keeps what is on screen under a new name
 * and leaves this view as it was; "Delete view" is last behind a divider, in the danger tone, and asks first.
 */
export function SavedViewMenu({ workspace, view, target, filters, layout, onDelete }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const items: MenuItems = [
    {
      id: 'new',
      items: [{ id: 'save-as-new', label: 'Save as new view', icon: IconPlus, onSelect: () => setSaving(true) }],
    },
    {
      id: 'danger',
      items: [
        { id: 'delete', label: 'Delete view', icon: IconTrash, tone: 'danger', onSelect: () => setDeleting(true) },
      ],
    },
  ];

  return (
    <>
      <DropdownMenu
        label="View menu"
        align="end"
        items={items}
        trigger={<IconButton ref={button} icon={IconDots} label="View menu" aria-haspopup="menu" />}
      />
      <SaveViewDialog
        open={saving}
        onOpenChange={setSaving}
        workspace={workspace}
        target={target}
        filters={filters}
        layout={layout}
        returnFocus={button}
      />
      <ConfirmDialog
        tone="danger"
        title={`Delete “${view.name}”?`}
        confirmLabel="Delete view"
        open={deleting}
        onOpenChange={setDeleting}
        returnFocus={button}
        onConfirm={onDelete}
      >
        It leaves Saved views. The issues in it are not touched.
      </ConfirmDialog>
    </>
  );
}
