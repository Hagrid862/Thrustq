'use client';

import { IconArrowDown, IconArrowUp, IconFilter2, IconPlus, IconStack2 } from '@tabler/icons-react';
import { issuePrioritySchema, isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { dayLabel, progressSentence } from '../lib/project/format';
import {
  filterProjects,
  NO_FILTERS,
  type ProjectListFilters,
  type ProjectSortKey,
  sortProjects,
} from '../lib/project/list';
import {
  DEFAULT_PROJECTS_VIEW,
  type ProjectsView,
  readProjectsView,
  writeProjectsView,
} from '../lib/project/list-preference';
import { projectStatusNames, sendOverviewMutation } from '../lib/project/overview';
import { routes } from '../lib/routes';
import { type ProjectListRow, useProjectList, useStoreStatus, useTeams, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { usePhone } from '../lib/use-phone';
import { Avatar } from './avatar';
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { HeaderButton } from './header-button';
import { HealthBadge } from './health-badge';
import { Icon } from './icon';
import { LazyCreateProjectDialog } from './lazy-create-dialogs';
import { listHeadClass, listTableClass } from './list-head';
import { PriorityIcon, priorityNames } from './priority-icon';
import { ProgressBar } from './progress-bar';
import { ProjectFilterBar, ProjectFilterMenu } from './project-filters';
import { ProjectGlyph } from './project-icon';
import { ProjectStatusIcon } from './project-status-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellPlaceholder } from './shell-placeholder';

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

/**
 * Every project the person can see (#696), `/{workspace}/projects`: a table sorted by a column (on a phone, rows of two
 * lines) and narrowed by status, health, team and lead from the header's "Filter". Archived projects are left out until
 * asked for; an owner or admin unarchives one from its row, and makes a new one from the header. It reads the local
 * copy, so it works offline. The sort and filters are remembered.
 */
export function ProjectsPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const rows = useProjectList(identity?.userId);
  const manages = isWorkspaceAdmin(useWorkspaceRole(identity?.userId));
  // Remembered per browser and workspace (#775): what was stored, until something is changed here.
  const workspaceId = identity?.workspaceId;
  const stored = useMemo(() => (workspaceId ? readProjectsView(workspaceId) : DEFAULT_PROJECTS_VIEW), [workspaceId]);
  const [changed, setChanged] = useState<{ workspaceId: string; view: ProjectsView } | null>(null);
  const view = changed && changed.workspaceId === workspaceId ? changed.view : stored;
  const phone = usePhone();
  const router = useRouter();
  const allTeams = useTeams();
  const { online } = useConnectionGuard();
  const [creating, setCreating] = useState(false);
  const newProject = useRef<HTMLButtonElement>(null);

  // A copy that has not had its first pull holds no project yet: not "no projects".
  if (!identity || status !== 'ready' || (rows.length === 0 && !sync.hasCopy)) {
    return <ShellPlaceholder title={TITLE} />;
  }

  const teams = new Map(rows.map((row) => [row.project.team_id, row.teamName]));
  const leads = new Map(rows.flatMap((row) => (row.project.lead_id ? [[row.project.lead_id, row.leadName]] : [])));
  const { sort } = view;
  // A remembered team or lead that no project has any more narrows nothing: its picker could not show it.
  const { teamId, leadId } = view.filters;
  const filters: ProjectListFilters = {
    ...view.filters,
    teamId: teams.has(teamId) ? teamId : '',
    leadId: leadId === 'none' || leads.has(leadId) ? leadId : '',
  };
  const remember = (next: ProjectsView) => {
    setChanged({ workspaceId: identity.workspaceId, view: next });
    writeProjectsView(identity.workspaceId, next);
  };
  const shown = sortProjects(filterProjects(rows, filters), sort);
  const set = (change: Partial<ProjectListFilters>) => remember({ sort, filters: { ...filters, ...change } });
  const sortBy = (key: ProjectSortKey) =>
    remember({ filters: view.filters, sort: { key, descending: sort.key === key && !sort.descending } });
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const options = {
    teams: [...teams].map(([id, name]) => ({ id, name })).sort(byName),
    leads: [...leads].map(([id, name]) => ({ id, name: name ?? 'Someone' })).sort(byName),
  };
  const canCreate = manages && allTeams.length > 0;
  const createButton = (place: 'header' | 'empty' | 'banner') => {
    const Create = place === 'header' ? HeaderButton : Button;
    return (
      <Create
        ref={place === 'header' ? newProject : undefined}
        // The header's is the page's one primary button while the table is there.
        variant={place === 'banner' ? 'secondary' : 'primary'}
        icon={IconPlus}
        aria-haspopup="dialog"
        aria-disabled={online ? undefined : true}
        onClick={() => setCreating(true)}
      >
        New project
      </Create>
    );
  };

  return (
    <>
      <ShellHeader
        title={TITLE}
        actions={
          <>
            {rows.length > 0 && (
              <ProjectFilterMenu
                filters={filters}
                options={options}
                onChange={set}
                sorting={phone ? { sort, columns, onSort: sortBy } : undefined}
              />
            )}
            {canCreate && createButton('header')}
          </>
        }
      />
      <ShellContent>
        <div className={cx('flex flex-col gap-4 p-8', shown.length === 0 && 'min-h-full')}>
          <ProjectFilterBar filters={filters} options={options} onChange={set} />
          {rows.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-48">
              <EmptyBody
                icon={IconStack2}
                status
                sentence="No projects yet"
                hint="A project holds a team's issues for one goal."
              >
                {canCreate && createButton('empty')}
              </EmptyBody>
            </div>
          ) : shown.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-48">
              <EmptyBody
                icon={IconFilter2}
                status
                sentence="No projects match these filters"
                hint="Change the filters, or clear them."
              >
                <Button onClick={() => remember({ sort, filters: NO_FILTERS })}>Clear all filters</Button>
              </EmptyBody>
            </div>
          ) : phone ? (
            <ul aria-label={TITLE} className="m-0 flex list-none flex-col gap-2 p-0">
              {shown.map((row) => (
                <ProjectPhoneRow key={row.project.id} workspace={workspace} row={row} manages={manages} />
              ))}
            </ul>
          ) : (
            <div className="relative overflow-x-auto">
              <table className={listTableClass}>
                <caption className="sr-only">Projects</caption>
                <thead>
                  <tr>
                    {columns.map((column) => {
                      const sorted = sort.key === column.key;
                      return (
                        <th
                          key={column.key}
                          scope="col"
                          aria-sort={sorted ? (sort.descending ? 'descending' : 'ascending') : undefined}
                          className={cx(listHeadClass, 'whitespace-nowrap px-8 first:pl-16')}
                        >
                          <button
                            type="button"
                            onClick={() => sortBy(column.key)}
                            className="touch-target inline-flex items-center gap-4 rounded-4 outline-offset-2 hover:text-text-primary"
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
            </div>
          )}
          {/* A new workspace: its teams' Triage projects are the whole table, which says nothing about what to do. */}
          {canCreate &&
            shown.length > 0 &&
            rows.every((row) => allTeams.some((team) => team.default_project_id === row.project.id)) && (
              <EmptyBody
                compact
                icon={IconStack2}
                sentence="Only Triage projects so far"
                hint="A project holds a team's issues for one goal."
                className="mt-12"
              >
                {createButton('banner')}
              </EmptyBody>
            )}
        </div>
      </ShellContent>
      <LazyCreateProjectDialog
        open={creating}
        onOpenChange={setCreating}
        // This page is no team's: the dialog starts with the first one and lets the person pick.
        teamId={undefined}
        returnFocus={newProject}
        onCreated={(prefix) => router.push(routes.project(workspace, prefix))}
      />
    </>
  );
}

const cell = 'h-44 whitespace-nowrap px-8 text-text-secondary first:pl-16 group-hover/row:bg-surface-hover';

const muted = (text: string) => <span className="text-text-tertiary">{text}</span>;

/** The name as a link, with the prefix that tells apart projects of one name (every team has a "Triage"). */
function ProjectName({ workspace, row, manages }: { workspace: string; row: ProjectListRow; manages: boolean }) {
  const { project } = row;
  return (
    <span className="flex min-w-0 items-center gap-8">
      <ProjectGlyph project={project} />
      <Link
        href={routes.projectOverview(workspace, project.prefix)}
        className="touch-target min-w-0 max-w-240 rounded-4 text-text-primary outline-offset-2"
      >
        <span className="block truncate">{project.name}</span>
      </Link>
      <span className="shrink-0 text-small text-text-tertiary" translate="no">
        {project.prefix}
      </span>
      {project.access === 'private' && <span className="sr-only">, private</span>}
      {project.archived_at !== null && (
        <>
          <span className="shrink-0 rounded-full bg-surface-chip px-8 text-small text-text-tertiary">Archived</span>
          {manages && <Unarchive project={project} />}
        </>
      )}
    </span>
  );
}

function Lead({ row }: { row: ProjectListRow }) {
  const leadId = row.project.lead_id;
  if (!leadId || !row.leadName) return muted('No lead');
  return (
    <span className="flex min-w-0 items-center gap-6">
      <Avatar name={row.leadName} userId={leadId} size={16} aria-hidden />
      <span className="truncate">{row.leadName}</span>
    </span>
  );
}

function Status({ row }: { row: ProjectListRow }) {
  return (
    <span className="flex items-center gap-6">
      <ProjectStatusIcon status={row.project.status} />
      {projectStatusNames[row.project.status]}
    </span>
  );
}

function Progress({ row }: { row: ProjectListRow }) {
  return (
    <span className="flex items-center gap-8 tabular-nums">
      <ProgressBar done={row.done} total={row.total} className="w-64" />
      {progressSentence(row)}
    </span>
  );
}

function ProjectTableRow({ workspace, row, manages }: { workspace: string; row: ProjectListRow; manages: boolean }) {
  const { project, health } = row;
  return (
    <tr className="group/row [&>*:first-child]:rounded-l-8 [&>*:last-child]:rounded-r-8">
      <th scope="row" className={cx(cell, 'text-left font-normal')}>
        <ProjectName workspace={workspace} row={row} manages={manages} />
      </th>
      <td className={cell}>{row.teamName}</td>
      <td className={cell}>
        <Status row={row} />
      </td>
      <td className={cell}>
        <span className="flex items-center gap-6">
          <PriorityIcon priority={project.priority} />
          <span className={project.priority === issuePrioritySchema.enum.none ? 'text-text-tertiary' : undefined}>
            {priorityNames[project.priority]}
          </span>
        </span>
      </td>
      <td className={cell}>{health ? <HealthBadge health={health} /> : muted('No updates')}</td>
      <td className={cell}>
        <Lead row={row} />
      </td>
      <td className={cell}>{dayLabel(project.target_date) ?? muted('No date')}</td>
      <td className={cell}>
        <Progress row={row} />
      </td>
    </tr>
  );
}

/**
 * A phone's row, two fixed lines as an issue's: the name and health, then what the table's columns say (team, status,
 * priority, lead, target date) and the progress at the end. What doesn't fit whole is left to the project's page.
 */
function ProjectPhoneRow({ workspace, row, manages }: { workspace: string; row: ProjectListRow; manages: boolean }) {
  const { project, health } = row;
  const target = dayLabel(project.target_date);
  return (
    <li className="relative flex h-56 flex-col justify-center gap-2 rounded-8 px-8 hover:bg-surface-hover">
      <span className="flex min-w-0 items-center justify-between gap-8">
        <ProjectName workspace={workspace} row={row} manages={manages} />
        {health && <HealthBadge health={health} />}
      </span>
      <span className="flex min-w-0 items-center gap-12 pl-24 text-small text-text-tertiary">
        <span className="flex h-20 min-w-0 flex-1 flex-wrap items-center gap-x-12 overflow-hidden whitespace-nowrap">
          <span className="max-w-140 truncate leading-20">{row.teamName}</span>
          <Status row={row} />
          {project.priority !== issuePrioritySchema.enum.none && (
            <span className="flex h-20 items-center gap-4">
              <PriorityIcon priority={project.priority} />
              {priorityNames[project.priority]}
            </span>
          )}
          {row.leadName && project.lead_id && (
            <span className="flex h-20 items-center">
              <Avatar name={row.leadName} userId={project.lead_id} size={16} aria-hidden />
              <span className="sr-only">Lead: {row.leadName}</span>
            </span>
          )}
          {target && <span className="leading-20">{target}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-8 tabular-nums">
          <ProgressBar done={row.done} total={row.total} className="w-48" />
          {/* As wide as "No issues", so the bars of the rows stand under each other. */}
          <span aria-hidden className="min-w-56 text-right">
            {row.total === 0 ? 'No issues' : `${row.done}/${row.total}`}
          </span>
          <span className="sr-only">{progressSentence(row)}</span>
        </span>
      </span>
    </li>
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
      variant="text"
      aria-label={`Unarchive ${project.name}`}
      aria-disabled={unavailable ? true : undefined}
      onClick={() => void unarchive()}
    >
      Unarchive
    </Button>
  );
}
