'use client';

import { IconDots, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useListMotion } from '../lib/list/use-list-motion';
import { useQuery, useSidebarTeams, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { selectTemplateGroups, sendTemplateChange, templateSummary } from '../lib/template/templates';
import { toast } from '../lib/toast';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { IconButton } from './icon-button';
import { ListHeading, listRow, stateArrival } from './list-heading';
import { DropdownMenu, type MenuItems } from './menu';
import { SettingsPageColumn } from './settings-page';
import { settingsEmpty } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';
import { TemplateDialog } from './template-dialog';

/** The motion key of the workspace's own group. */
const WORKSPACE_GROUP = 'workspace';

type Open = { dialog: 'form' | 'delete'; template: SyncRow<'issue_template'> | null } | null;

/**
 * The issue templates of the workspace and of the person's teams (#703, docs/product/issue-templates.md). A team's are
 * anyone's who sees them to change; the workspace's are the owners' and admins'. Every change is online; using one is not, and is
 * the create form's.
 */
export function TemplatesView() {
  const ready = useStoreStatus() === 'ready';
  const groups = useQuery('template-groups', selectTemplateGroups);
  const identity = useSyncIdentity();
  const manages = isWorkspaceAdmin(useWorkspaceRole(identity?.userId ?? null));
  const teams = useSidebarTeams(identity?.userId);
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [open, setOpen] = useState<Open>(null);
  const opener = useRef<HTMLElement | null>(null);
  const close = () => setOpen(null);
  const deletion = useKeptDialog(open?.dialog === 'delete' ? open.template : null);
  const deleted = deletion.target;
  const unavailable = online ? undefined : needsConnection;
  const places = [
    ...(manages ? [{ teamId: null, name: 'The whole workspace' }] : []),
    ...teams.map((team) => ({ teamId: team.id, name: team.name })),
  ];

  const list = useRef<HTMLDivElement>(null);
  useListMotion(
    list,
    ready
      ? groups.flatMap((group) => [group.teamId ?? WORKSPACE_GROUP, ...group.templates.map((template) => template.id)])
      : null,
  );

  const show = (next: Open) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(next);
  };

  const remove = async (template: SyncRow<'issue_template'>) => {
    const problem = engine
      ? await sendTemplateChange(engine, 'issue_template.delete', { template_id: template.id })
      : 'Couldn’t delete it. Try again.';
    if (problem === null) return;
    toast(problem);
    throw new Error(problem);
  };

  return (
    <>
      <ShellHeader
        title="Templates"
        actions={
          places.length > 0 && (
            <Button
              variant="primary"
              size="small"
              icon={IconPlus}
              aria-disabled={online ? undefined : true}
              onClick={() => online && show({ dialog: 'form', template: null })}
            >
              New template
            </Button>
          )
        }
      />
      <ShellContent>
        <SettingsPageColumn>
          {!ready ? (
            <SkeletonList />
          ) : groups.length === 0 && online ? (
            <div className={settingsEmpty}>
              <EmptyState kind="templates" />
            </div>
          ) : (
            <div
              ref={list}
              className={cx(
                'relative flex flex-col gap-1 @min-[60rem]:grid @min-[60rem]:grid-cols-2 @min-[60rem]:items-start @min-[60rem]:gap-2',
                stateArrival,
              )}
            >
              {!online && (
                <p className="col-span-full m-0 px-4 py-2 text-small text-text-tertiary">{needsConnection}</p>
              )}
              {groups.length === 0 && (
                <div className={cx(settingsEmpty, 'col-span-full')}>
                  <EmptyState kind="templates" />
                </div>
              )}
              {groups.map((group) => {
                const key = group.teamId ?? WORKSPACE_GROUP;
                return (
                  <section key={key} aria-label={group.name} className="flex flex-col">
                    <div data-motion-key={key}>
                      <ListHeading heading title={group.name} count={group.templates.length} />
                    </div>
                    <ul aria-label={`${group.name} templates`} className="flex flex-col">
                      {group.templates.map((template) => (
                        <TemplateRow
                          key={template.id}
                          template={template}
                          editable={manages || template.team_id !== null}
                          unavailable={unavailable}
                          show={show}
                        />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </SettingsPageColumn>
      </ShellContent>
      <TemplateDialog
        state={open?.dialog === 'form' ? open : null}
        places={places}
        onClose={close}
        returnFocus={opener}
      />
      {deleted && (
        <ConfirmDialog
          key={deletion.opening}
          tone="danger"
          title={`Delete “${deleted.name}”?`}
          confirmLabel="Delete template"
          open={deletion.open}
          onOpenChange={(next) => !next && close()}
          returnFocus={opener}
          unavailable={unavailable}
          onConfirm={() => remove(deleted)}
        >
          Issues made from it stay. A repeat stops.
        </ConfirmDialog>
      )}
    </>
  );
}

function TemplateRow({
  template,
  editable,
  unavailable,
  show,
}: {
  template: SyncRow<'issue_template'>;
  editable: boolean;
  unavailable: string | undefined;
  show: (open: Open) => void;
}) {
  const summary = useQuery(`template-summary:${template.id}`, (query) => {
    const row = query.row('issue_template', template.id);
    return row ? templateSummary(query, row) : '';
  });
  const disabled = { disabled: unavailable !== undefined, disabledReason: unavailable };
  const items: MenuItems = [
    {
      id: 'edit',
      label: 'Edit…',
      icon: IconPencil,
      ...disabled,
      onSelect: () => show({ dialog: 'form', template }),
    },
    {
      id: 'delete',
      label: 'Delete…',
      icon: IconTrash,
      tone: 'danger',
      ...disabled,
      onSelect: () => show({ dialog: 'delete', template }),
    },
  ];
  const actions = `Actions for ${template.name}`;

  return (
    <li data-motion-key={template.id} className={cx(listRow, 'min-h-row py-1.5 pr-2 max-md:min-h-11 max-md:py-1')}>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body text-text-primary">{template.name}</span>
        {summary && <span className="truncate text-small text-text-tertiary">{summary}</span>}
      </div>
      {editable && (
        <DropdownMenu
          label={actions}
          align="end"
          items={items}
          trigger={<IconButton icon={IconDots} label={actions} aria-haspopup="menu" className="max-md:size-11" />}
        />
      )}
    </li>
  );
}
