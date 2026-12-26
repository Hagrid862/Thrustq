'use client';

import { IconArrowMerge, IconDots, IconFolderPlus, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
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
import { HeaderButton } from './header-button';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { LabelFormDialog, type LabelFormTarget, MergeLabelDialog } from './label-dialogs';
import { listHeadClass } from './list-head';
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
  // A column that is empty on every row is left out.
  const described = labels.some((label) => !label.is_group && label.description);
  const columns = columnsOf(described);
  const rowProps = { counts: list.counts, manages, edits, unavailable, show, columns, described };

  return (
    <>
      <ShellHeader
        title="Labels"
        actions={
          edits && (
            <>
              {/* A phone's header has icons only, and a folder alone said nothing: it is named in a "…" menu there. */}
              <Button
                icon={IconFolderPlus}
                className="max-md:hidden"
                aria-disabled={online ? undefined : true}
                onClick={create('new-group')}
              >
                New group
              </Button>
              <span className="md:hidden">
                <DropdownMenu
                  label="More label actions"
                  align="end"
                  items={[
                    {
                      id: 'new-group',
                      label: 'New group',
                      icon: IconFolderPlus,
                      disabled: !online,
                      disabledReason: unavailable,
                      onSelect: create('new-group'),
                    },
                  ]}
                  trigger={
                    <IconButton icon={IconDots} label="More label actions" aria-haspopup="menu" className="size-44" />
                  }
                />
              </span>
              <HeaderButton icon={IconPlus} aria-disabled={online ? undefined : true} onClick={create('new-label')}>
                New label
              </HeaderButton>
            </>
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
                <Button
                  variant="primary"
                  icon={IconPlus}
                  aria-disabled={online ? undefined : true}
                  onClick={create('new-label')}
                >
                  New label
                </Button>
              )
            }
          />
        ) : (
          <div className="flex flex-col gap-8 p-8">
            {!online && <p className="px-8 text-small text-text-tertiary">{needsConnection}</p>}
            {/* Seen only: every row says these words itself. */}
            <div aria-hidden className={cx(listHeadClass, columns, 'rounded-8 px-16 max-md:hidden')}>
              <span>Name</span>
              <span>Issues</span>
              {described && <span>Description</span>}
            </div>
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

/** The columns the headings and the rows share. */
const columnsOf = (described: boolean) =>
  cx(
    'grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-12',
    // The count stays beside the name; the room left over is after it, not between them.
    described ? 'md:grid-cols-[240px_80px_minmax(0,1fr)_28px]' : 'md:grid-cols-[240px_minmax(0,1fr)_28px]',
  );

type RowProps = {
  counts: LabelList['counts'];
  /** An owner or admin: merges and deletes. */
  manages: boolean;
  /** Anyone but a guest: makes and edits. */
  edits: boolean;
  unavailable: string | undefined;
  show: (open: Open, from?: HTMLElement | null) => void;
  /** The grid of the headings and the rows. */
  columns: string;
  /** Some label has a description: the table has the column. */
  described: boolean;
};

function Groups({ list, ...props }: RowProps & { list: LabelList }) {
  return list.groups.map(({ group, labels }) => (
    <section key={group.id} aria-label={`Group ${group.name}`} className="flex flex-col">
      <div className="flex min-h-row items-center gap-8 rounded-8 bg-surface-group-header pr-8 pl-16 max-md:min-h-44">
        <LabelDot color={group.color} />
        <h2 className="truncate text-body-medium text-text-primary">{group.name}</h2>
        <p title={group.description || undefined} className="min-w-0 flex-1 truncate text-small text-text-tertiary">
          {group.description}
        </p>
        <RowMenu label={group} {...props} />
      </div>
      {labels.length === 0 ? (
        <p className="py-8 pl-40 text-small text-text-tertiary">No labels in this group.</p>
      ) : (
        <ul aria-label={group.name} className="flex flex-col pt-2">
          {labels.map((label) => (
            <LabelRow key={label.id} label={label} grouped {...props} />
          ))}
        </ul>
      )}
    </section>
  ));
}

/**
 * Name, how many issues have it, description, "⋯". A phone row puts the description under the name and keeps the count
 * and the menu at the end.
 */
function LabelRow({ label, grouped = false, ...props }: RowProps & { label: SyncRow<'label'>; grouped?: boolean }) {
  const count = props.counts.get(label.id) ?? 0;
  const { columns } = props;
  return (
    <li className={cx(columns, 'min-h-row rounded-8 pr-8 pl-16 hover:bg-surface-hover max-md:min-h-48')}>
      <span className={cx('flex min-w-0 items-center gap-8', grouped && 'pl-16')}>
        <LabelDot color={label.color} />
        <span className="truncate text-body text-text-primary">{label.name}</span>
      </span>
      <span
        className={cx(
          'text-small text-text-secondary tabular-nums max-md:col-start-2 max-md:row-start-1',
          label.description && 'max-md:row-span-2',
        )}
      >
        {count}
        {/* The column's heading says it from `md`; a screen reader, which hears no heading, gets the word. */}
        <span className="md:sr-only">{count === 1 ? ' issue' : ' issues'}</span>
      </span>
      <span
        title={label.description || undefined}
        className={cx(
          'min-w-0 truncate text-small text-text-tertiary max-md:row-start-2 max-md:pl-16',
          grouped && 'max-md:pl-32',
          !label.description && 'max-md:hidden',
          !props.described && 'md:hidden',
        )}
      >
        {label.description}
      </span>
      {/* The count and the menu stand beside both lines of a phone row, when there are two. */}
      <span
        className={cx(
          'flex justify-end max-md:col-start-3 max-md:row-start-1',
          label.description && 'max-md:row-span-2',
        )}
      >
        <RowMenu label={label} {...props} />
      </span>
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
