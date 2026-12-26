'use client';

import { IconArrowDown, IconArrowUp } from '@tabler/icons-react';
import { issuePrioritySchema, isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { dayLabel, progressSentence } from '../lib/project/format';
import { healthNames } from '../lib/project/health';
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
import { PROJECT_HEALTHS, PROJECT_STATUSES, projectStatusNames, sendOverviewMutation } from '../lib/project/overview';
import { routes } from '../lib/routes';
import { type ProjectListRow, useProjectList, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Field } from './field';
import { HealthBadge } from './health-badge';
import { Icon } from './icon';
import { PriorityIcon, priorityNames } from './priority-icon';
import { ProjectGlyph } from './project-icon';
import { Select } from './select';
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
 * Every project the person can see (#696), `/{workspace}/projects`: a table sorted by a column and narrowed by status,
 * health, team and lead. Archived projects are left out until asked for; an owner or admin unarchives one from its row.
 * It reads the local copy, so it works offline. The sort and filters are remembered.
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
  const byName = (a: [string, string | null], b: [string, string | null]) => (a[1] ?? '').localeCompare(b[1] ?? '');

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <div className="flex flex-col gap-16 px-16 py-16">
          <div className="flex flex-wrap items-end gap-12">
            <Field label="Status" className="w-160 max-md:grow">
              <Select
                value={filters.status}
                onChange={(event) => set({ status: event.target.value as ProjectListFilters['status'] })}
              >
                <option value="">Any status</option>
                {PROJECT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {projectStatusNames[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Health" className="w-160 max-md:grow">
              <Select
                value={filters.health}
                onChange={(event) => set({ health: event.target.value as ProjectListFilters['health'] })}
              >
                <option value="">Any health</option>
                {PROJECT_HEALTHS.map((value) => (
                  <option key={value} value={value}>
                    {healthNames[value]}
                  </option>
                ))}
                <option value="none">No updates</option>
              </Select>
            </Field>
            <Field label="Team" className="w-160 max-md:grow">
              <Select value={filters.teamId} onChange={(event) => set({ teamId: event.target.value })}>
                <option value="">Any team</option>
                {[...teams].sort(byName).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Lead" className="w-160 max-md:grow">
              <Select value={filters.leadId} onChange={(event) => set({ leadId: event.target.value })}>
                <option value="">Any lead</option>
                <option value="none">No lead</option>
                {[...leads].sort(byName).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name ?? 'Someone'}
                  </option>
                ))}
              </Select>
            </Field>
            <Checkbox
              label="Show archived"
              checked={filters.archived}
              onChange={(event) => set({ archived: event.target.checked })}
              className="pb-6 max-md:w-full max-md:pt-6"
            />
          </div>

          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-12 py-48">
              <p role="status" className="text-reading text-text-secondary">
                No projects match these filters.
              </p>
              <Button onClick={() => remember({ sort, filters: NO_FILTERS })}>Clear filters</Button>
            </div>
          ) : (
            <div className="relative -mx-16 overflow-x-auto">
              <table className="w-full border-collapse text-body [&_tr>*:first-child]:pl-16 [&_tr>*:last-child]:pr-16">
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
                          className="whitespace-nowrap px-8 py-6 text-left text-small-medium text-text-tertiary"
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
        </div>
      </ShellContent>
    </>
  );
}

const cell = 'whitespace-nowrap px-8 py-6 text-text-secondary';

function ProjectTableRow({ workspace, row, manages }: { workspace: string; row: ProjectListRow; manages: boolean }) {
  const { project, health } = row;
  return (
    <tr className="hover:bg-surface-hover max-md:h-44 [&>*:first-child]:rounded-l-8 [&>*:last-child]:rounded-r-8">
      <th scope="row" className="px-8 py-6 text-left font-normal">
        <span className="flex items-center gap-8">
          <ProjectGlyph project={project} />
          <Link
            href={routes.projectOverview(workspace, project.prefix)}
            className="touch-target min-w-0 max-w-240 rounded-4 text-text-primary outline-offset-2 hover:underline"
          >
            <span className="block truncate">{project.name}</span>
          </Link>
          {project.access === 'private' && <span className="sr-only">, private</span>}
          {project.archived_at !== null && (
            <>
              <span className="text-small text-text-tertiary">Archived</span>
              {manages && <Unarchive project={project} />}
            </>
          )}
        </span>
      </th>
      <td className={cell}>{row.teamName}</td>
      <td className={cell}>{projectStatusNames[project.status]}</td>
      <td className={cell}>
        <span className="flex items-center gap-6">
          <PriorityIcon priority={project.priority} />
          <span className={project.priority === issuePrioritySchema.enum.none ? 'text-text-tertiary' : undefined}>
            {priorityNames[project.priority]}
          </span>
        </span>
      </td>
      <td className={cell}>
        {health ? <HealthBadge health={health} /> : <span className="text-text-tertiary">No updates</span>}
      </td>
      <td className={cell}>{row.leadName ?? <span className="text-text-tertiary">No lead</span>}</td>
      <td className={cell}>{dayLabel(project.target_date) ?? <span className="text-text-tertiary">No date</span>}</td>
      <td className={`${cell} tabular-nums`}>{progressSentence(row)}</td>
    </tr>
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
