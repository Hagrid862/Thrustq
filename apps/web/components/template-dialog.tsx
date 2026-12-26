'use client';

import { Dialog } from '@base-ui/react/dialog';
import {
  IconFlag,
  IconPlus,
  IconSquareRounded,
  IconTag,
  IconTriangle,
  IconUser,
  IconUsers,
  IconX,
} from '@tabler/icons-react';
import {
  type EstimateScale,
  ISSUE_TITLE_MAX_LENGTH,
  type IssuePriority,
  MARKDOWN_MAX_LENGTH,
  type RepeatUnit,
  repeatUnitSchema,
  type SyncRow,
  statusOfIssue,
  TEMPLATE_REPEAT_FROM_MIN,
  TEMPLATE_SUB_ISSUE_LIMIT,
} from '@thrustq/shared';
import { type FormEvent, type ReactNode, type RefObject, useId, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { assigneeAfterMove } from '../lib/issue/create-issue';
import { estimateName } from '../lib/issue/estimate';
import { pickedLabels } from '../lib/issue/label-groups';
import { uuid7 } from '../lib/local-db/uuid7';
import { useTeamStatuses } from '../lib/status/use-statuses';
import {
  personLabel,
  Query,
  useLabels,
  useMoveTargets,
  useProjectViewers,
  useRow,
  useStore,
  useWorkspaceMembers,
} from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import {
  emptyPreset,
  fieldsOf,
  formOf,
  onlyAssignable,
  onlyKnownStatuses,
  type PresetForm,
  type TemplateForm,
  type TemplateProblems,
} from '../lib/template/form';
import { sendTemplateChange } from '../lib/template/templates';
import { useShowProblem } from '../lib/use-show-problem';
import { assigneeOfValue, assigneeSections } from './assignee-picker';
import { Avatar } from './avatar';
import { Button } from './button';
import { DateInput } from './date-picker';
import { DueInDaysChip } from './due-in-days-chip';
import { EstimateChoice } from './estimate-picker';
import { Field } from './field';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { labelItems } from './labels-picker';
import { MarkdownEditor } from './markdown-editor';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Picker } from './picker';
import { PriorityIcon, priorityNames } from './priority-icon';
import { priorityItems } from './priority-picker';
import { ProjectGlyph } from './project-icon';
import { SegmentedControl } from './segmented-control';
import { StatusIcon, statusNames } from './status-icon';
import { statusPicker } from './status-picker';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

/** The row of a picker that presets nothing. */
const UNSET = 'unset';
const NO_PROJECT = 'none';

const UNITS: Record<RepeatUnit, string> = { day: 'days', week: 'weeks', month: 'months', year: 'years' };
const unitOptions = repeatUnitSchema.options.map((value) => ({ value, label: UNITS[value] }));

/** The value of "For" that means the whole workspace. */
const WORKSPACE = 'workspace';

/** One issue of the template: its fields and its chips. */
const cardClass = 'flex flex-col gap-8 rounded-12 border border-transparent bg-surface-raised p-8 shadow-card';

type Props = {
  /** The template to edit, or `null` for a new one. */
  template: SyncRow<'issue_template'> | null;
  /** Where a new one can go: `null` is the workspace, which only owners get. */
  places: readonly { teamId: string | null; name: string }[];
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
};

/**
 * New and edit of an issue template (#703): its name, what it presets on the issue and its sub-issues, and when it
 * repeats. Online only; it stays open with the reason when refused.
 */
export function TemplateDialog({ template, places, onClose, returnFocus }: Props) {
  const engine = useSyncEngine();
  const store = useStore();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const identity = useSyncIdentity();
  const labels = useLabels();
  const targets = useMoveTargets(identity?.userId, '');
  const [form, setForm] = useState<TemplateForm>(() => formOf(template, places[0]?.teamId ?? null));
  const [problems, setProblems] = useState<TemplateProblems>({});
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const nextKey = useRef(form.subIssues.length);
  const subHeadingId = useId();
  const titleHintId = useId();
  const fields = useRef<HTMLDivElement>(null);
  const showProblem = useShowProblem(fields);

  const viewers = useProjectViewers(form.projectId ?? '');
  const members = useWorkspaceMembers(identity?.workspaceId ?? '');
  // With no project the issue's is chosen when the template is used, so any member can be preset.
  const people = useMemo(
    () => (form.projectId ? viewers : members.map((member) => member.user)),
    [form.projectId, viewers, members],
  );
  const projects = targets.find((target) => target.team.id === form.teamId)?.projects ?? [];
  const project = projects.find((entry) => entry.id === form.projectId);
  // An archived project can't be picked, but a template still names it until another is.
  const named = useRow('project', form.projectId);
  const projectName = project?.name ?? (named?.archived_at ? `${named.name} (archived)` : undefined);
  const shownProject = project ?? (named?.archived_at ? named : undefined);
  // A workspace template has no team, so it offers the six categories.
  const teamStatuses = useTeamStatuses(form.teamId);
  // A workspace template's team is known only when it is used, so it presets no estimate here.
  const scale = useRow('team', form.teamId)?.estimate_scale ?? 'none';

  const set = (change: Partial<TemplateForm>) => {
    setForm((current) => ({ ...current, ...change }));
    setProblems({});
    setError(undefined);
  };
  const setSub = (key: number, change: Partial<PresetForm>) =>
    set({ subIssues: form.subIssues.map((sub) => (sub.key === key ? { ...sub, ...change } : sub)) });

  const pickPlace = (value: string | null) => {
    if (value === null) return;
    const teamId = value === WORKSPACE ? null : value;
    if (teamId === form.teamId) return;
    // Another team may read the same number as another size.
    set({
      teamId,
      projectId: null,
      repeats: false,
      estimate: null,
      statusId: null,
      subIssues: form.subIssues.map((sub) => ({ ...sub, estimate: null, statusId: null })),
    });
  };
  const placeName = places.find((place) => place.teamId === form.teamId)?.name ?? 'none';

  const pickProject = (value: string | null) => {
    if (value === null) return;
    const projectId = value === NO_PROJECT ? null : value;
    const query = new Query(store);
    // Someone who can't see the new project is taken off, as in the create form.
    const assignee = (id: string | null) => (projectId ? assigneeAfterMove(query, projectId, id) : id);
    set({
      projectId,
      assigneeId: assignee(form.assigneeId),
      subIssues: form.subIssues.map((sub) => ({ ...sub, assigneeId: assignee(sub.assigneeId) })),
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || !online || !engine) return;
    const result = fieldsOf(onlyKnownStatuses(onlyAssignable(form, people), teamStatuses));
    if ('problems' in result) {
      setProblems(result.problems);
      showProblem();
      return;
    }
    sending.current = true;
    setPending(true);
    setError(undefined);
    const problem = template
      ? await sendTemplateChange(engine, 'issue_template.update', { template_id: template.id, ...result.fields })
      : await sendTemplateChange(engine, 'issue_template.create', {
          id: uuid7(),
          team_id: form.teamId,
          ...result.fields,
        });
    sending.current = false;
    setPending(false);
    if (problem === null) onClose();
    else setError(problem);
  };

  const chips = { people, myId: identity?.userId, labels, scale, teamStatuses };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex w-640 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
          )}
        >
          <div className="flex items-center justify-between gap-8">
            <Dialog.Title className="text-section text-text-primary">
              {template ? 'Edit template' : 'New template'}
            </Dialog.Title>
            <Dialog.Close render={<IconButton plain size="small" icon={IconX} label="Close" />} />
          </div>
          <form noValidate onSubmit={submit} className="flex min-h-0 flex-col">
            {/* Only this part scrolls, so Cancel and the submit stay in sight. The padding keeps the focus rings whole. */}
            <div
              ref={fields}
              className="relative -mx-16 mt-12 flex min-h-0 scroll-py-4 flex-col gap-16 overflow-y-auto px-16 py-4"
            >
              <Field label="Template name" error={problems.name}>
                <TextInput
                  autoComplete="off"
                  autoFocus
                  value={form.name}
                  onChange={(event) => set({ name: event.target.value })}
                />
              </Field>
              {!template && (
                <div>
                  <Picker
                    label="For"
                    placeholder="Who it is for…"
                    items={places.map((place) => ({ value: place.teamId ?? WORKSPACE, label: place.name }))}
                    value={form.teamId ?? WORKSPACE}
                    onValueChange={pickPlace}
                    trigger={
                      <Button size="small" icon={IconUsers} aria-label={`For: ${placeName}`} className="max-w-full">
                        <span className="truncate">For: {placeName}</span>
                      </Button>
                    }
                  />
                </div>
              )}
              {/* The issue as the "Create issue" dialog draws it: the title, the text, then its chips. */}
              <div className={cardClass}>
                <input
                  aria-label="Issue title"
                  aria-describedby={titleHintId}
                  placeholder="Issue title"
                  autoComplete="off"
                  maxLength={ISSUE_TITLE_MAX_LENGTH}
                  value={form.title}
                  onChange={(event) => set({ title: event.target.value })}
                  className="h-input w-full min-w-0 rounded-8 bg-transparent px-8 text-section text-text-primary placeholder:text-text-tertiary max-md:h-44"
                />
                <MarkdownEditor
                  bare
                  aria-label="Description"
                  placeholder="Add a description…"
                  maxLength={MARKDOWN_MAX_LENGTH}
                  value={form.description}
                  onChange={(description) => set({ description })}
                  // `Esc` is the dialog's: it closes it.
                  onEscape={() => {}}
                  className="px-8"
                />
                <p id={titleHintId} className="px-8 text-small text-text-tertiary">
                  Optional. A repeat without a title uses the template’s name.
                </p>
                <div className="flex flex-wrap items-center gap-8">
                  {form.teamId !== null && (
                    <Picker
                      label="Project"
                      placeholder="Find a project…"
                      items={[
                        { value: NO_PROJECT, label: 'No project' },
                        ...projects.map((entry) => ({
                          value: entry.id,
                          label: entry.name,
                          leading: <ProjectGlyph project={entry} />,
                        })),
                      ]}
                      value={form.projectId ?? NO_PROJECT}
                      onValueChange={pickProject}
                      trigger={
                        <Button size="small" aria-label={`Project: ${projectName ?? 'none'}`}>
                          {shownProject ? (
                            <ProjectGlyph project={shownProject} />
                          ) : (
                            <Icon as={IconSquareRounded} className="text-text-secondary" />
                          )}
                          <span className="max-w-200 truncate">{projectName ?? 'Project'}</span>
                        </Button>
                      }
                    />
                  )}
                  <PresetChips name="" preset={form} onChange={set} {...chips} />
                  <DueInDaysChip value={form.dueInDays} onChange={(dueInDays) => set({ dueInDays })} />
                </div>
              </div>
              {problems.project && <Problem>{problems.project}</Problem>}
              {problems.dueInDays && <Problem>{problems.dueInDays}</Problem>}

              <section aria-labelledby={subHeadingId} className="flex flex-col gap-8">
                <h3 id={subHeadingId} className="text-small-medium text-text-secondary">
                  Sub-issues
                </h3>
                {form.subIssues.map((sub, index) => (
                  <div key={sub.key} className={cardClass}>
                    <div className="flex items-center gap-8">
                      <TextInput
                        aria-label={`Sub-issue ${index + 1} title`}
                        placeholder="Sub-issue title"
                        autoComplete="off"
                        // A row just added takes the cursor; the ones the template came with don't.
                        autoFocus={sub.key > (template?.sub_issues.length ?? 0)}
                        maxLength={ISSUE_TITLE_MAX_LENGTH}
                        value={sub.title}
                        onChange={(event) => setSub(sub.key, { title: event.target.value })}
                        className="min-w-0 flex-1"
                      />
                      <IconButton
                        type="button"
                        icon={IconX}
                        label={`Remove sub-issue ${index + 1}`}
                        onClick={() => set({ subIssues: form.subIssues.filter((entry) => entry.key !== sub.key) })}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-8">
                      <PresetChips
                        name={`Sub-issue ${index + 1} `}
                        preset={sub}
                        onChange={(change) => setSub(sub.key, change)}
                        {...chips}
                      />
                    </div>
                  </div>
                ))}
                {problems.subIssues && <Problem>{problems.subIssues}</Problem>}
                {form.subIssues.length < TEMPLATE_SUB_ISSUE_LIMIT && (
                  <Button
                    type="button"
                    variant="text"
                    size="small"
                    icon={IconPlus}
                    className="-ml-6 self-start"
                    onClick={() => {
                      nextKey.current += 1;
                      set({ subIssues: [...form.subIssues, { ...emptyPreset(), key: nextKey.current }] });
                    }}
                  >
                    Add sub-issue
                  </Button>
                )}
              </section>

              {form.teamId !== null && (
                <div className="flex flex-col gap-8">
                  <Toggle
                    label="Repeat"
                    description="Creates the issue on a schedule, at the start of the day (UTC). Needs a project."
                    checked={form.repeats}
                    onChange={(event) => set({ repeats: event.currentTarget.checked })}
                  />
                  {form.repeats && (
                    <div className="flex flex-wrap items-end gap-8">
                      <Field label="Every">
                        <TextInput
                          inputMode="numeric"
                          autoComplete="off"
                          value={form.every}
                          onChange={(event) => set({ every: event.target.value })}
                          className="w-64"
                        />
                      </Field>
                      <SegmentedControl
                        label="Unit"
                        options={unitOptions}
                        value={form.unit}
                        onValueChange={(unit) => set({ unit })}
                        className="min-h-input max-md:min-h-44"
                      />
                      <Field label="Starting">
                        <DateInput
                          label="Starting"
                          empty="Start date"
                          min={TEMPLATE_REPEAT_FROM_MIN}
                          value={form.from || null}
                          onChange={(from) => set({ from: from ?? '' })}
                          className="w-160"
                        />
                      </Field>
                    </div>
                  )}
                  {problems.repeat && <Problem>{problems.repeat}</Problem>}
                </div>
              )}
            </div>
            {error && (
              <div className="mt-12">
                <Problem>{error}</Problem>
              </div>
            )}
            <div className="mt-12 flex shrink-0 flex-wrap items-center justify-end gap-8">
              {!online && <p className="mr-auto text-small text-text-tertiary">{needsConnection}</p>}
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                aria-disabled={pending || !online ? true : undefined}
                aria-busy={pending}
              >
                {template ? 'Save' : 'Create template'}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-small text-danger-text">
      {children}
    </p>
  );
}

/** The status, priority, assignee and labels a preset gives its issue. `name` tells the sub-issues' chips apart. */
function PresetChips({
  name,
  preset,
  onChange,
  people,
  myId,
  labels,
  scale,
  teamStatuses,
}: {
  name: string;
  preset: PresetForm;
  onChange: (change: Partial<PresetForm>) => void;
  people: readonly SyncRow<'user'>[];
  myId: string | undefined;
  labels: readonly SyncRow<'label'>[];
  scale: EstimateScale;
  teamStatuses: readonly SyncRow<'team_status'>[];
}) {
  const statuses = statusPicker(teamStatuses);
  const statusRow = preset.status
    ? statusOfIssue(teamStatuses, { status: preset.status, status_id: preset.statusId })
    : undefined;
  const statusName = preset.status ? (statusRow?.name ?? statusNames[preset.status]) : null;
  const assignee = people.find((user) => user.id === preset.assigneeId);
  const chosen = labels.filter((label) => preset.labelIds.includes(label.id));
  const chip = (kind: string, value: string) => `${name}${name ? kind.toLowerCase() : kind}: ${value}`;
  const labelText =
    chosen.length === 0 ? 'Labels' : chosen.length === 1 ? (chosen[0]?.name ?? '') : `${chosen.length} labels`;

  return (
    <>
      <Picker
        label="Set status"
        placeholder="Set status…"
        items={[{ value: UNSET, label: 'No status' }, ...statuses.items]}
        value={preset.status ? (statusRow?.id ?? preset.status) : UNSET}
        onValueChange={(value) => {
          if (value === UNSET) onChange({ status: null, statusId: null });
          const choice = statuses.choiceOf(value);
          if (choice) onChange({ status: choice.category, statusId: choice.id ?? null });
        }}
        trigger={
          <Button size="small" aria-label={chip('Status', statusName ?? 'none')}>
            {/* Unset shows the Backlog icon, so the chip has one like the others. */}
            <StatusIcon status={preset.status ?? 'backlog'} name={statusRow?.name} color={statusRow?.color} />
            {statusName ?? 'Status'}
          </Button>
        }
      />
      <Picker
        label="Set priority"
        placeholder="Set priority…"
        items={[{ value: UNSET, label: 'Not set' }, ...priorityItems]}
        value={preset.priority ?? UNSET}
        onValueChange={(value) => {
          if (value !== null) onChange({ priority: value === UNSET ? null : (value as IssuePriority) });
        }}
        trigger={
          <Button size="small" aria-label={chip('Priority', preset.priority ? priorityNames[preset.priority] : 'none')}>
            {preset.priority ? <PriorityIcon priority={preset.priority} /> : <Icon as={IconFlag} />}
            {preset.priority ? priorityNames[preset.priority] : 'Priority'}
          </Button>
        }
      />
      {scale !== 'none' && (
        <EstimateChoice
          label="Set estimate"
          scale={scale}
          value={preset.estimate}
          onPick={(estimate) => onChange({ estimate })}
          trigger={
            <Button
              size="small"
              aria-label={chip('Estimate', preset.estimate === null ? 'none' : estimateName(scale, preset.estimate))}
            >
              <Icon as={IconTriangle} className="text-text-secondary" />
              {preset.estimate === null ? 'Estimate' : estimateName(scale, preset.estimate)}
            </Button>
          }
        />
      )}
      <Picker
        label="Assign to"
        placeholder="Assign to…"
        items={assigneeSections(people, myId, preset.assigneeId)}
        value={preset.assigneeId ?? 'none'}
        onValueChange={(value) => {
          const next = value === null ? undefined : assigneeOfValue(value, myId);
          if (next !== undefined) onChange({ assigneeId: next });
        }}
        trigger={
          <Button size="small" aria-label={chip('Assignee', assignee ? personLabel(assignee) : 'Unassigned')}>
            {assignee ? (
              <Avatar name={personLabel(assignee)} userId={assignee.id} size={16} aria-hidden />
            ) : (
              <Icon as={IconUser} className="text-text-secondary" />
            )}
            <span className="max-w-160 truncate">{assignee ? personLabel(assignee) : 'Assignee'}</span>
          </Button>
        }
      />
      <Picker
        multiple
        label="Add labels"
        placeholder="Add labels…"
        items={labelItems(labels)}
        value={preset.labelIds}
        onValueChange={(next) => onChange({ labelIds: pickedLabels(labels, preset.labelIds, next) })}
        trigger={
          <Button size="small" aria-label={chip('Labels', chosen.length === 0 ? 'none' : labelText)}>
            <Icon as={IconTag} className="text-text-secondary" />
            <span className="max-w-160 truncate">{labelText}</span>
          </Button>
        }
      />
    </>
  );
}
