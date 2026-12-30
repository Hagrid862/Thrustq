'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconDots, IconPencil, IconPlus, IconTrash, IconUsers, IconUsersMinus } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { type RefObject, useRef, useState } from 'react';
import { viewNameMessage } from '../lib/saved-views/model';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { ConfirmDialog } from './confirm-dialog';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItems, type MenuSection } from './menu';
import { formDialog, scrimClass } from './overlay';
import { SaveViewForm } from './save-view-form';

type Props = {
  /** The dashboard on screen: its name, and the team it is shared with. */
  name: string;
  sharedWith: Pick<SyncRow<'team'>, 'id' | 'name'> | null;
  /** Whether the person may change it: only its creator may, and a dashboard they don't have yet is theirs. */
  mine: boolean;
  /** Whether the dashboard is a row yet: "My dashboard" before its first change is not, and can't be deleted. */
  saved: boolean;
  /** The teams the person can share it with. */
  teams: readonly Pick<SyncRow<'team'>, 'id' | 'name'>[];
  disabled: boolean;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (name: string) => Promise<boolean>;
  onSetSharing: (teamId: string | null) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
};

const nameMessage = (name: string) =>
  viewNameMessage(name)?.replace('Name the view.', 'Name the dashboard.') ?? undefined;

/** The name of a new dashboard, or a new name for this one. It stays mounted while closed, to close with motion. */
function NameDialog({
  open,
  title,
  submitLabel,
  initialName,
  onClose,
  onSubmit,
  returnFocus,
}: {
  open: boolean;
  title: string;
  submitLabel: string;
  initialName: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<boolean>;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup aria-modal="true" finalFocus={returnFocus} className={formDialog}>
          <Dialog.Title className="mb-4 text-section text-text-primary">{title}</Dialog.Title>
          <SaveViewForm
            submitLabel={submitLabel}
            initialName={initialName}
            placeholder="Sprint health"
            validate={nameMessage}
            onCancel={onClose}
            onSubmit={async (name) => {
              if (await onSubmit(name)) onClose();
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * The "⋯" menu of the dashboard (#777): "New dashboard" for everyone; its creator also renames it, shares it with a team
 * or stops sharing it (each asks first), and deletes it (asks first).
 */
export function DashboardMenu({
  name,
  sharedWith,
  mine,
  saved,
  teams,
  disabled,
  onCreate,
  onRename,
  onSetSharing,
  onDelete,
}: Props) {
  const button = useRef<HTMLButtonElement>(null);
  // What each dialog is about is taken when it is asked for, so it reads the same while it closes: by then the dashboard
  // on screen may be another one, or shared differently.
  const [naming, setNaming] = useState<{ kind: 'new' | 'rename'; name: string } | null>(null);
  const [sharing, setSharing] = useState<{ name: string; team: Props['teams'][number] } | null>(null);
  const [unsharing, setUnsharing] = useState<{ name: string; team: Props['teams'][number] } | null>(null);
  const [deleting, setDeleting] = useState<{ name: string; team: Props['sharedWith'] } | null>(null);
  const nameDialog = useKeptDialog(naming);
  const shareDialog = useKeptDialog(sharing);
  const unshareDialog = useKeptDialog(unsharing);
  const deleteDialog = useKeptDialog(deleting);

  const shareItems = teams.map((team) => ({
    id: `share-${team.id}`,
    label: teams.length === 1 ? `Share with ${team.name}` : team.name,
    icon: IconUsers,
    onSelect: () => setSharing({ name, team }),
  }));
  const sections: (MenuSection | null)[] = [
    {
      id: 'dashboard',
      items: [
        { id: 'new', label: 'New dashboard', icon: IconPlus, onSelect: () => setNaming({ kind: 'new', name: '' }) },
        ...(mine
          ? [{ id: 'rename', label: 'Rename', icon: IconPencil, onSelect: () => setNaming({ kind: 'rename', name }) }]
          : []),
      ],
    },
    mine && sharedWith
      ? {
          id: 'sharing',
          items: [
            {
              id: 'stop',
              label: 'Stop sharing',
              icon: IconUsersMinus,
              onSelect: () => setUnsharing({ name, team: sharedWith }),
            },
          ],
        }
      : null,
    mine && !sharedWith && teams.length > 0
      ? {
          id: 'sharing',
          items:
            teams.length === 1
              ? shareItems
              : [{ id: 'share', label: 'Share with team', icon: IconUsers, submenu: shareItems }],
        }
      : null,
    mine && saved
      ? {
          id: 'danger',
          items: [
            {
              id: 'delete',
              label: 'Delete dashboard',
              icon: IconTrash,
              tone: 'danger',
              onSelect: () => setDeleting({ name, team: sharedWith }),
            },
          ],
        }
      : null,
  ];
  const items: MenuItems = sections.filter((section) => section !== null);

  return (
    <>
      <DropdownMenu
        label="Dashboard menu"
        align="end"
        items={items}
        disabled={disabled}
        trigger={
          <IconButton
            ref={button}
            icon={IconDots}
            label="Dashboard menu"
            aria-haspopup="menu"
            aria-disabled={disabled || undefined}
            className="max-md:size-11"
          />
        }
      />
      <NameDialog
        key={nameDialog.opening}
        open={nameDialog.open}
        title={nameDialog.target?.kind === 'rename' ? 'Rename dashboard' : 'New dashboard'}
        submitLabel={nameDialog.target?.kind === 'rename' ? 'Rename' : 'Create dashboard'}
        initialName={nameDialog.target?.name ?? ''}
        onClose={() => setNaming(null)}
        onSubmit={nameDialog.target?.kind === 'rename' ? onRename : onCreate}
        returnFocus={button}
      />
      <ConfirmDialog
        title={`Share “${shareDialog.target?.name}” with ${shareDialog.target?.team.name}?`}
        confirmLabel="Share with team"
        open={shareDialog.open}
        onOpenChange={(open) => !open && setSharing(null)}
        returnFocus={button}
        onConfirm={async () => {
          if (shareDialog.target) await onSetSharing(shareDialog.target.team.id);
        }}
      >
        Everyone in {shareDialog.target?.team.name} can open it. Each person sees the charts counted from the issues
        they can see, and only you can change it.
      </ConfirmDialog>
      <ConfirmDialog
        title={`Stop sharing “${unshareDialog.target?.name}”?`}
        confirmLabel="Stop sharing"
        open={unshareDialog.open}
        onOpenChange={(open) => !open && setUnsharing(null)}
        returnFocus={button}
        onConfirm={async () => {
          await onSetSharing(null);
        }}
      >
        {unshareDialog.target?.team.name} can no longer open it. It stays with your dashboards.
      </ConfirmDialog>
      <ConfirmDialog
        tone="danger"
        title={`Delete “${deleteDialog.target?.name}”?`}
        confirmLabel="Delete dashboard"
        open={deleteDialog.open}
        onOpenChange={(open) => !open && setDeleting(null)}
        returnFocus={button}
        onConfirm={async () => {
          await onDelete();
        }}
      >
        {deleteDialog.target?.team
          ? `It is removed for everyone in ${deleteDialog.target.team.name}. The issues in its charts are not touched.`
          : 'The issues in its charts are not touched.'}
      </ConfirmDialog>
    </>
  );
}
