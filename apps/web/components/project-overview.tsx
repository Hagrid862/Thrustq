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
        <div className="flex w-full max-w-720 flex-col gap-32 px-16 py-16 max-md:px-16">
          {archived && <ArchivedNotice projectId={project.id} manages={manages} />}
          <div className="flex flex-wrap items-center gap-16">
            {health ? (
              <HealthBadge health={health} />
            ) : (
              <span className="text-small text-text-tertiary">No updates</span>
            )}
            <span className="text-small text-text-tertiary">{progressSentence(progress)}</span>
            {points && <span className="text-small text-text-tertiary">{pointsLabel(points)}</span>}
          </div>
          <Properties project={project} readOnly={archived} />
          <Description project={project} readOnly={archived} />
          <ProjectInitiatives workspace={workspace} projectId={project.id} readOnly={archived} />
          <ProjectMilestones projectId={project.id} readOnly={archived} />
          <ProjectUpdates projectId={project.id} readOnly={archived} manages={manages} />
          <ProjectDocuments workspace={workspace} projectId={project.id} />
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
    <div className="flex flex-wrap items-center gap-12 rounded-12 border border-transparent bg-surface-raised p-12 shadow-card">
      <p className="min-w-0 flex-1 text-body text-text-secondary">This project is archived. It is read-only.</p>
      {manages && (
        <Button size="small" aria-disabled={unavailable ? true : undefined} onClick={() => void unarchive()}>
          Unarchive
        </Button>
      )}
    </div>
  );
}

function Properties({ project, readOnly }: { project: SyncRow<'project'>; readOnly: boolean }) {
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
    <section aria-labelledby="project-properties-heading" className="flex flex-col gap-8">
      <h2 id="project-properties-heading" className="text-section text-text-primary">
        Properties
      </h2>
      {!readOnly && unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
      <div className="grid grid-cols-2 gap-12 max-md:grid-cols-1">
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
