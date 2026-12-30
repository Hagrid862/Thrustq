'use client';

import { IconArrowMerge, IconDots, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { applicableLabels } from '../lib/issue/label-groups';
import { sendLabelChange } from '../lib/labels/actions';
import { type LabelList, selectLabelList } from '../lib/labels/model';
import { useListMotion } from '../lib/list/use-list-motion';
import { useLabels, useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { LabelDialog, type LabelDialogState } from './label-dialogs';
import { ListHeading, listRow, stateArrival } from './list-heading';
import { DropdownMenu, type MenuItems } from './menu';
import { SettingsPageColumn } from './settings-page';
import { settingsEmpty } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

type Open = LabelDialogState | { dialog: 'delete'; label: SyncRow<'label'> } | null;

/** The motion key of the labels in no group. */
const UNGROUPED = 'ungrouped';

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
  const deletion = useKeptDialog(open?.dialog === 'delete' ? open.label : null);
  const deleted = deletion.target;

  const show = (next: Open) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
  const merge = (label: SyncRow<'label'>) =>
    show({
      dialog: 'merge',
      label,
      choices: applicableLabels(labels).filter((choice) => choice.label.id !== label.id),
    });
  const rowProps = { counts: list.counts, manages, edits, unavailable, show, merge };
  const box = useRef<HTMLDivElement>(null);
  useListMotion(
    box,
    ready
      ? [
          ...list.groups.flatMap(({ group, labels: inside }) => [group.id, ...inside.map((label) => label.id)]),
          ...(list.ungrouped.length > 0 ? [UNGROUPED] : []),
          ...list.ungrouped.map((label) => label.id),
        ]
      : null,
  );

  return (
    <>
      <ShellHeader
        title="Labels"
        actions={
          edits && (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="small"
                aria-disabled={online ? undefined : true}
                onClick={create('new-group')}
              >
                New group
              </Button>
              <Button
                variant="primary"
                size="small"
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
        <SettingsPageColumn>
          {!ready ? (
            <SkeletonList />
          ) : empty ? (
            <div className={settingsEmpty}>
              <EmptyState kind="labels" />
            </div>
          ) : (
            <div ref={box} className={cx('relative flex flex-col gap-1', stateArrival)}>
              {!online && <p className="m-0 px-4 py-2 text-small text-text-tertiary">{needsConnection}</p>}
              <Groups list={list} {...rowProps} />
              {list.ungrouped.length > 0 && (
                <div className="flex flex-col">
                  <div data-motion-key={UNGROUPED}>
                    <ListHeading
                      heading={list.groups.length > 0}
                      title={list.groups.length > 0 ? 'No group' : 'Labels'}
                      count={list.ungrouped.length}
                    />
                  </div>
                  <ul aria-label={list.groups.length > 0 ? 'Labels in no group' : 'Labels'} className={labelList}>
                    {list.ungrouped.map((label) => (
                      <LabelRow key={label.id} label={label} {...rowProps} />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </SettingsPageColumn>
      </ShellContent>
      <LabelDialog
        state={open && open.dialog !== 'delete' ? open : null}
        labels={labels}
        onClose={close}
        returnFocus={opener}
      />
      {deleted && (
        <ConfirmDialog
          key={deletion.opening}
          tone="danger"
          title={`Delete “${deleted.name}”?`}
          confirmLabel={deleted.is_group ? 'Delete group' : 'Delete label'}
          open={deletion.open}
          onOpenChange={(next) => !next && close()}
          returnFocus={opener}
          unavailable={unavailable}
          onConfirm={() => remove(deleted)}
        >
          {deleted.is_group
            ? 'Its labels stay, on their issues, in no group.'
            : 'It comes off every issue that has it. This can’t be undone.'}
        </ConfirmDialog>
      )}
    </>
  );
}

/** Two labels on a line where there is room. */
const labelList = 'flex flex-col @min-[60rem]:grid @min-[60rem]:grid-cols-2 @min-[60rem]:gap-x-2';

type RowProps = {
  counts: LabelList['counts'];
  /** An owner or admin: merges and deletes. */
  manages: boolean;
  /** Anyone but a guest: makes and edits. */
  edits: boolean;
  unavailable: string | undefined;
  show: (open: Open) => void;
  /** Opens "Merge into…" for a label. */
  merge: (label: SyncRow<'label'>) => void;
};

function Groups({ list, ...props }: RowProps & { list: LabelList }) {
  return list.groups.map(({ group, labels }) => (
    <section key={group.id} aria-label={`Group ${group.name}`} className="flex flex-col">
      <div data-motion-key={group.id}>
        <ListHeading
          heading
          title={
            <span className="flex items-center gap-2">
              <LabelDot color={group.color} />
              {group.name}
            </span>
          }
          count={labels.length}
        >
          <p className="m-0 min-w-0 flex-1 truncate text-small text-text-secondary">{group.description}</p>
          <RowMenu label={group} {...props} />
        </ListHeading>
      </div>
      {labels.length === 0 ? (
        <p className={cx('m-0 px-4 py-2 text-small text-text-tertiary', stateArrival)}>No labels in this group.</p>
      ) : (
        <ul aria-label={group.name} className={labelList}>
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
    <li data-motion-key={label.id} className={cx(listRow, 'h-row pr-2 max-md:h-11')}>
      <LabelDot color={label.color} />
      <span className="max-w-[40%] truncate text-body text-text-primary">{label.name}</span>
      <span className="min-w-0 flex-1 truncate text-small text-text-tertiary">{label.description}</span>
      <span className="shrink-0 text-small text-text-secondary tabular-nums">
        {count === 1 ? '1 issue' : `${count} issues`}
      </span>
      <RowMenu label={label} {...props} />
    </li>
  );
}

function RowMenu({ label, manages, edits, unavailable, show, merge }: RowProps & { label: SyncRow<'label'> }) {
  if (!edits) return null;
  const disabled = { disabled: unavailable !== undefined, disabledReason: unavailable };
  const items: MenuItems = [
    {
      id: 'edit',
      label: 'Edit…',
      icon: IconPencil,
      ...disabled,
      onSelect: () => show({ dialog: 'form', target: { kind: 'edit', label } }),
    },
    ...(manages && !label.is_group
      ? [
          {
            id: 'merge',
            label: 'Merge into…',
            icon: IconArrowMerge,
            ...disabled,
            onSelect: () => merge(label),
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
            onSelect: () => show({ dialog: 'delete', label }),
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
      trigger={<IconButton icon={IconDots} label={name} aria-haspopup="menu" className="max-md:size-11" />}
    />
  );
}
