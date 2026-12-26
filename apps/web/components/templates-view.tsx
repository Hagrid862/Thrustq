'use client';

import { IconDots, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useQuery, useSidebarTeams, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { selectTemplateGroups, sendTemplateChange, templateFacts, templateSummary } from '../lib/template/templates';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { HeaderButton } from './header-button';
import { IconButton } from './icon-button';
import { listHeadClass } from './list-head';
import { DropdownMenu, type MenuItems } from './menu';
import { SettingsLayout, settingsCard } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';
import { TemplateDialog } from './template-dialog';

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
  const unavailable = online ? undefined : needsConnection;
  const places = [
    ...(manages ? [{ teamId: null, name: 'The whole workspace' }] : []),
    ...teams.map((team) => ({ teamId: team.id, name: team.name })),
  ];

  // `from` is a row's "⋯": the menu item that had focus is gone with its menu.
  const show = (next: Open, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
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

  const createFirst = places.length > 0 && (
    <Button
      variant="primary"
      icon={IconPlus}
      aria-disabled={online ? undefined : true}
      onClick={() => online && show({ dialog: 'form', template: null })}
    >
      New template
    </Button>
  );

  return (
    <>
      <ShellHeader
        title="Templates"
        actions={
          places.length > 0 && (
            <HeaderButton
              icon={IconPlus}
              aria-disabled={online ? undefined : true}
              onClick={() => online && show({ dialog: 'form', template: null })}
            >
              New template
            </HeaderButton>
          )
        }
      />
      <ShellContent>
        {!ready ? (
          <SkeletonList />
        ) : groups.length === 0 && online ? (
          <EmptyState kind="templates" create={createFirst} />
        ) : (
          <SettingsLayout wide>
            <p className="m-0 max-w-560 text-reading text-text-secondary">
              A template fills in a new issue, for the whole workspace or one team. It can also create the issue itself
              on a schedule.
            </p>
            <div className={cx(settingsCard, 'flex flex-col gap-16 p-8')}>
              {!online && <p className="px-16 text-small text-text-tertiary">{needsConnection}</p>}
              {groups.length === 0 && <EmptyState kind="templates" create={createFirst} />}
              {groups.map((group) => (
                <section key={group.teamId ?? ''} aria-label={group.name} className="flex flex-col gap-2">
                  <div className={cx(listHeadClass, columns, 'rounded-8 px-16')}>
                    <h2 className="truncate text-body-medium text-text-primary">{group.name}</h2>
                    {/* Seen only: each row's line says these words itself. */}
                    {['Repeats', 'Next', 'Project', 'Sub-issues'].map((heading) => (
                      <span key={heading} aria-hidden className="max-md:hidden">
                        {heading}
                      </span>
                    ))}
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
              ))}
            </div>
          </SettingsLayout>
        )}
      </ShellContent>
      {open?.dialog === 'form' && (
        <TemplateDialog template={open.template} places={places} onClose={close} returnFocus={opener} />
      )}
      {open?.dialog === 'delete' && open.template && (
        <ConfirmDialog
          tone="danger"
          title={`Delete “${open.template.name}”?`}
          confirmLabel="Delete template"
          open
          onOpenChange={(next) => !next && close()}
          returnFocus={opener}
          unavailable={unavailable}
          onConfirm={() => remove(open.template as SyncRow<'issue_template'>)}
        >
          Issues made from it stay. A repeat stops.
        </ConfirmDialog>
      )}
    </>
  );
}

/** A group's heading and its rows share them; a phone row is the name with the facts under it, and the "…". */
const columns =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-12 md:grid-cols-[minmax(0,1fr)_128px_160px_160px_80px_28px]';

/** One column of a row, muted where the template has nothing of the kind. Seen only: the row's line says it all. */
function Fact({ text, none }: { text: string | null; none: string }) {
  return (
    <span
      aria-hidden
      title={text ?? undefined}
      className={cx('truncate text-small max-md:hidden', text ? 'text-text-secondary' : 'text-text-tertiary')}
    >
      {text ?? none}
    </span>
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
  show: (open: Open, from?: HTMLElement | null) => void;
}) {
  const facts = useQuery(`template-facts:${template.id}`, (query) => {
    const row = query.row('issue_template', template.id);
    return row ? templateFacts(query, row) : null;
  });
  const summary = facts ? templateSummary(facts) : '';
  const disabled = { disabled: unavailable !== undefined, disabledReason: unavailable };
  const button = useRef<HTMLButtonElement>(null);
  const items: MenuItems = [
    {
      id: 'edit',
      label: 'Edit…',
      icon: IconPencil,
      ...disabled,
      onSelect: () => show({ dialog: 'form', template }, button.current),
    },
    {
      id: 'delete',
      label: 'Delete…',
      icon: IconTrash,
      tone: 'danger',
      ...disabled,
      onSelect: () => show({ dialog: 'delete', template }, button.current),
    },
  ];
  const actions = `Actions for ${template.name}`;

  return (
    <li className={cx(columns, 'min-h-44 rounded-8 px-16 py-4 hover:bg-surface-hover')}>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-body text-text-primary">{template.name}</span>
        {/* The columns, as one line under the name on a phone. A screen reader hears it at every width. */}
        {summary && <span className="truncate text-small text-text-tertiary md:sr-only">{summary}</span>}
      </div>
      {facts && (
        <>
          <Fact text={facts.repeats} none="Doesn’t repeat" />
          {/* The reason a repeat is paused is long: the whole of it on hover. */}
          <Fact text={facts.next} none="–" />
          <Fact text={facts.project} none="No project" />
          <Fact text={facts.subIssues > 0 ? String(facts.subIssues) : null} none="–" />
        </>
      )}
      <span className="flex w-28 justify-end max-md:w-44">
        {editable && (
          <DropdownMenu
            label={actions}
            align="end"
            items={items}
            trigger={
              <IconButton
                ref={button}
                icon={IconDots}
                label={actions}
                aria-haspopup="menu"
                className="max-md:size-44"
              />
            }
          />
        )}
      </span>
    </li>
  );
}
