'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconDots, IconPencil, IconPlus, IconTrash, IconUsers, IconUsersMinus } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { type RefObject, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { viewNameMessage } from '../lib/saved-views/model';
import { ConfirmDialog } from './confirm-dialog';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItems, type MenuSection } from './menu';
import { levelThree, modalMotion, scrimClass } from './overlay';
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

/** The name of a new dashboard, or a new name for this one. */
function NameDialog({
  title,
  submitLabel,
  initialName,
  onClose,
  onSubmit,
  returnFocus,
}: {
  title: string;
  submitLabel: string;
  initialName: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<boolean>;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto',
          )}
        >
          <Dialog.Title className="mb-16 text-section text-text-primary">{title}</Dialog.Title>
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
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const [shareWith, setShareWith] = useState<Props['teams'][number] | null>(null);
  const [unsharing, setUnsharing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const shareItems = teams.map((team) => ({
    id: `share-${team.id}`,
    label: teams.length === 1 ? `Share with ${team.name}` : team.name,
    icon: IconUsers,
    onSelect: () => setShareWith(team),
  }));
  const sections: (MenuSection | null)[] = [
    {
      id: 'dashboard',
      items: [
        { id: 'new', label: 'New dashboard', icon: IconPlus, onSelect: () => setNaming('new') },
        ...(mine ? [{ id: 'rename', label: 'Rename', icon: IconPencil, onSelect: () => setNaming('rename') }] : []),
      ],
    },
    mine && sharedWith
      ? {
          id: 'sharing',
          items: [{ id: 'stop', label: 'Stop sharing', icon: IconUsersMinus, onSelect: () => setUnsharing(true) }],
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
              onSelect: () => setDeleting(true),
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
            className="max-md:size-44"
          />
        }
      />
      {naming && (
        <NameDialog
          title={naming === 'new' ? 'New dashboard' : 'Rename dashboard'}
          submitLabel={naming === 'new' ? 'Create dashboard' : 'Rename'}
          initialName={naming === 'new' ? '' : name}
          onClose={() => setNaming(null)}
          onSubmit={naming === 'new' ? onCreate : onRename}
          returnFocus={button}
        />
      )}
      {shareWith && (
        <ConfirmDialog
          title={`Share “${name}” with ${shareWith.name}?`}
          confirmLabel="Share with team"
          open
          onOpenChange={(open) => !open && setShareWith(null)}
          returnFocus={button}
          onConfirm={async () => {
            await onSetSharing(shareWith.id);
          }}
        >
          Everyone in {shareWith.name} can open it. Each person sees the charts counted from the issues they can see,
          and only you can change it.
        </ConfirmDialog>
      )}
      {sharedWith && (
        <ConfirmDialog
          title={`Stop sharing “${name}”?`}
          confirmLabel="Stop sharing"
          open={unsharing}
          onOpenChange={setUnsharing}
          returnFocus={button}
          onConfirm={async () => {
            await onSetSharing(null);
          }}
        >
          {sharedWith.name} can no longer open it. It stays with your dashboards.
        </ConfirmDialog>
      )}
      <ConfirmDialog
        tone="danger"
        title={`Delete “${name}”?`}
        confirmLabel="Delete dashboard"
        open={deleting}
        onOpenChange={setDeleting}
        returnFocus={button}
        onConfirm={async () => {
          await onDelete();
        }}
      >
        {sharedWith
          ? `It is removed for everyone in ${sharedWith.name}. The issues in its charts are not touched.`
          : 'The issues in its charts are not touched.'}
      </ConfirmDialog>
    </>
  );
}
