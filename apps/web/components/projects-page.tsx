'use client';

import { ProgressBar } from '@lurtia/lurt';
import { IconArrowDown, IconArrowsSort, IconArrowUp, IconPlus } from '@tabler/icons-react';
import { issuePrioritySchema, isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useListMotion } from '../lib/list/use-list-motion';
import { dayLabel, progressSentence } from '../lib/project/format';
import { healthNames } from '../lib/project/health';
import {
  filterProjects,
  isNarrowed,
  NO_FILTERS,
  type ProjectListFilters,
  type ProjectSort,
  type ProjectSortKey,
  sortProjects,
} from '../lib/project/list';
import {
  DEFAULT_PROJECTS_VIEW,
  type ProjectsView,
  readProjectsView,
  writeProjectsView,
} from '../lib/project/list-preference';
import { PROJECT_HEALTHS, PROJECT_STATUSES, projectStatusNames, sendOverviewMutation } from '../lib/project/overview';
import { projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import { type ProjectListRow, useProjectList, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { usePhone } from '../lib/use-phone';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { FilterChipsBar } from './filter-chips-bar';
import { FilterMenuButton } from './filter-menu-button';
import { HealthBadge } from './health-badge';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { LazyCreateProjectDialog } from './lazy-create-dialogs';
import { listRow } from './list-heading';
import { DropdownMenu, type MenuSection } from './menu';
import { PriorityIcon, priorityNames } from './priority-icon';
import { ProjectGlyph } from './project-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellPlaceholder } from './shell-placeholder';
import { bodyCell, headCell } from './table-look';

const TITLE = 'Projects';

const columns: readonly { key: ProjectSortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'team', label: 'Team' },
  { key: 'status', label: 'Status' },
  { key: 'priority', label: 'Priority' },
  { key: 'health', label: 'Health' },
  { key: 'lead', label: 'Lead' },
  { key: 'target', label: 'Target date' },
  { key: 'progress', label: 'Progress' },
];

type FieldKey = 'status' | 'health' | 'teamId' | 'leadId';

/** One filter of the page: its name and what can be chosen, the first being "anything". */
type FilterField = { key: FieldKey; name: string; options: readonly { value: string; label: string }[] };

/**
 * Every project the person can see (#696), `/{workspace}/projects`: a table sorted by a column and narrowed by status,
 * health, team and lead, which the header's "Filter" sets and the chips over the table take off. Archived projects, and
 * the "Triage" each team starts with, are left out until asked for; an owner or admin unarchives one from its row. A phone has no room for the table: there
 * each project is a row of two lines and the sort is a menu of the header. It reads the local copy, so it works
 * offline. The sort and filters are remembered.
 */
export function ProjectsPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const rows = useProjectList(identity?.userId);
  const manages = isWorkspaceAdmin(useWorkspaceRole(identity?.userId));
  const phone = usePhone();
  // Remembered per browser and workspace (#775): what was stored, until something is changed here.
  const workspaceId = identity?.workspaceId;
  const stored = useMemo(() => (workspaceId ? readProjectsView(workspaceId) : DEFAULT_PROJECTS_VIEW), [workspaceId]);
  const [changed, setChanged] = useState<{ workspaceId: string; view: ProjectsView } | null>(null);
  const view = changed && changed.workspaceId === workspaceId ? changed.view : stored;

  const fields = useMemo((): readonly FilterField[] => {
    const byName = (a: [string, string | null], b: [string, string | null]) => (a[1] ?? '').localeCompare(b[1] ?? '');
    const teams = new Map(rows.map((row) => [row.project.team_id, row.teamName]));
    const leads = new Map(rows.flatMap((row) => (row.project.lead_id ? [[row.project.lead_id, row.leadName]] : [])));
    return [
      {
        key: 'status',
        name: 'Status',
        options: [
          { value: '', label: 'Any status' },
          ...PROJECT_STATUSES.map((value) => ({ value, label: projectStatusNames[value] })),
        ],
      },
      {
        key: 'health',
        name: 'Health',
        options: [
          { value: '', label: 'Any health' },
          ...PROJECT_HEALTHS.map((value) => ({ value, label: healthNames[value] })),
          { value: 'none', label: 'No updates' },
        ],
      },
      {
        key: 'teamId',
        name: 'Team',
        options: [
          { value: '', label: 'Any team' },
          ...[...teams].sort(byName).map(([value, label]) => ({ value, label: label ?? '' })),
        ],
      },
      {
        key: 'leadId',
        name: 'Lead',
        options: [
          { value: '', label: 'Any lead' },
          { value: 'none', label: 'No lead' },
          ...[...leads].sort(byName).map(([value, label]) => ({ value, label: label ?? 'Someone' })),
        ],
      },
    ];
  }, [rows]);

  // A remembered team or lead that no project has any more narrows nothing: its menu could not show it.
  const filters = useMemo((): ProjectListFilters => {
    const known = (key: FieldKey) =>
      fields.find((field) => field.key === key)?.options.some((option) => option.value === view.filters[key]) === true;
    return {
      ...view.filters,
      teamId: known('teamId') ? view.filters.teamId : '',
      leadId: known('leadId') ? view.filters.leadId : '',
    };
  }, [fields, view.filters]);

  const { sort } = view;
  const remember = useCallback(
    (next: ProjectsView) => {
      if (!workspaceId) return;
      setChanged({ workspaceId, view: next });
      writeProjectsView(workspaceId, next);
    },
    [workspaceId],
  );
  const set = useCallback(
    (change: Partial<ProjectListFilters>) => remember({ sort, filters: { ...filters, ...change } }),
    [remember, sort, filters],
  );
  const chips = useMemo(
    () => [
      ...fields.flatMap((field) =>
        filters[field.key] === ''
          ? []
          : [
              {
                key: field.key,
                field: field.name,
                value: field.options.find((option) => option.value === filters[field.key])?.label ?? '',
                onRemove: () => set({ [field.key]: '' }),
              },
            ],
      ),
      ...(filters.archived
        ? [{ key: 'archived', field: 'Show', value: 'Archived', onRemove: () => set({ archived: false }) }]
        : []),
      ...(filters.triage
        ? [{ key: 'triage', field: 'Show', value: 'Triage projects', onRemove: () => set({ triage: false }) }]
        : []),
    ],
    [fields, filters, set],
  );

  const shown = sortProjects(filterProjects(rows, filters), sort);
  const ready = Boolean(identity) && status === 'ready' && (rows.length > 0 || sync.hasCopy);
  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, ready ? shown.map((row) => row.project.id) : null);

  // A copy that has not had its first pull holds no project yet: not "no projects".
  if (!ready) {
    return <ShellPlaceholder title={TITLE} />;
  }

  const sortBy = (key: ProjectSortKey) =>
    remember({ filters: view.filters, sort: { key, descending: sort.key === key && !sort.descending } });

  return (
    <>
      <ShellHeader
        title={TITLE}
        actions={
          <>
            {phone && <SortMenu sort={sort} onChange={(next) => remember({ filters: view.filters, sort: next })} />}
            <FilterMenu fields={fields} filters={filters} onChange={set} />
            {manages && <NewProject workspace={workspace} />}
          </>
        }
      />
      <ShellContent className="flex flex-col">
        <FilterChipsBar chips={chips} onClear={() => remember({ sort, filters: NO_FILTERS })} />
        <div className="relative flex min-h-48 flex-1 flex-col">
          {/* Over the list, so the rows on their way out fade where they were. */}
          {shown.length === 0 && (
            <EmptyState
              {...(isNarrowed(filters)
                ? {
                    kind: 'no-results' as const,
                    sentence: 'No projects match these filters.',
                    onClearFilters: () => remember({ sort, filters: NO_FILTERS }),
                  }
                : { kind: 'projects' as const })}
              className="absolute inset-0"
            />
          )}
          {/* Always there, so the last rows are seen to leave. */}
          <div ref={list} className={cx('relative shrink-0', !phone && 'overflow-x-auto')}>
            {shown.length === 0 ? null : phone ? (
              <ul aria-label={TITLE} className="flex flex-col">
                {shown.map((row) => (
                  <ProjectListItem key={row.project.id} workspace={workspace} row={row} manages={manages} />
                ))}
              </ul>
            ) : (
              <table className="w-full border-separate border-spacing-0 text-body">
                <caption className="sr-only">Projects</caption>
                <thead>
                  <tr>
                    {columns.map((column, index) => {
                      const sorted = sort.key === column.key;
                      return (
                        <th
                          key={column.key}
                          scope="col"
                          aria-sort={sorted ? (sort.descending ? 'descending' : 'ascending') : undefined}
                          className={cx(headCell, index === 0 && 'sticky left-0 z-10')}
                        >
                          <button
                            type="button"
                            onClick={() => sortBy(column.key)}
                            className="touch-target inline-flex items-center gap-1 rounded-xs outline-offset-2 motion-state hover:text-text-primary"
                          >
                            {column.label}
                            {sorted && <Icon as={sort.descending ? IconArrowDown : IconArrowUp} size={14} />}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <ProjectTableRow key={row.project.id} workspace={workspace} row={row} manages={manages} />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </ShellContent>
    </>
  );
}

/** The header's "Filter": a submenu per field, then whether archived and triage projects show. */
function FilterMenu({
  fields,
  filters,
  onChange,
}: {
  fields: readonly FilterField[];
  filters: ProjectListFilters;
  onChange: (change: Partial<ProjectListFilters>) => void;
}) {
  const sections: MenuSection[] = [
    {
      id: 'fields',
      items: fields.map((field) => ({
        id: field.key,
        label: field.name,
        submenu: field.options.map((option) => ({
          id: `${field.key}:${option.value}`,
          label: option.label,
          checked: filters[field.key] === option.value,
          exclusive: true,
          onSelect: () => onChange({ [field.key]: option.value }),
        })),
      })),
    },
    {
      id: 'switches',
      items: [
        {
          id: 'archived',
          label: 'Show archived',
          checked: filters.archived,
          onSelect: () => onChange({ archived: !filters.archived }),
        },
        {
          id: 'triage',
          label: 'Show triage projects',
          checked: filters.triage,
          onSelect: () => onChange({ triage: !filters.triage }),
        },
      ],
    },
  ];
  return <DropdownMenu trigger={<FilterMenuButton label="Filter projects" />} align="end" items={sections} />;
}

/** A phone's sort, where there are no column headers to press. */
function SortMenu({ sort, onChange }: { sort: ProjectSort; onChange: (sort: ProjectSort) => void }) {
  const sections: MenuSection[] = [
    {
      id: 'columns',
      label: 'Sort by',
      items: columns.map((column) => ({
        id: column.key,
        label: column.label,
        checked: sort.key === column.key,
        exclusive: true,
        onSelect: () => onChange({ ...sort, key: column.key }),
      })),
    },
    {
      id: 'direction',
      items: [
        {
          id: 'descending',
          label: 'Descending',
          checked: sort.descending,
          onSelect: () => onChange({ ...sort, descending: !sort.descending }),
        },
      ],
    },
  ];
  return (
    <DropdownMenu
      trigger={<IconButton icon={IconArrowsSort} label="Sort projects" size="small" className="size-11" />}
      align="end"
      items={sections}
    />
  );
}

const cell = cx(bodyCell, 'text-text-secondary');

type RowProps = { workspace: string; row: ProjectListRow; manages: boolean };

/** The project's name as its link, with what is said about it: private, and archived with the way back. */
function ProjectName({ workspace, row, manages, className }: RowProps & { className?: string }) {
  const { project } = row;
  return (
    <>
      <Link
        href={routes.projectOverview(workspace, project.prefix)}
        className={cx('truncate rounded-xs text-text-primary outline-offset-2', className)}
      >
        {project.name}
      </Link>
      {project.access === 'private' && <span className="sr-only">, private</span>}
      <Appear>
        {project.archived_at !== null && (
          <span className="motion-item [--collapse-gap:--spacing(2)]">
            {/* Over a phone row's link, which is stretched over it. */}
            <span className="relative flex items-center gap-2">
              <span className="text-small text-text-tertiary">Archived</span>
              {manages && <Unarchive project={project} />}
            </span>
          </span>
        )}
      </Appear>
    </>
  );
}

function ProjectTableRow({ workspace, row, manages }: RowProps) {
  const { project, health } = row;
  return (
    <tr data-motion-key={project.id} className="group/row">
      {/* It stays while the other columns scroll under it. */}
      <th scope="row" className={cx(bodyCell, 'sticky left-0 z-10 bg-surface-panel text-left font-normal')}>
        <span className="flex items-center gap-2">
          <ProjectGlyph project={project} />
          <ProjectName workspace={workspace} row={row} manages={manages} className="max-w-60 hover:underline" />
        </span>
      </th>
      <td className={cell}>{row.teamName}</td>
      <td className={cell}>{projectStatusNames[project.status]}</td>
      <td className={cell}>
        <span className="flex items-center gap-1.5">
          <PriorityIcon priority={project.priority} />
          <span
            className={cx('max-lg:sr-only', project.priority === issuePrioritySchema.enum.none && 'text-text-tertiary')}
          >
            {priorityNames[project.priority]}
          </span>
        </span>
      </td>
      <td className={cell}>
        {health ? <HealthBadge health={health} /> : <span className="text-text-tertiary">No updates</span>}
      </td>
      <td className={cell}>
        {project.lead_id && row.leadName ? (
          <span className="flex items-center gap-2">
            <Avatar name={row.leadName} userId={project.lead_id} size={20} aria-hidden />
            {/* A tablet has room for the picture. */}
            <span className="max-lg:sr-only">{row.leadName}</span>
          </span>
        ) : (
          <span className="text-text-tertiary">No lead</span>
        )}
      </td>
      <td className={cell}>{dayLabel(project.target_date) ?? <span className="text-text-tertiary">No date</span>}</td>
      <td className={cx(cell, 'tabular-nums')}>
        <span className="flex items-center gap-3">
          {row.total > 0 ? (
            <>
              <Progress row={row} className="w-24 max-lg:w-12" />
              <span aria-hidden className="text-small text-text-tertiary">
                {projectProgressText(row)}
              </span>
            </>
          ) : (
            <span className="text-text-tertiary">{progressSentence(row)}</span>
          )}
        </span>
      </td>
    </tr>
  );
}

/** A phone's row: the name and the health, under them what the table's other columns hold, on as many lines as it takes. */
function ProjectListItem({ workspace, row, manages }: RowProps) {
  const { project, health } = row;
  const facts = [
    row.teamName,
    projectStatusNames[project.status],
    project.priority === issuePrioritySchema.enum.none ? null : `${priorityNames[project.priority]} priority`,
    row.leadName,
    dayLabel(project.target_date),
    progressSentence(row),
  ].filter(Boolean);
  return (
    <li data-motion-key={project.id} className={cx(listRow, 'min-h-11 items-start py-2')}>
      {/* As high as the line of the name, which "Unarchive" makes higher. */}
      <span className={cx('flex shrink-0 items-center', manages && project.archived_at !== null ? 'h-7' : 'h-5')}>
        <ProjectGlyph project={project} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          {/* Stretched over the row, so a tap anywhere opens the project. */}
          <ProjectName
            workspace={workspace}
            row={row}
            manages={manages}
            className="min-w-0 text-body after:absolute after:inset-0"
          />
          <span className="flex-1" />
          {health && <HealthBadge health={health} />}
        </div>
        <p className="m-0 flex flex-wrap gap-x-1 text-small text-text-tertiary">
          {facts.map((fact, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: plain text in a fixed order, and a team and its lead can share a name
            <span key={index}>
              {fact}
              {index < facts.length - 1 && <span aria-hidden> ·</span>}
            </span>
          ))}
        </p>
        {row.total > 0 && <Progress row={row} className="mt-1 mb-0.5" />}
      </div>
    </li>
  );
}

function Progress({ row, className }: { row: ProjectListRow; className: string }) {
  return (
    <ProgressBar
      aria-label={`Progress of ${row.project.name}`}
      aria-valuetext={progressSentence(row)}
      value={Math.round((row.done / row.total) * 100)}
      className={className}
    />
  );
}

/** "New project" in the page header: the dialog the sidebar's "+" opens, for the first team until another is picked. */
function NewProject({ workspace }: { workspace: string }) {
  const router = useRouter();
  const { unavailable } = useConnectionGuard();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant="primary"
        size="small"
        icon={IconPlus}
        aria-haspopup="dialog"
        aria-disabled={unavailable ? true : undefined}
        onClick={() => !unavailable && setOpen(true)}
      >
        New project
      </Button>
      <LazyCreateProjectDialog
        open={open}
        onOpenChange={setOpen}
        teamId={undefined}
        returnFocus={button}
        onCreated={(prefix) => router.push(routes.project(workspace, prefix))}
      />
    </>
  );
}

function Unarchive({ project }: { project: SyncRow<'project'> }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const unarchive = async () => {
    const failure = await sendOverviewMutation(engine, 'project.unarchive', { project_id: project.id });
    toast(failure ?? `${project.name} was unarchived.`);
  };
  return (
    <Button
      size="small"
      aria-label={`Unarchive ${project.name}`}
      aria-disabled={unavailable ? true : undefined}
      onClick={() => void unarchive()}
    >
      Unarchive
    </Button>
  );
}
