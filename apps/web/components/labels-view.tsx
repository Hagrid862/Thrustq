'use client';

import { IconArrowMerge, IconDots, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { applicableLabels } from '../lib/issue/label-groups';
import { sendLabelChange } from '../lib/labels/actions';
import { type LabelList, selectLabelList } from '../lib/labels/model';
import { useLabels, useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { LabelFormDialog, type LabelFormTarget, MergeLabelDialog } from './label-dialogs';
import { DropdownMenu, type MenuItems } from './menu';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

type Open =
  | { dialog: 'form'; target: LabelFormTarget }
  | { dialog: 'merge' | 'delete'; label: SyncRow<'label'> }
  | null;

/**
 * The workspace's labels and label groups (#697, docs/product/labels.md), for every member: names, colors, descriptions
 * and how many issues have each. Everyone but a guest makes and edits them; merging and deleting are for owners and
 * admins. Every change is online.
 */
export function LabelsView() {
  const ready = useStoreStatus() === 'ready';
  const list = useQuery('label-list', selectLabelList);
  const labels = useLabels();
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const identity = useSyncIdentity();
  const role = useWorkspaceRole(identity?.userId ?? null);
  const manages = isWorkspaceAdmin(role);
  const edits = role !== null && role !== 'guest';
  const [open, setOpen] = useState<Open>(null);
  const opener = useRef<HTMLElement | null>(null);
  const close = () => setOpen(null);

  // `from` is a row's "⋯": the menu item that had focus is gone with its menu.
  const show = (next: Open, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setOpen(next);
  };
  const unavailable = online ? undefined : needsConnection;
  const create = (kind: 'new-label' | 'new-group') => () => {
    if (online) show({ dialog: 'form', target: { kind } });
  };

  const remove = async (label: SyncRow<'label'>) => {
    const problem = engine
      ? await sendLabelChange(engine, 'label.delete', { label_id: label.id })
      : 'Couldn’t delete it. Try again.';
    if (problem === null) return;
    toast(problem);
    throw new Error(problem);
  };

  const empty = list.groups.length === 0 && list.ungrouped.length === 0;
  const rowProps = { counts: list.counts, manages, edits, unavailable, show };

  return (
    <>
      <ShellHeader
        title="Labels"
        actions={
          edits && (
            // The wrapper takes the phone inset the header gives a lone text button.
            <div className="flex items-center gap-8 max-md:pr-12">
              <Button
                variant="secondary"
                icon={IconPlus}
                aria-disabled={online ? undefined : true}
                onClick={create('new-group')}
              >
                New group
              </Button>
              <Button
                variant="primary"
                icon={IconPlus}
                aria-disabled={online ? undefined : true}
                onClick={create('new-label')}
              >
                New label
              </Button>
            </div>
          )
        }
      />
      <ShellContent>
        {!ready ? (
          <SkeletonList />
        ) : empty ? (
          <EmptyState
            kind="labels"
            create={
              edits && (
                <Button icon={IconPlus} aria-disabled={online ? undefined : true} onClick={create('new-label')}>
                  Create a label
                </Button>
              )
            }
          />
        ) : (
          <div className="flex flex-col gap-16">
            {!online && <p className="px-16 text-small text-text-tertiary">{needsConnection}</p>}
            <Groups list={list} {...rowProps} />
            {list.ungrouped.length > 0 && (
              <ul aria-label={list.groups.length > 0 ? 'Labels in no group' : 'Labels'} className="flex flex-col">
                {list.ungrouped.map((label) => (
                  <LabelRow key={label.id} label={label} {...rowProps} />
                ))}
              </ul>
            )}
          </div>
        )}
      </ShellContent>
      {open?.dialog === 'form' && (
        <LabelFormDialog target={open.target} labels={labels} onClose={close} returnFocus={opener} />
      )}
      {open?.dialog === 'merge' && (
        <MergeLabelDialog
          label={open.label}
          choices={applicableLabels(labels).filter((choice) => choice.label.id !== open.label.id)}
          onClose={close}
          returnFocus={opener}
        />
      )}
      {open?.dialog === 'delete' && (
        <ConfirmDialog
          tone="danger"
          title={`Delete “${open.label.name}”?`}
          confirmLabel={open.label.is_group ? 'Delete group' : 'Delete label'}
          open
          onOpenChange={(next) => !next && close()}
          returnFocus={opener}
          unavailable={unavailable}
          onConfirm={() => remove(open.label)}
        >
          {open.label.is_group
            ? 'Its labels stay, on their issues, in no group.'
            : 'It comes off every issue that has it. This can’t be undone.'}
        </ConfirmDialog>
      )}
    </>
  );
}

type RowProps = {
  counts: LabelList['counts'];
  /** An owner or admin: merges and deletes. */
  manages: boolean;
  /** Anyone but a guest: makes and edits. */
  edits: boolean;
  unavailable: string | undefined;
  show: (open: Open, from?: HTMLElement | null) => void;
};

function Groups({ list, ...props }: RowProps & { list: LabelList }) {
  return list.groups.map(({ group, labels }) => (
    <section key={group.id} aria-label={`Group ${group.name}`} className="flex flex-col">
      <div className="flex min-h-44 items-center gap-8 px-16">
        <LabelDot color={group.color} />
        <h2 className="truncate text-body-medium text-text-primary">{group.name}</h2>
        <p className="min-w-0 flex-1 truncate text-small text-text-tertiary">{group.description}</p>
        <RowMenu label={group} {...props} />
      </div>
      {labels.length === 0 ? (
        <p className="pl-40 text-small text-text-tertiary">No labels in this group.</p>
      ) : (
        <ul aria-label={group.name} className="flex flex-col pl-24">
          {labels.map((label) => (
            <LabelRow key={label.id} label={label} {...props} />
          ))}
        </ul>
      )}
    </section>
  ));
}

function LabelRow({ label, ...props }: RowProps & { label: SyncRow<'label'> }) {
  const count = props.counts.get(label.id) ?? 0;
  return (
    <li className="flex min-h-44 items-center gap-8 rounded-8 px-16 hover:bg-surface-hover">
      <LabelDot color={label.color} />
      <span className="max-w-[40%] truncate text-body text-text-primary">{label.name}</span>
      <span className="min-w-0 flex-1 truncate text-small text-text-tertiary">{label.description}</span>
      <span className="shrink-0 text-small text-text-secondary">{count === 1 ? '1 issue' : `${count} issues`}</span>
      <RowMenu label={label} {...props} />
    </li>
  );
}

function RowMenu({ label, manages, edits, unavailable, show }: RowProps & { label: SyncRow<'label'> }) {
  const button = useRef<HTMLButtonElement>(null);
  if (!edits) return null;
  const disabled = { disabled: unavailable !== undefined, disabledReason: unavailable };
  const items: MenuItems = [
    {
      id: 'edit',
      label: 'Edit…',
      icon: IconPencil,
      ...disabled,
      onSelect: () => show({ dialog: 'form', target: { kind: 'edit', label } }, button.current),
    },
    ...(manages && !label.is_group
      ? [
          {
            id: 'merge',
            label: 'Merge into…',
            icon: IconArrowMerge,
            ...disabled,
            onSelect: () => show({ dialog: 'merge', label }, button.current),
          },
        ]
      : []),
    ...(manages
      ? [
          {
            id: 'delete',
            label: 'Delete…',
            icon: IconTrash,
            tone: 'danger' as const,
            ...disabled,
            onSelect: () => show({ dialog: 'delete', label }, button.current),
          },
        ]
      : []),
  ];
  const name = `Actions for ${label.name}`;
  return (
    <DropdownMenu
      label={name}
      align="end"
      items={items}
      trigger={<IconButton ref={button} icon={IconDots} label={name} aria-haspopup="menu" className="max-md:size-44" />}
    />
  );
}
