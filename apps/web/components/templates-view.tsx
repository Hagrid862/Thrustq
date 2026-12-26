'use client';

import { IconDots, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useQuery, useSidebarTeams, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import {
  selectTemplateGroups,
  sendTemplateChange,
  type TemplateFacts,
  templateFacts,
  templateSummary,
} from '../lib/template/templates';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { HeaderButton } from './header-button';
import { IconButton } from './icon-button';
import { listHeadClass } from './list-head';
import { DropdownMenu, type MenuItems } from './menu';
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
  // A column no template fills says nothing on any row: it is left out, for every group alike.
  const filled = useQuery('template-columns', (query) => {
    const facts = [...query.rows('issue_template')].map((row) => templateFacts(query, row));
    return [
      facts.some((each) => each.repeats !== null),
      facts.some((each) => each.next !== null),
      facts.some((each) => each.project !== null),
      facts.some((each) => each.subIssues > 0),
    ]
      .map(Number)
      .join('');
  });
  const shown = COLUMNS.filter((_, index) => filled[index] === '1');
  const grid = columnsOf(shown.length);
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
          <div className="flex flex-col gap-16 p-8">
            {!online && <p className="px-16 text-small text-text-tertiary">{needsConnection}</p>}
            {groups.length === 0 && <EmptyState kind="templates" create={createFirst} />}
            {groups.map((group) => (
              <section key={group.teamId ?? ''} aria-label={group.name} className="flex flex-col gap-2">
                <div className={cx(listHeadClass, grid, 'rounded-8 px-16')}>
                  <h2 className="truncate text-body-medium text-text-primary">{group.name}</h2>
                  {/* Seen only: each row's line says these words itself. */}
                  {shown.map(({ heading }) => (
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
                      shown={shown}
                      grid={grid}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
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

type Column = {
  heading: string;
  /** What a cell says; muted words or "–" where the template has nothing of the kind. */
  text: (facts: TemplateFacts) => string | null;
  none: string;
};

/** The facts of a template a table can have, in the order `filled` counts them. */
const COLUMNS: readonly Column[] = [
  { heading: 'Repeats', text: (facts) => facts.repeats, none: 'Doesn’t repeat' },
  // Its heading says "Next"; a phone's line, with none, keeps the word.
  { heading: 'Next', text: (facts) => facts.next?.replace(/^next /, '') ?? null, none: '–' },
  { heading: 'Project', text: (facts) => facts.project, none: 'No project' },
  { heading: 'Sub-issues', text: (facts) => (facts.subIssues > 0 ? String(facts.subIssues) : null), none: '–' },
];

/**
 * A group's heading and its rows share them: the name, the facts some template has and the "…". The name keeps to a set
 * width beside its facts, and the last of them takes the room left. A phone row is the name with the facts under it.
 */
function columnsOf(count: number) {
  const wide = [
    'md:grid-cols-[minmax(0,1fr)_28px]',
    'md:grid-cols-[240px_minmax(0,1fr)_28px]',
    'md:grid-cols-[240px_160px_minmax(0,1fr)_28px]',
    'md:grid-cols-[240px_128px_160px_minmax(0,1fr)_28px]',
    'md:grid-cols-[240px_128px_160px_160px_minmax(0,1fr)_28px]',
  ];
  return cx('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-12', wide[count]);
}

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
  shown,
  grid,
}: {
  template: SyncRow<'issue_template'>;
  editable: boolean;
  unavailable: string | undefined;
  show: (open: Open, from?: HTMLElement | null) => void;
  shown: readonly Column[];
  grid: string;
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
    <li className={cx(grid, 'min-h-44 rounded-8 px-16 py-4 hover:bg-surface-hover max-md:min-h-48')}>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-body text-text-primary">{template.name}</span>
        {/* The columns, as one line under the name on a phone. A screen reader hears it at every width. */}
        {summary && <span className="truncate text-small text-text-tertiary md:sr-only">{summary}</span>}
      </div>
      {/* The reason a repeat is paused is long: the whole of it on hover. */}
      {facts && shown.map((column) => <Fact key={column.heading} text={column.text(facts)} none={column.none} />)}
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
