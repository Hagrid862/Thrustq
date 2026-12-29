'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconFlag, IconPlus, IconSquareRounded, IconTag, IconTriangle, IconUser, IconX } from '@tabler/icons-react';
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
import { toLocalInput } from '../lib/inbox/times';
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
import { Appear, Fold, useLeaving } from './appear';
import { assigneeOfValue, assigneeSections } from './assignee-picker';
import { Avatar } from './avatar';
import { Button } from './button';
import { DateInput } from './date-input';
import { EstimateChoice } from './estimate-picker';
import { Field } from './field';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { labelItems } from './labels-picker';
import { formDialog, scrimClass } from './overlay';
import { Picker } from './picker';
import { PriorityIcon, priorityNames } from './priority-icon';
import { priorityItems } from './priority-picker';
import { Select } from './select';
import { StatusIcon, statusNames } from './status-icon';
import { statusPicker } from './status-picker';
import { TextInput } from './text-input';
import { Textarea } from './textarea';
import { Toggle } from './toggle';

/** The row of a picker that presets nothing. */
const UNSET = 'unset';
const NO_PROJECT = 'none';

const UNITS: Record<RepeatUnit, string> = { day: 'days', week: 'weeks', month: 'months', year: 'years' };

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
  const subRows = useLeaving(form.subIssues, (sub) => String(sub.key));
  const subHeadingId = useId();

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
        <Dialog.Popup aria-modal="true" finalFocus={returnFocus} className={cx(formDialog, 'md:w-160')}>
          <Dialog.Title className="text-section text-text-primary">
            {template ? 'Edit template' : 'New template'}
          </Dialog.Title>
          <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
            <Field label="Template name" error={problems.name}>
              <TextInput
                autoComplete="off"
                autoFocus
                value={form.name}
                onChange={(event) => set({ name: event.target.value })}
              />
            </Field>
            {!template && (
              <Field label="For">
                <Select
                  value={form.teamId ?? ''}
                  onChange={(event) =>
                    // Another team may read the same number as another size.
                    set({
                      teamId: event.target.value || null,
                      projectId: null,
                      repeats: false,
                      estimate: null,
                      statusId: null,
                      subIssues: form.subIssues.map((sub) => ({ ...sub, estimate: null, statusId: null })),
                    })
                  }
                >
                  {places.map((place) => (
                    <option key={place.teamId ?? ''} value={place.teamId ?? ''}>
                      {place.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Issue title" hint="Optional. The template’s name is used by a repeat without one.">
              <TextInput
                autoComplete="off"
                maxLength={ISSUE_TITLE_MAX_LENGTH}
                value={form.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </Field>
            <Field label="Description" hint="Markdown">
              <Textarea
                maxLength={MARKDOWN_MAX_LENGTH}
                value={form.description}
                onChange={(event) => set({ description: event.target.value })}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              {form.teamId !== null && (
                <Picker
                  label="Project"
                  placeholder="Find a project…"
                  items={[
                    { value: NO_PROJECT, label: 'No project' },
                    ...projects.map((entry) => ({ value: entry.id, label: entry.name })),
                  ]}
                  value={form.projectId ?? NO_PROJECT}
                  onValueChange={pickProject}
                  trigger={
                    <Button size="small" icon={IconSquareRounded} aria-label={`Project: ${projectName ?? 'none'}`}>
                      <span className="max-w-50 truncate">{projectName ?? 'Project'}</span>
                    </Button>
                  }
                />
              )}
              <PresetChips name="" preset={form} onChange={set} {...chips} />
            </div>
            <Problem outer="-mt-4">{problems.project}</Problem>
            <Field
              label="Due in days"
              hint="Optional. Counted from the day the issue is made."
              error={problems.dueInDays}
            >
              <TextInput
                inputMode="numeric"
                autoComplete="off"
                value={form.dueInDays}
                onChange={(event) => set({ dueInDays: event.target.value })}
                className="max-w-30"
              />
            </Field>

            <section aria-labelledby={subHeadingId} className="flex flex-col gap-2">
              <h3 id={subHeadingId} className="text-small-medium text-text-secondary">
                Sub-issues
              </h3>
              {subRows.map(({ key, item: sub }) => {
                const index = sub ? form.subIssues.indexOf(sub) : 0;
                return (
                  <Appear key={key}>
                    {sub && (
                      <div className="-mt-2 motion-fold motion-fold-bleed [--fold-bleed:100vmax]">
                        <div>
                          <div className="animate-appear pt-2">
                            <div className="flex flex-col gap-2 rounded-lg border border-border-default p-3">
                              <div className="flex items-center gap-2">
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
                                  onClick={() =>
                                    set({ subIssues: form.subIssues.filter((entry) => entry.key !== sub.key) })
                                  }
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <PresetChips
                                  name={`Sub-issue ${index + 1} `}
                                  preset={sub}
                                  onChange={(change) => setSub(sub.key, change)}
                                  {...chips}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </Appear>
                );
              })}
              <Problem outer="-mt-2" inner="pt-2">
                {problems.subIssues}
              </Problem>
              {form.subIssues.length < TEMPLATE_SUB_ISSUE_LIMIT && (
                <Button
                  type="button"
                  variant="text"
                  size="small"
                  icon={IconPlus}
                  className="self-start"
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
              <div className="flex flex-col gap-2">
                <Toggle
                  label="Repeat"
                  description="Creates the issue on a schedule, at the start of the day (UTC). Needs a project."
                  checked={form.repeats}
                  onChange={(event) => set({ repeats: event.currentTarget.checked })}
                />
                <Fold outer="-mt-2" className="pt-2">
                  {form.repeats && (
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="Every">
                        <TextInput
                          inputMode="numeric"
                          autoComplete="off"
                          value={form.every}
                          onChange={(event) => set({ every: event.target.value })}
                          className="w-16"
                        />
                      </Field>
                      <Field label="Unit">
                        <Select
                          value={form.unit}
                          onChange={(event) => set({ unit: repeatUnitSchema.parse(event.target.value) })}
                        >
                          {repeatUnitSchema.options.map((unit) => (
                            <option key={unit} value={unit}>
                              {UNITS[unit]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Starting">
                        <DateInput
                          min={localDay(TEMPLATE_REPEAT_FROM_MIN)}
                          value={localDay(form.from) ?? null}
                          onValueChange={(day) => set({ from: day ? toLocalInput(day).slice(0, 10) : '' })}
                        />
                      </Field>
                    </div>
                  )}
                </Fold>
                <Problem outer="-mt-2" inner="pt-2">
                  {problems.repeat}
                </Problem>
              </div>
            )}

            <Problem outer="-mt-4">{error}</Problem>
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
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

/** The form keeps a day as `2026-12-31`; the field takes it as that day here, `null` while there is none. */
const localDay = (day: string) => (day ? new Date(`${day}T00:00`) : undefined);

/** What keeps the form from being sent, folding in where it belongs. The margins are those of the gap around it. */
function Problem({ children, outer, inner = 'pt-4' }: { children: ReactNode; outer: string; inner?: string }) {
  return (
    <Fold outer={outer} className={inner}>
      {children && (
        <p role="alert" className="text-small text-danger-text">
          {children}
        </p>
      )}
    </Fold>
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
            {preset.status && <StatusIcon status={preset.status} name={statusRow?.name} color={statusRow?.color} />}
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
            <span className="max-w-40 truncate">{assignee ? personLabel(assignee) : 'Assignee'}</span>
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
            <span className="max-w-40 truncate">{labelText}</span>
          </Button>
        }
      />
    </>
  );
}
