'use client';

import {
  issuePrioritySchema,
  isWorkspaceAdmin,
  labelColorSchema,
  type ParsedMutationArgs,
  type ProjectIcon,
  projectIconSchema,
  type SyncRow,
} from '@thrustq/shared';
import { cx } from '../lib/cx';
import { progressSentence } from '../lib/project/format';
import { PROJECT_STATUSES, projectStatusNames, sendOverviewMutation } from '../lib/project/overview';
import { pointsLabel } from '../lib/project/progress';
import {
  personLabel,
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
import { Appear } from './appear';
import { Button } from './button';
import { Field } from './field';
import { HealthBadge } from './health-badge';
import { ProjectDocuments } from './place-documents';
import { priorityNames } from './priority-icon';
import { ProjectActions, ProjectBreadcrumb, ProjectTabs } from './project-header';
import { projectIcons } from './project-icon';
import { ProjectInitiatives } from './project-initiatives';
import { ProjectMilestones } from './project-milestones';
import { ProjectUpdates } from './project-updates';
import { DateField, DescriptionSection, useSent } from './property-fields';
import { Select } from './select';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';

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
  const health = useProjectHealth(project.id);
  const progress = useProjectProgress(project.id);
  const points = useProjectPoints(project.id);
  const archived = project.archived_at !== null;

  return (
    <>
      <ShellHeader
        title={<ProjectBreadcrumb workspace={workspace} team={team} project={project} />}
        pages={<ProjectTabs workspace={workspace} prefix={project.prefix} current="overview" />}
        actions={<ProjectActions projectId={project.id} filterable={false} />}
      />
      <ShellContent>
        {/* As on the issue page (lurt.md): the text on the left, the properties in a tile at the right edge of the card,
            which stays in view while the page scrolls. Below 1024 px one column, with the tile above the text. */}
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-y-6 lg:grid-cols-[minmax(0,1fr)_18.75rem] lg:grid-rows-[auto_1fr] lg:gap-x-4">
          <div className="flex min-w-0 flex-col gap-4 px-4 pt-4 max-md:px-2">
            <Appear>
              {archived && (
                <div className="motion-fold">
                  <ArchivedNotice projectId={project.id} manages={manages} />
                </div>
              )}
            </Appear>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {health ? (
                <HealthBadge health={health} />
              ) : (
                <span className="text-small text-text-tertiary">No updates</span>
              )}
              <span className="text-small text-text-tertiary">{progressSentence(progress)}</span>
              {points && <span className="text-small text-text-tertiary">{pointsLabel(points)}</span>}
            </div>
          </div>
          <Properties
            project={project}
            readOnly={archived}
            // Under 1024 px no wider than the text below it.
            className="self-start max-lg:max-w-190 lg:sticky lg:top-0 lg:col-start-2 lg:row-span-2 lg:row-start-1"
          />
          <div className="flex min-w-0 max-w-190 flex-col gap-8 px-4 pb-6 max-md:px-2">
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
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-group-header py-2 pr-2 pl-4 forced-colors:border">
      <p className="min-w-0 flex-1 text-body text-text-secondary">This project is archived. It is read-only.</p>
      {manages && (
        <Button size="small" aria-disabled={unavailable ? true : undefined} onClick={() => void unarchive()}>
          Unarchive
        </Button>
      )}
    </div>
  );
}

function Properties({
  project,
  readOnly,
  className,
}: {
  project: SyncRow<'project'>;
  readOnly: boolean;
  className?: string;
}) {
  const set = useSetOverview(project.id);
  const { unavailable } = useConnectionGuard();
  const disabled = readOnly || Boolean(unavailable);
  const viewers = useProjectViewers(project.id);
  const lead = useUser(project.lead_id);

  const [status, setStatus] = useSent(project.status, (value) => set({ status: value }));
  const [priority, setPriority] = useSent(project.priority, (value) => set({ priority: value }));
  const [leadId, setLead] = useSent(project.lead_id, (value) => set({ lead_id: value }));
  const [icon, setIcon] = useSent(project.icon, (value) => set({ icon: value as ProjectIcon | null }));
  const [color, setColor] = useSent(project.color, (value) => set({ color: value }));

  return (
    <section
      aria-labelledby="project-properties-heading"
      className={cx('flex flex-col rounded-lg bg-surface-group-header p-2 forced-colors:border', className)}
    >
      <h2
        id="project-properties-heading"
        className="flex h-8 shrink-0 items-center px-2 text-body-medium font-semibold text-text-primary"
      >
        Properties
      </h2>
      <Appear>
        {!readOnly && Boolean(unavailable) && (
          <div className="motion-fold">
            <p className="px-2 pb-2 text-small text-text-tertiary">{unavailable}</p>
          </div>
        )}
      </Appear>
      <div className={propertyRows}>
        <Field label="Status">
          <Select
            value={status}
            disabled={disabled}
            onChange={(event) => setStatus(event.target.value as typeof status)}
          >
            {PROJECT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {projectStatusNames[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority">
          <Select
            value={priority}
            disabled={disabled}
            onChange={(event) => setPriority(event.target.value as typeof priority)}
          >
            {issuePrioritySchema.options.map((value) => (
              <option key={value} value={value}>
                {priorityNames[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Lead">
          <Select value={leadId ?? ''} disabled={disabled} onChange={(event) => setLead(event.target.value || null)}>
            <option value="">No lead</option>
            {/* A lead the list doesn't hold (not yet pulled) is still shown as the value. */}
            {lead && !viewers.some((user) => user.id === lead.id) && (
              <option value={lead.id}>{personLabel(lead)}</option>
            )}
            {viewers.map((user) => (
              <option key={user.id} value={user.id}>
                {personLabel(user)}
              </option>
            ))}
          </Select>
        </Field>
        <DateField
          label="Start date"
          value={project.start_date}
          disabled={disabled}
          save={(value) => set({ start_date: value })}
        />
        <DateField
          label="Target date"
          value={project.target_date}
          disabled={disabled}
          save={(value) => set({ target_date: value })}
        />
        <Field label="Icon">
          <Select value={icon ?? ''} disabled={disabled} onChange={(event) => setIcon(event.target.value || null)}>
            <option value="">Default</option>
            {projectIconSchema.options.map((value) => (
              <option key={value} value={value}>
                {projectIcons[value].name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Color">
          <Select
            value={color ?? ''}
            disabled={disabled}
            onChange={(event) => setColor((event.target.value || null) as typeof color)}
          >
            <option value="">Default</option>
            {labelColorSchema.options.map((value) => (
              <option key={value} value={value}>
                {`${value.charAt(0).toUpperCase()}${value.slice(1)}`}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </section>
  );
}

/**
 * Each field of the tile as a row, like the properties of an issue: its name on the left, its control beside it and what
 * the field says under the control. On the tile the controls are filled with the card's color.
 */
const propertyRows = cx(
  'flex flex-col gap-1',
  '[&>div]:grid [&>div]:grid-cols-[5.5rem_minmax(0,1fr)] [&>div]:items-center [&>div]:gap-x-2 [&>div]:gap-y-0.5',
  // The label has no line of its own here, so no space under it either; the message is what `Field` folds in.
  '[&>div>label]:mb-0 [&>div>label]:self-center [&>div>label]:pl-2',
  '[&>div>.motion-fold]:col-start-2 [&>div>.motion-fold]:pl-4 [&>div>.motion-fold>div>div]:pt-0',
  '[&_input]:bg-surface-panel [&_select]:bg-surface-panel',
);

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
