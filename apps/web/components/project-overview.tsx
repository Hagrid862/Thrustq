'use client';

import {
  dateSchema,
  issuePrioritySchema,
  labelColorSchema,
  MARKDOWN_MAX_LENGTH,
  type ParsedMutationArgs,
  type ProjectIcon,
  projectIconSchema,
  type SyncRow,
} from '@thrustq/shared';
import { type ReactNode, useRef, useState } from 'react';
import {
  dayLabel,
  PROJECT_STATUSES,
  progressSentence,
  projectStatusNames,
  sendOverviewMutation,
} from '../lib/project/overview';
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
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { priorityNames } from './priority-icon';
import { ProjectActions, ProjectBreadcrumb, ProjectTabs } from './project-header';
import { projectIcons } from './project-icon';
import { ProjectMilestones } from './project-milestones';
import { ProjectUpdates } from './project-updates';
import { Select } from './select';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { TextInput } from './text-input';

const TITLE = 'Project overview';

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The project prefix of the address, already checked to be one. */
  prefix: string;
};

/**
 * A project's overview (#696), `/{workspace}/project/ACM/overview`: its description and properties (status, priority,
 * lead, dates, icon and color), its milestones and its updates. Anyone who sees the project changes them, with a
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

/**
 * The value a control shows: what the person chose until the pull brings the row (the mutation is online, so the row
 * doesn't change before that), and what the row says when it changes or the server refuses.
 */
function useSent<T>(stored: T, send: (value: T) => Promise<boolean>): [T, (value: T) => void] {
  const [sent, setSent] = useState<{ value: T; replaces: T } | null>(null);
  // The row moved on (our change or another's): it is the truth again, also if it later returns to the old value.
  if (sent && stored !== sent.replaces) setSent(null);
  const shown = sent && stored === sent.replaces ? sent.value : stored;
  const change = (value: T) => {
    if (value === shown) return;
    setSent({ value, replaces: stored });
    void send(value).then((taken) => {
      if (!taken) setSent(null);
    });
  };
  return [shown, change];
}

function Overview({ workspace, project, userId }: { workspace: string; project: SyncRow<'project'>; userId: string }) {
  const team = useRow('team', project.team_id);
  const owner = useWorkspaceRole(userId) === 'owner';
  const health = useProjectHealth(project.id);
  const progress = useProjectProgress(project.id);
  const points = useProjectPoints(project.id);
  const archived = project.archived_at !== null;

  return (
    <>
      <ShellHeader
        title={<ProjectBreadcrumb workspace={workspace} team={team} project={project} />}
        views={<ProjectTabs workspace={workspace} prefix={project.prefix} current="overview" />}
        actions={<ProjectActions projectId={project.id} filterable={false} />}
      />
      <ShellContent>
        <div className="flex w-full max-w-720 flex-col gap-32 px-24 py-24 max-md:px-16">
          {archived && <ArchivedNotice projectId={project.id} owner={owner} />}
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
          <ProjectMilestones projectId={project.id} readOnly={archived} />
          <ProjectUpdates projectId={project.id} readOnly={archived} owner={owner} />
        </div>
      </ShellContent>
    </>
  );
}

function ArchivedNotice({ projectId, owner }: { projectId: string; owner: boolean }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const unarchive = async () => {
    const failure = await sendOverviewMutation(engine, 'project.unarchive', { project_id: projectId });
    toast(failure ?? 'The project was unarchived.');
  };
  return (
    <div className="flex flex-wrap items-center gap-12 rounded-8 border border-border-default p-12">
      <p className="min-w-0 flex-1 text-body text-text-secondary">This project is archived. It is read-only.</p>
      {owner && (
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

/**
 * A date of the project, the browser's date input. A browser fires a change for every digit typed into the day, the
 * month or the year, so what is typed is sent only when the field is left or Enter is pressed: half a date is never
 * saved. A date picked without the keyboard is sent at once. Only a whole date is sent, and clearing it sends `null`.
 */
function DateField({
  label,
  value,
  disabled,
  save,
}: {
  label: string;
  value: string | null;
  disabled: boolean;
  save: (value: string | null) => Promise<boolean>;
}) {
  // Compared with the date last sent, not with the row's, which doesn't change until the pull brings it.
  const [sent, send] = useSent(value, save);
  const [typed, setTyped] = useState<string | null>(null);
  const typing = useRef(false);

  const commit = (text: string) => {
    const whole = text === '' || (Number(text.slice(0, 4)) >= 1000 && dateSchema.safeParse(text).success);
    if (!whole) return;
    setTyped(null);
    send(text || null);
  };

  return (
    <Field label={label} hint={dayLabel(value) ?? undefined}>
      <TextInput
        type="date"
        value={typed ?? sent ?? ''}
        disabled={disabled}
        onPointerDown={() => {
          typing.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') typing.current = true;
          else if (typed !== null) commit(typed);
        }}
        onChange={(event) => {
          setTyped(event.target.value);
          if (!typing.current) commit(event.target.value);
        }}
        onBlur={() => {
          typing.current = false;
          if (typed === null) return;
          // Half a date is dropped: the field shows the date it has again.
          setTyped(null);
          commit(typed);
        }}
      />
    </Field>
  );
}

/** The project's description: read as Markdown, edited behind "Edit" and saved with "Save". */
function Description({ project, readOnly }: { project: SyncRow<'project'>; readOnly: boolean }) {
  const set = useSetOverview(project.id);
  const { unavailable } = useConnectionGuard();
  const [draft, setDraft] = useState<string | null>(null);
  /** The description when Edit was clicked: the text the editor started with, and the row's. */
  const [base, setBase] = useState({ text: '', stored: '' });
  const [saving, setSaving] = useState(false);
  /** The text just saved, until the pull brings it. */
  const [saved, setSaved] = useState<{ text: string; replaces: string } | null>(null);
  if (saved && project.description !== saved.replaces) setSaved(null);
  const shown = saved && project.description === saved.replaces ? saved.text : project.description;

  const save = async () => {
    if (draft === null || saving || unavailable) return;
    // Nothing was changed here: sending it would put back the old text over what someone else wrote meanwhile.
    if (draft === base.text) {
      setDraft(null);
      return;
    }
    if (draft.length > MARKDOWN_MAX_LENGTH) {
      toast('This description is too long.');
      return;
    }
    setSaving(true);
    const taken = await set({ description: draft });
    setSaving(false);
    if (!taken) return;
    setSaved({ text: draft, replaces: project.description });
    setDraft(null);
  };

  // The row changed under the editor, and not to what the editor started with.
  const overwrites = project.description !== base.stored && project.description !== base.text;

  let body: ReactNode;
  if (draft !== null) {
    body = (
      <>
        <MarkdownEditor
          aria-label="Description"
          placeholder="What is this project about?"
          value={draft}
          onChange={setDraft}
          onSubmit={() => void save()}
        />
        {overwrites && (
          <p role="status" className="text-small text-text-secondary">
            The description changed while you were editing. Saving replaces the new text.
          </p>
        )}
        <div className="flex items-center gap-8">
          <Button size="small" aria-disabled={saving || unavailable ? true : undefined} onClick={() => void save()}>
            Save description
          </Button>
          <Button size="small" variant="text" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
        </div>
      </>
    );
  } else if (shown.trim() === '') {
    body = <p className="text-body text-text-tertiary">No description.</p>;
  } else {
    body = <LazyMarkdown>{shown}</LazyMarkdown>;
  }

  return (
    <section aria-labelledby="project-description-heading" className="flex flex-col gap-8">
      <div className="flex items-center justify-between gap-12">
        <h2 id="project-description-heading" className="text-section text-text-primary">
          Description
        </h2>
        {!readOnly && draft === null && (
          <Button
            size="small"
            aria-label="Edit description"
            onClick={() => {
              setBase({ text: shown, stored: project.description });
              setDraft(shown);
            }}
          >
            Edit
          </Button>
        )}
      </div>
      {body}
    </section>
  );
}
