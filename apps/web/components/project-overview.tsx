'use client';

import { IconPlayerPause } from '@tabler/icons-react';
import {
  issuePrioritySchema,
  isWorkspaceAdmin,
  type ParsedMutationArgs,
  type ProjectIcon,
  type ProjectStatus,
  type SyncRow,
} from '@thrustq/shared';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { progressText } from '../lib/project/format';
import { PROJECT_STATUSES, projectStatusNames, sendOverviewMutation } from '../lib/project/overview';
import { pointsLabel } from '../lib/project/progress';
import {
  useProjectByPrefix,
  useProjectHealth,
  useProjectPoints,
  useProjectProgress,
  useProjectViewers,
  useRow,
  useStoreStatus,
  useUser,
  useWorkspaceRole,
} from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { tallButtonsOnPhone } from './header-button';
import { HealthBadge } from './health-badge';
import { Icon } from './icon';
import { ProjectDocuments } from './place-documents';
import { PriorityIcon, priorityNames } from './priority-icon';
import { ProgressBar } from './progress-bar';
import { ProjectActions, ProjectBreadcrumb, ProjectTabs } from './project-header';
import { ProjectGlyph } from './project-icon';
import { ProjectInitiatives } from './project-initiatives';
import { ProjectMilestones } from './project-milestones';
import { ProjectUpdates } from './project-updates';
import { DescriptionSection, useSent } from './property-fields';
import {
  detailColumnClass,
  detailGridClass,
  PropertyList,
  PropertyRow,
  propertyCardClass,
  ValueText,
} from './property-list';
import { AppearanceRow, ChoiceRow, DateRow, PersonRow } from './property-rows';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { StatusIcon } from './status-icon';

const TITLE = 'Project overview';

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The project prefix of the address, already checked to be one. */
  prefix: string;
};

/**
 * A project's overview (#696), `/{workspace}/project/ACM/overview`: its description and properties (status, priority,
 * lead, dates, icon and color), its initiatives, milestones and updates. Anyone who sees the project changes them, with a
 * connection; an archived project is read-only. A project the person can't see is Not found like one that doesn't exist
 * (D3), once the copy has had its first pull.
 */
export function ProjectOverview({ workspace, prefix }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const project = useProjectByPrefix(prefix, identity?.userId);

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (!project) return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  return <Overview key={project.id} workspace={workspace} project={project} userId={identity.userId} />;
}

type Change = Omit<ParsedMutationArgs<'project.set_overview'>, 'project_id'>;

/** Sends one change of the overview, and says when the server didn't take it. Answers whether it did. */
function useSetOverview(projectId: string) {
  const engine = useSyncEngine();
  return async (change: Change): Promise<boolean> => {
    const failure = await sendOverviewMutation(engine, 'project.set_overview', { project_id: projectId, ...change });
    if (failure) toast(failure);
    return failure === null;
  };
}

function Overview({ workspace, project, userId }: { workspace: string; project: SyncRow<'project'>; userId: string }) {
  const team = useRow('team', project.team_id);
  const manages = isWorkspaceAdmin(useWorkspaceRole(userId));
  const archived = project.archived_at !== null;

  return (
    <>
      <ShellHeader
        title={<ProjectBreadcrumb workspace={workspace} team={team} project={project} />}
        pages={<ProjectTabs workspace={workspace} prefix={project.prefix} current="overview" />}
        actions={<ProjectActions projectId={project.id} filterable={false} />}
      />
      <ShellContent>
        <div className={detailGridClass}>
          {/* The name over the page, as on an initiative's; the header's breadcrumb is the heading. */}
          <p
            className={cx(
              'flex min-w-0 items-center gap-12 text-issue-title text-text-primary lg:row-start-1',
              detailColumnClass,
            )}
          >
            <ProjectGlyph project={project} />
            <span className="min-w-0 wrap-anywhere">{project.name}</span>
          </p>
          <Properties project={project} readOnly={archived} />
          {/* Under the properties in one column; beside them from 1024 px, where they are docked to the right. */}
          <div className={cx('flex min-w-0 flex-col gap-32 lg:row-start-2', detailColumnClass, tallButtonsOnPhone)}>
            {archived && <ArchivedNotice projectId={project.id} manages={manages} />}
            <Description project={project} readOnly={archived} />
            <ProjectInitiatives workspace={workspace} projectId={project.id} readOnly={archived} />
            <ProjectMilestones projectId={project.id} readOnly={archived} />
            <ProjectUpdates projectId={project.id} readOnly={archived} manages={manages} />
            <ProjectDocuments workspace={workspace} projectId={project.id} />
          </div>
        </div>
      </ShellContent>
    </>
  );
}

function ArchivedNotice({ projectId, manages }: { projectId: string; manages: boolean }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const unarchive = async () => {
    const failure = await sendOverviewMutation(engine, 'project.unarchive', { project_id: projectId });
    toast(failure ?? 'The project was unarchived.');
  };
  return (
    <div className="flex flex-wrap items-center gap-12 rounded-12 border border-transparent bg-surface-raised p-16 shadow-card">
      <p className="min-w-0 flex-1 text-body text-text-secondary">This project is archived. It is read-only.</p>
      {manages && (
        <Button size="small" aria-disabled={unavailable ? true : undefined} onClick={() => void unarchive()}>
          Unarchive
        </Button>
      )}
    </div>
  );
}

const statusIcons: Record<ProjectStatus, ReactNode> = {
  backlog: <StatusIcon status="backlog" />,
  planned: <StatusIcon status="todo" />,
  in_progress: <StatusIcon status="in_progress" />,
  paused: <Icon as={IconPlayerPause} className="shrink-0 text-text-secondary" />,
  completed: <StatusIcon status="done" />,
  canceled: <StatusIcon status="canceled" />,
};

const statusChoices = PROJECT_STATUSES.map((value) => ({
  value,
  label: projectStatusNames[value],
  leading: statusIcons[value],
}));

const priorityChoices = issuePrioritySchema.options.map((value) => ({
  value,
  label: priorityNames[value],
  leading: <PriorityIcon priority={value} />,
}));

/** How the project is doing, then what can be changed about it: the card beside the page's text. */
function Properties({ project, readOnly }: { project: SyncRow<'project'>; readOnly: boolean }) {
  const set = useSetOverview(project.id);
  const { unavailable } = useConnectionGuard();
  const disabled = readOnly || Boolean(unavailable);
  const viewers = useProjectViewers(project.id);
  const lead = useUser(project.lead_id);
  const health = useProjectHealth(project.id);
  const progress = useProjectProgress(project.id);
  const points = useProjectPoints(project.id);

  const [status, setStatus] = useSent(project.status, (value) => set({ status: value }));
  const [priority, setPriority] = useSent(project.priority, (value) => set({ priority: value }));
  const [leadId, setLead] = useSent(project.lead_id, (value) => set({ lead_id: value }));
  const [startDate, setStartDate] = useSent(project.start_date, (value) => set({ start_date: value }));
  const [targetDate, setTargetDate] = useSent(project.target_date, (value) => set({ target_date: value }));
  const [icon, setIcon] = useSent(project.icon, (value) => set({ icon: value as ProjectIcon | null }));
  const [color, setColor] = useSent(project.color, (value) => set({ color: value }));

  return (
    <section
      aria-labelledby="project-properties-heading"
      className={cx('flex flex-col gap-8 lg:row-span-2', propertyCardClass)}
    >
      <h2 id="project-properties-heading" className="sr-only">
        Properties
      </h2>
      <PropertyList
        summary={
          <>
            {health && <HealthBadge health={health} />}
            <span className="truncate tabular-nums">{progressText(progress)}</span>
          </>
        }
      >
        <PropertyRow name="Health">
          <ValueText>
            {health ? <HealthBadge health={health} /> : <span className="text-text-tertiary">No updates</span>}
          </ValueText>
        </PropertyRow>
        <PropertyRow name="Progress">
          <ValueText>
            <ProgressBar label="Progress of the project" {...progress} className="w-40" />
            <span className="truncate tabular-nums">{progressText(progress)}</span>
          </ValueText>
        </PropertyRow>
        {points && (
          <PropertyRow name="Points">
            <ValueText className="tabular-nums text-text-primary">{pointsLabel(points)}</ValueText>
          </PropertyRow>
        )}
        <ChoiceRow name="Status" value={status} choices={statusChoices} onChange={setStatus} disabled={disabled} />
        <ChoiceRow
          name="Priority"
          value={priority}
          choices={priorityChoices}
          onChange={setPriority}
          disabled={disabled}
        />
        <PersonRow
          name="Lead"
          person={lead}
          people={viewers}
          value={leadId}
          nobody="No lead"
          onChange={setLead}
          disabled={disabled}
        />
        <DateRow name="Start date" value={startDate} onChange={setStartDate} disabled={disabled} />
        <DateRow name="Target date" value={targetDate} onChange={setTargetDate} disabled={disabled} />
        <AppearanceRow
          icon={icon}
          color={color}
          onChange={(change) => {
            if (change.icon !== undefined) setIcon(change.icon);
            if (change.color !== undefined) setColor(change.color);
          }}
          disabled={disabled}
        />
      </PropertyList>
      {!readOnly && unavailable && <p className="px-8 text-small text-text-tertiary">{unavailable}</p>}
    </section>
  );
}

/** The project's description. */
function Description({ project, readOnly }: { project: SyncRow<'project'>; readOnly: boolean }) {
  const set = useSetOverview(project.id);
  const { unavailable } = useConnectionGuard();
  return (
    <DescriptionSection
      stored={project.description}
      readOnly={readOnly}
      unavailable={unavailable}
      save={(description) => set({ description })}
      headingId="project-description-heading"
      placeholder="What is this project about?"
    />
  );
}
