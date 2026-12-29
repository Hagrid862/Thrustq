'use client';

import { Dialog } from '@base-ui/react/dialog';
import {
  IconCalendar,
  IconFlag,
  IconPaperclip,
  IconPlus,
  IconRefresh,
  IconSquareRounded,
  IconTag,
  IconTemplate,
  IconTriangle,
  IconUser,
} from '@tabler/icons-react';
import {
  cycleLabel,
  ISSUE_TITLE_MAX_LENGTH,
  isEstimateOnScale,
  labelColorSchema,
  MARKDOWN_MAX_LENGTH,
  nameSchema,
  statusOfIssue,
} from '@thrustq/shared';
import { type KeyboardEvent, type ReactElement, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useAttach } from '../lib/attachment/use-attach';
import { dueLabel } from '../lib/board/format-due';
import { cx } from '../lib/cx';
import { cycleRange } from '../lib/cycle/cycles';
import { useFindIssues } from '../lib/editor/issue-options';
import { isArchived } from '../lib/issue/archived';
import {
  announceCreated,
  assigneeAfterMove,
  createArgs,
  type Draft,
  hasContent,
  NUMBER_WAIT_MS,
  nextDraft,
  titleProblem,
  writeLastProject,
} from '../lib/issue/create-issue';
import { estimateName } from '../lib/issue/estimate';
import { pickedLabels } from '../lib/issue/label-groups';
import { addRelationArgs } from '../lib/issue/relations';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { matchesShortcut } from '../lib/shortcuts/definitions';
import { useShortcut } from '../lib/shortcuts/hooks';
import { isCurrentStatus } from '../lib/status/team-statuses';
import { useTeamStatuses } from '../lib/status/use-statuses';
import {
  personLabel,
  Query,
  selectStartsInTriage,
  useLabels,
  useMilestonesOf,
  useMoveTargets,
  useProjectViewers,
  useQuery,
  useRow,
  useStore,
  useUser,
  useWorkspaceRole,
} from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useCannotEditText, useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { REFUSED_FIELD_TEXT } from '../lib/sync/use-not-ready';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import {
  applyTemplate,
  removeTemplate,
  selectUsableTemplates,
  templateNote,
  templateSubIssues,
} from '../lib/template/apply';
import { toast } from '../lib/toast';
import { useContentHeight } from '../lib/use-content-height';
import { useKeptForm } from '../lib/use-kept-form';
import { mentionPeopleOf } from '../lib/use-mention-people';
import { Appear, Fold } from './appear';
import { assigneeOfValue, assigneeSections } from './assignee-picker';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { chipSlot, ParentChip, RelationChips } from './create-issue-links';
import { cycleSections, NO_CYCLE, useCycleChoices } from './cycle-picker';
import { DueDateChoice } from './due-date-picker';
import { EstimateChoice } from './estimate-picker';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { labelItems, nextLabelColor } from './labels-picker';
import { MarkdownEditor, type MarkdownEditorFiles } from './markdown-editor';
import { milestoneSections, NO_MILESTONE } from './milestone-picker';
import { modalSurface, scrimClass } from './overlay';
import { Picker } from './picker';
import { PriorityIcon, priorityNames } from './priority-icon';
import { priorityItems } from './priority-picker';
import { projectSections } from './project-sections';
import { RefusedChangeLine } from './refused-change';
import { StatusIcon, statusNames } from './status-icon';
import { statusPicker } from './status-picker';
import { Toggle } from './toggle';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The form as the opener leaves it: the project it goes to and the status a board column set (F7). */
  initial: Draft;
  /** What the form held when the app reloaded under it (#601): it opens with this, the details showing. */
  restored?: Draft;
  /**
   * Called when the toast's "Open" is pressed: the issue's ID (`WEB-43`), or `null` while it only has its UUID
   * (created offline), which `issueId` is.
   */
  onOpenIssue: (key: string | null, issueId: string) => void;
};

/** The first word of the chip's accessible name, so a screen reader hears what each chip changes. */
const chipName = (kind: string, value: string) => `${kind}: ${value}`;

/**
 * `create-issue` (components.md, F6 and F7): the quick create form on `overlay/scrim`, 640 wide at 18 % of the window
 * (the command menu's place). Collapsed: the title and a project chip, "Add details" `⇧Enter` and "Create issue"
 * `Enter`. Expanded: the description and the properties as chips that open the pickers (with the due date, the parent and
 * relations, #702), "Create more" and "Create issue" `⌘Enter`. "Create more" keeps the form open for the next issue.
 *
 * `⌘Enter` creates from any field, `Tab` in the collapsed title opens the project picker (type to filter, `Esc`
 * returns to the chip; a pick returns to the title, so `Enter` creates). Create waits for a title. The issue is in the local copy before `mutate` returns, so it
 * is in every matching list at once, online or not; the dialog closes then and a toast names the ID (`WEB-?`
 * offline). `Esc` closes an untouched form; with content it asks "Discard this issue?". Nothing is saved as a draft.
 * Mount a new one (a new `key`) for every opening: the form starts from `initial` each time, or from `restored`.
 */
export function CreateIssueDialog({ open, onOpenChange, initial, restored, onOpenIssue }: Props) {
  const needsConnection = useNeedsConnectionText();
  const cannotEdit = useCannotEditText();
  const cannotEditId = useId();
  const { stopped } = useSyncStatus();
  const refused = useRefusedChange();
  const store = useStore();
  const identity = useSyncIdentity();
  const myId = identity?.userId;
  // A guest can't make labels (#715).
  const guest = useWorkspaceRole(myId) === 'guest';
  const { canEdit, online, mutate } = useIssueMutation();
  const [draft, setDraft] = useState<Draft>(restored ?? initial);
  /** What the form holds that the person didn't put there: `initial`, and after "Create more" what stayed. */
  const [baseline, setBaseline] = useState<Draft>(initial);
  const [createMore, setCreateMore] = useState(false);
  const [expanded, setExpanded] = useState(restored !== undefined);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState('');
  const [openPicker, setOpenPicker] = useState<PickerName | null>(null);
  const sending = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  // Files added before the issue exists are the person's own until its description takes them (#701).
  const attach = useAttach({ workspaceId: identity?.workspaceId });
  const files = useRef<MarkdownEditorFiles>(null);
  const uploading = useRef(false);
  const focusDescription = useRef(false);
  /** A project was picked, not `Esc`: the collapsed form's focus goes back to the title, where `Enter` creates. */
  const projectPicked = useRef(false);
  const titleId = useId();

  const project = useRow('project', draft.projectId);
  const assignee = useUser(draft.assigneeId);
  const viewers = useProjectViewers(draft.projectId);
  const labels = useLabels();
  const cycleChoices = useCycleChoices(draft.projectId, draft.cycleId);
  const targets = useMoveTargets(myId, '');
  const templates = useQuery(`usable-templates:${myId}:${draft.projectId}`, (query) =>
    myId ? selectUsableTemplates(query, myId, draft.projectId) : [],
  );
  const template = templates.find((entry) => entry.id === draft.templateId);
  const problem = titleProblem(draft.title);
  const inert = problem !== null || !canEdit;

  const sections = useMemo(() => projectSections(targets, true), [targets]);
  /** The `@` picker lists who can see the project the issue goes to (P8). */
  const mentionPeople = useMemo(() => mentionPeopleOf(viewers), [viewers]);
  const findIssues = useFindIssues();
  const people = useMemo(() => assigneeSections(viewers, myId, draft.assigneeId), [viewers, myId, draft.assigneeId]);
  const labelRows = useMemo(() => labelItems(labels), [labels]);
  const cycleRows = useMemo(
    () => cycleSections(cycleChoices.cycles, cycleChoices.today),
    [cycleChoices.cycles, cycleChoices.today],
  );
  const chosenCycle = cycleChoices.cycles.find((cycle) => cycle.id === draft.cycleId);
  const milestones = useMilestonesOf(draft.projectId);
  const chosenMilestone = milestones.find((milestone) => milestone.id === draft.milestoneId);
  const milestoneRows = useMemo(() => milestoneSections(milestones), [milestones]);
  const scale = useEstimateScale(draft.projectId);
  const teamStatuses = useTeamStatuses(project?.team_id);
  const statuses = statusPicker(teamStatuses);
  // With no status chosen, an outsider's issue goes to the team's triage queue (#708): the chip says so.
  const triaged = useQuery(`starts-in-triage:${draft.projectId}`, (query) =>
    identity ? selectStartsInTriage(query, draft.projectId, identity.userId) : false,
  );
  const shownStatus = triaged && !draft.statusPicked && draft.status === 'backlog' ? 'triage' : draft.status;
  // Picked for another team, or for another category since: the category's first status stands.
  const statusRow = statusOfIssue(teamStatuses, { status: shownStatus, status_id: draft.statusId });
  // No status picked and the category's first one picked are the same choice: going back to it is no change to discard.
  const resolved = (of: typeof draft) => ({
    ...of,
    statusId: statusOfIssue(teamStatuses, { status: of.status, status_id: of.statusId })?.id ?? null,
  });
  const statusName = statusRow?.name ?? statusNames[shownStatus];
  const created = useRef(new Set<string>());
  const chosenLabels = labels.filter((label) => draft.labelIds.includes(label.id));
  const templateItems = useMemo(() => {
    const teamName = (teamId: string | null) =>
      teamId === null ? 'Workspace' : targets.find((target) => target.team.id === teamId)?.team.name;
    // Two teams may name theirs alike, and picking the other one moves the issue to its team.
    const twice = (name: string) => templates.filter((entry) => entry.name === name).length > 1;
    return [
      { value: NO_TEMPLATE, label: 'No template' },
      ...templates.map((entry) => ({
        value: entry.id,
        label: twice(entry.name) ? `${entry.name} · ${teamName(entry.team_id)}` : entry.name,
      })),
    ];
  }, [templates, targets]);

  // The page is about to load again: what is in the form waits in this tab and opens again. `CreateIssueProvider`
  // forgets it when the form closes.
  useKeptForm('issue', () => (open ? (hasContent(resolved(draft), resolved(baseline)) ? draft : 'empty') : null));

  // Expanding with "Add details" puts the caret in the description, where the person goes next.
  useEffect(() => {
    if (!expanded || !focusDescription.current) return;
    focusDescription.current = false;
    descriptionRef.current?.focus();
  }, [expanded]);

  // Focus goes to the chip first, so closing the picker (`Esc`) returns to it, not to where the key was pressed.
  const chips = useRef<Partial<Record<PickerName, HTMLButtonElement | null>>>({});
  const { viewport: chipsViewport, content: chipsContent } = useContentHeight();
  const chipRef = (name: PickerName) => (element: HTMLButtonElement | null) => {
    chips.current[name] = element;
  };
  const showPicker = (name: PickerName) => {
    chips.current[name]?.focus();
    // A key opens the picker without `onOpenChange`: an earlier pick must not decide where `Esc` goes now.
    if (name === 'project') projectPicked.current = false;
    setOpenPicker(name);
  };

  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));

  const expand = () => {
    if (expanded) return;
    focusDescription.current = true;
    setExpanded(true);
  };

  const pickProject = (value: string | null) => {
    projectPicked.current = true;
    const next = targets.flatMap((target) => target.projects).find((p) => p.id === value);
    if (!next || next.id === draft.projectId) return;
    // An assignee who can't see the new project is cleared, and the person is told (F6).
    const query = new Query(store);
    const assigneeId = assigneeAfterMove(query, next.id, draft.assigneeId);
    // A cycle belongs to one team (P2): going to a project of another team leaves the cycle behind, and says so.
    const cycleGone =
      draft.cycleId !== null && query.row('cycle', draft.cycleId)?.team_id !== query.row('project', next.id)?.team_id;
    // An estimate the new team's scale doesn't offer is left behind too.
    const nextScale = query.row('team', query.row('project', next.id)?.team_id ?? '')?.estimate_scale ?? 'none';
    const estimate = draft.estimate !== null && isEstimateOnScale(nextScale, draft.estimate) ? draft.estimate : null;
    const notes = [
      estimate === draft.estimate ? '' : `The estimate was removed: ${next.name} doesn't offer it.`,
      assigneeId === draft.assigneeId || !assignee
        ? ''
        : `${personLabel(assignee)} was unassigned: they can't see ${next.name}.`,
      cycleGone ? `The cycle was removed: it belongs to another team than ${next.name}.` : '',
      draft.milestoneId === null ? '' : 'The milestone was removed: it is in another project.',
      // A sub-issue is in its parent's project.
      draft.parentId === null ? '' : 'The parent was removed: it is in another project.',
    ];
    setNote(notes.filter(Boolean).join(' '));
    set({
      projectId: next.id,
      assigneeId,
      cycleId: cycleGone ? null : draft.cycleId,
      milestoneId: null,
      estimate,
      parentId: null,
    });
  };

  const pickAssignee = (value: string | null) => {
    if (value === null) return;
    const next = assigneeOfValue(value, myId);
    if (next === undefined) return;
    setNote('');
    set({ assigneeId: next });
  };

  const pickTemplate = (value: string | null) => {
    if (value === null || !myId) return;
    const query = new Query(store);
    const chosen = templates.find((entry) => entry.id === value);
    const next = chosen ? applyTemplate(query, myId, draft, chosen) : removeTemplate(query, draft);
    setNote(chosen ? templateNote(query, removeTemplate(query, draft), next) : '');
    // What was filled in is shown, so the person sees it before it is made.
    if (chosen) setExpanded(true);
    setDraft(next);
  };

  const createLabel = async (name: string) => {
    const valid = nameSchema.safeParse(name);
    if (!valid.success) {
      toast('Use 80 characters or fewer.');
      return;
    }
    const id = uuid7();
    const handle = await mutate('label.create', { id, name: valid.data, color: nextLabelColor(labels.length) });
    if (!handle) return;
    const outcome = await handle.settled;
    if (outcome.status === 'applied') {
      created.current.add(id);
      setDraft((current) => ({ ...current, labelIds: [...current.labelIds, id] }));
    } else if (outcome.status === 'rejected' && outcome.code === 'label_name_taken') {
      toast(`A label named “${valid.data}” already exists.`);
    }
  };

  const submit = async () => {
    if (sending.current || inert || confirming) return;
    if (uploading.current) {
      toast('Wait for the file to finish attaching.');
      return;
    }
    sending.current = true;
    const id = uuid7();
    const prefix = project?.prefix ?? '';
    try {
      // A cycle, a parent or a related issue that left the local copy meanwhile is not sent: the server would drop the
      // issue (the parent and the cycle) or refuse the relation. An archived project's issue takes no relation either.
      const query = new Query(store);
      const parent = draft.parentId === null ? undefined : query.row('issue', draft.parentId);
      const parentId = parent && parent.project_id === draft.projectId && parent.parent_id === null ? parent.id : null;
      const relations = draft.relations.filter(
        ({ issueId }) => query.row('issue', issueId) && !isArchived(query, issueId),
      );
      // A parent or a relation that can't be had any more is taken off and said before anything is sent: the issue would
      // be made without it, and a duplicate canceled with nothing saying of what.
      const parentGone = draft.parentId !== null && parentId === null;
      const relationGone = relations.length < draft.relations.length;
      // The team may have changed its scale while the form was open: the server would refuse the whole issue. With
      // estimates off the chip is gone, which says it.
      const estimate = draft.estimate !== null && isEstimateOnScale(scale, draft.estimate) ? draft.estimate : null;
      const estimateGone = scale !== 'none' && estimate !== draft.estimate;
      if (parentGone || relationGone || estimateGone) {
        const notes = [
          estimateGone ? 'The estimate was removed: the team’s scale changed.' : '',
          parentGone ? 'The parent was removed: a sub-issue can no longer go under it.' : '',
          relationGone ? 'A relation was removed: its issue can no longer be related.' : '',
        ];
        setNote(notes.filter(Boolean).join(' '));
        set({ parentId, relations, estimate });
        return;
      }
      // The same for a template deleted or out of reach meanwhile: its sub-issues can't be made any more.
      if (draft.templateId && !template && parentId === null) {
        setNote(
          'The template is gone, so its sub-issues won’t be made. Create the issue again to make it without them.',
        );
        set({ templateId: null, templateFill: null });
        return;
      }
      // A duplicate gets the Duplicate status, as when the relation is added later (P15, #708).
      const duplicate = relations.some((relation) => relation.action === 'duplicate_of');
      const handle = await mutate(
        'issue.create',
        createArgs(
          {
            ...draft,
            cycleId: chosenCycle ? draft.cycleId : null,
            milestoneId: chosenMilestone ? draft.milestoneId : null,
            estimate,
            parentId,
            status: duplicate ? 'duplicate' : draft.status,
            statusId: !duplicate && draft.statusId && draft.statusId === statusRow?.id ? draft.statusId : null,
            // A label deleted or merged while the form was open is left out, not a reason to refuse the issue.
            labelIds: draft.labelIds.filter(
              // One made in this form may not have been pulled yet.
              (labelId) => created.current.has(labelId) || chosenLabels.some((label) => label.id === labelId),
            ),
          },
          id,
        ),
      );
      // No handle: sync isn't running or the queue write failed, and the hook said so. The form stays as it is.
      if (!handle) return;
      // Queued after the issue, so the server has it by the time it reads them.
      for (const relation of relations) {
        await mutate('issue_relation.add', addRelationArgs(relation.action, id, relation.issueId));
      }
      // Queued after the parent, so the server has it by the time it reads them.
      if (template && parentId === null) {
        const parent = { id, projectId: draft.projectId };
        for (const sub of templateSubIssues(new Query(store), template, parent, uuid7)) {
          await mutate('issue.create', sub);
        }
      }
      if (identity) writeLastProject(identity.workspaceId, draft.projectId);
      if (createMore && expanded) {
        const next = nextDraft(draft);
        setDraft(next);
        setBaseline(next);
        setNote('');
        titleRef.current?.focus();
      } else {
        onOpenChange(false);
      }
      void announceCreated(handle, { prefix, open: (key) => onOpenIssue(key, id) }, online ? NUMBER_WAIT_MS : 0);
    } finally {
      sending.current = false;
    }
  };

  const active = open && !confirming;
  useShortcut('submit', () => void submit(), { enabled: active });

  // `P`, `A`, `L`, `⇧E` and `⇧D` open their picker from a chip (not while typing, and not from inside a picker's own popover).
  // The registry's `issue` scope belongs to the list under the dialog, so the keys are matched here.
  const onChipKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target) || target.tagName !== 'BUTTON' || event.defaultPrevented) return;
    const native = event.nativeEvent;
    const name = matchesShortcut(native, 'issue.set-priority')
      ? 'priority'
      : matchesShortcut(native, 'issue.assign')
        ? 'assignee'
        : matchesShortcut(native, 'issue.add-labels')
          ? 'labels'
          : matchesShortcut(native, 'issue.set-estimate') && scale !== 'none'
            ? 'estimate'
            : matchesShortcut(native, 'issue.set-due-date')
              ? 'due'
              : null;
    if (!name) return;
    event.preventDefault();
    showPicker(name);
  };

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const native = event.nativeEvent;
    if (native.isComposing || native.keyCode === 229) return;
    if (matchesShortcut(native, 'create-from-title')) {
      event.preventDefault();
      // Collapsed, Enter is the whole form (F7); expanded, it moves on to the description.
      if (expanded) descriptionRef.current?.focus();
      else void submit();
      return;
    }
    // `Enter` is a pressable key for the registry, so the keys of the title field are matched here.
    if (!expanded && matchesShortcut(native, 'add-details')) {
      event.preventDefault();
      expand();
      return;
    }
    if (!expanded && matchesShortcut(native, 'switch-project')) {
      event.preventDefault();
      showPicker('project');
    }
  };

  const projectChip = (
    <Button
      ref={chipRef('project')}
      size="small"
      icon={IconSquareRounded}
      aria-label={chipName('Project', project?.name ?? '')}
      className="min-w-0 max-w-50"
    >
      <span className="truncate">{project?.name ?? 'Project'}</span>
    </Button>
  );

  const picker = (name: PickerName) => ({
    open: openPicker === name,
    onOpenChange: (next: boolean) => setOpenPicker(next ? name : null),
  });

  return (
    <>
      <Dialog.Root
        open={open}
        onOpenChange={(next, details) => {
          if (next) return;
          if (hasContent(resolved(draft), resolved(baseline))) {
            // `Esc` with content asks first (F6); nothing is lost until the person says so.
            details.cancel();
            setConfirming(true);
            return;
          }
          onOpenChange(false);
        }}
        disablePointerDismissal
      >
        <Dialog.Portal>
          <Dialog.Backdrop className={scrimClass} />
          <Dialog.Popup
            // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
            aria-modal="true"
            initialFocus={titleRef}
            className={cx(
              modalSurface,
              'fixed top-[18%] left-1/2 z-modal flex w-160 max-w-[calc(100vw-var(--space-16))] -translate-x-1/2 flex-col gap-3 rounded-xl p-4 max-md:top-4',
            )}
          >
            <Dialog.Title className="sr-only">Create issue</Dialog.Title>
            <div className="flex flex-col">
              <label htmlFor={titleId} className="sr-only">
                Issue title
              </label>
              <input
                id={titleId}
                ref={titleRef}
                value={draft.title}
                onChange={(event) => set({ title: event.target.value })}
                onKeyDown={onTitleKeyDown}
                // The dialog opens on this field (F6 step 1); `initialFocus` alone lands a frame late.
                // biome-ignore lint/a11y/noAutofocus: the person asked for this dialog, which is made for the title.
                autoFocus
                placeholder="Issue title"
                autoComplete="off"
                className="h-5 w-full bg-transparent text-header-title text-text-primary outline-none placeholder:text-text-tertiary"
              />
              {/* A long text scrolls in its field, which leaves the chips and the actions room in a low window too. */}
              <Fold className="pt-2 max-md:[&_textarea]:max-h-[min(40dvh,100dvh-316px)] md:[&_textarea]:max-h-[min(40dvh,82dvh-228px)]">
                {expanded && (
                  <MarkdownEditor
                    attach={attach}
                    filesRef={files}
                    onUploadingChange={(next) => {
                      uploading.current = next;
                    }}
                    ref={descriptionRef}
                    aria-label="Description"
                    placeholder="Add a description…"
                    value={draft.description}
                    onChange={(description) => set({ description })}
                    mentionPeople={mentionPeople}
                    findIssues={findIssues}
                    maxLength={MARKDOWN_MAX_LENGTH}
                    // `Esc` leaves the dialog's own handling alone (the discard question), instead of leaving the field.
                    onEscape={() => {}}
                  />
                )}
              </Fold>
            </div>

            {/* The chips' rows open one after another as the form grows. The margin leaves their shadows and rings room. */}
            <div
              ref={chipsViewport}
              className="-m-2 shrink-0 overflow-hidden transition-[height] duration-(--lurt-duration-base) ease-(--lurt-ease-standard)"
            >
              <div ref={chipsContent} className="p-2">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys are handled for the chip buttons inside, which bubble here. */}
                <div onKeyDown={onChipKeyDown} className="flex flex-wrap items-center gap-2 *:animate-appear">
                  <Picker
                    label="Project"
                    placeholder="Find a project…"
                    items={sections}
                    value={draft.projectId}
                    onValueChange={pickProject}
                    trigger={projectChip}
                    open={openPicker === 'project'}
                    onOpenChange={(next) => {
                      if (next) projectPicked.current = false;
                      picker('project').onOpenChange(next);
                    }}
                    returnFocusTo={() => (projectPicked.current && !expanded ? titleRef.current : null)}
                  />
                  <Appear>
                    {templates.length > 0 && (
                      <div className={chipSlot}>
                        <Picker
                          label="Use template"
                          placeholder="Find a template…"
                          items={templateItems}
                          value={template?.id ?? NO_TEMPLATE}
                          onValueChange={pickTemplate}
                          trigger={
                            <Button
                              size="small"
                              icon={IconTemplate}
                              aria-label={chipName('Template', template?.name ?? 'none')}
                            >
                              <span className="max-w-40 truncate">{template?.name ?? 'Template'}</span>
                            </Button>
                          }
                          {...picker('template')}
                        />
                      </div>
                    )}
                  </Appear>
                  {expanded && (
                    <>
                      <Picker
                        label="Set status"
                        placeholder="Set status…"
                        items={statuses.items}
                        value={statusRow?.id ?? shownStatus}
                        onValueChange={(value) => {
                          const choice = statuses.choiceOf(value);
                          if (choice && !isCurrentStatus(choice, draft, statusRow))
                            set({ status: choice.category, statusId: choice.id ?? null, statusPicked: true });
                        }}
                        trigger={
                          <Button ref={chipRef('status')} size="small" aria-label={chipName('Status', statusName)}>
                            <StatusIcon status={shownStatus} name={statusRow?.name} color={statusRow?.color} />
                            {statusName}
                          </Button>
                        }
                        {...picker('status')}
                      />
                      <Picker
                        label="Set priority"
                        placeholder="Set priority…"
                        items={priorityItems}
                        value={draft.priority}
                        onValueChange={(value) => {
                          const priority = priorityItems.find((item) => item.value === value)?.value;
                          if (priority) set({ priority: priority as Draft['priority'] });
                        }}
                        trigger={
                          <Button
                            ref={chipRef('priority')}
                            size="small"
                            shortcut="issue.set-priority"
                            aria-label={chipName('Priority', priorityNames[draft.priority])}
                          >
                            <PriorityIcon priority={draft.priority} />
                            {priorityNames[draft.priority]}
                          </Button>
                        }
                        {...picker('priority')}
                      />
                      <Picker
                        label="Assign to"
                        placeholder="Assign to…"
                        items={people}
                        value={draft.assigneeId ?? 'none'}
                        onValueChange={pickAssignee}
                        trigger={
                          <Button
                            ref={chipRef('assignee')}
                            size="small"
                            shortcut="issue.assign"
                            aria-label={chipName('Assignee', assignee ? personLabel(assignee) : 'Unassigned')}
                          >
                            {assignee ? (
                              <Avatar name={personLabel(assignee)} userId={assignee.id} size={16} aria-hidden />
                            ) : (
                              <Icon as={IconUser} className="text-text-secondary" />
                            )}
                            <span className="truncate">{assignee ? personLabel(assignee) : 'Assignee'}</span>
                          </Button>
                        }
                        {...picker('assignee')}
                      />
                      <Picker
                        multiple
                        label="Add labels"
                        placeholder="Add labels…"
                        items={labelRows}
                        value={draft.labelIds}
                        onValueChange={(labelIds) => set({ labelIds: pickedLabels(labels, draft.labelIds, labelIds) })}
                        create={
                          guest
                            ? undefined
                            : {
                                label: (query) => `Create label “${query}”`,
                                onCreate: (query) => void createLabel(query),
                                unavailable: online ? undefined : needsConnection,
                              }
                        }
                        trigger={
                          <Button
                            ref={chipRef('labels')}
                            size="small"
                            shortcut="issue.add-labels"
                            aria-label={chipName(
                              // Several show as "2 labels", so the name says that too (WCAG 2.5.3).
                              chosenLabels.length > 1 ? `${chosenLabels.length} labels` : 'Labels',
                              chosenLabels.length === 0 ? 'none' : chosenLabels.map((label) => label.name).join(', '),
                            )}
                          >
                            <LabelsChipContent labels={chosenLabels} />
                          </Button>
                        }
                        {...picker('labels')}
                      />
                      <Appear>
                        {cycleChoices.enabled && (
                          <div className={chipSlot}>
                            <Picker
                              label="Set cycle"
                              placeholder="Set cycle…"
                              items={cycleRows}
                              value={draft.cycleId ?? NO_CYCLE}
                              onValueChange={(value) => {
                                if (value !== null) set({ cycleId: value === NO_CYCLE ? null : value });
                              }}
                              trigger={
                                <Button
                                  ref={chipRef('cycle')}
                                  size="small"
                                  aria-label={chipName(
                                    'Cycle',
                                    chosenCycle
                                      ? `${cycleLabel(chosenCycle)}, ${cycleRange(chosenCycle, cycleChoices.today)}`
                                      : 'none',
                                  )}
                                >
                                  <Icon as={IconRefresh} className="text-text-secondary" />
                                  <span className="truncate">{chosenCycle ? cycleLabel(chosenCycle) : 'Cycle'}</span>
                                </Button>
                              }
                              {...picker('cycle')}
                            />
                          </div>
                        )}
                      </Appear>
                      <Appear>
                        {milestones.length > 0 && (
                          <div className={chipSlot}>
                            <Picker
                              label="Set milestone"
                              placeholder="Set milestone…"
                              items={milestoneRows}
                              value={chosenMilestone?.id ?? NO_MILESTONE}
                              onValueChange={(value) => {
                                if (value !== null) set({ milestoneId: value === NO_MILESTONE ? null : value });
                              }}
                              trigger={
                                <Button
                                  ref={chipRef('milestone')}
                                  size="small"
                                  aria-label={chipName('Milestone', chosenMilestone?.name ?? 'none')}
                                >
                                  <Icon as={IconFlag} className="text-text-secondary" />
                                  <span className="truncate">{chosenMilestone?.name ?? 'Milestone'}</span>
                                </Button>
                              }
                              {...picker('milestone')}
                            />
                          </div>
                        )}
                      </Appear>
                      <Appear>
                        {scale !== 'none' && (
                          <div className={chipSlot}>
                            <EstimateChoice
                              label="Set estimate"
                              scale={scale}
                              value={draft.estimate}
                              onPick={(estimate) => set({ estimate })}
                              trigger={
                                <Button
                                  ref={chipRef('estimate')}
                                  size="small"
                                  shortcut="issue.set-estimate"
                                  aria-label={chipName(
                                    'Estimate',
                                    draft.estimate === null ? 'none' : estimateName(scale, draft.estimate),
                                  )}
                                >
                                  <Icon as={IconTriangle} className="text-text-secondary" />
                                  {draft.estimate === null ? 'Estimate' : estimateName(scale, draft.estimate)}
                                </Button>
                              }
                              {...picker('estimate')}
                            />
                          </div>
                        )}
                      </Appear>
                      <DueDateChoice
                        label="Set due date"
                        value={draft.dueDate}
                        onPick={(dueDate) => set({ dueDate })}
                        trigger={
                          <Button
                            ref={chipRef('due')}
                            size="small"
                            shortcut="issue.set-due-date"
                            aria-label={chipName('Due date', draft.dueDate ? dueLabel(draft.dueDate) : 'none')}
                          >
                            <Icon as={IconCalendar} className="text-text-secondary" />
                            {draft.dueDate ? dueLabel(draft.dueDate) : 'Due date'}
                          </Button>
                        }
                        {...picker('due')}
                      />
                      <ParentChip
                        projectId={draft.projectId}
                        value={draft.parentId}
                        onChange={(parentId) => set({ parentId })}
                      />
                      <RelationChips value={draft.relations} onChange={(relations) => set({ relations })} />
                    </>
                  )}
                  {/* Expanded, the actions have their own line under the chips. */}
                  <div
                    className={cx(
                      'ml-auto flex items-center gap-2 *:animate-appear',
                      expanded && 'basis-full justify-end',
                    )}
                  >
                    {expanded && (
                      <Toggle
                        label="Create more"
                        checked={createMore}
                        onChange={(event) => setCreateMore(event.target.checked)}
                        className="mr-1"
                      />
                    )}
                    {!expanded && (
                      <Button variant="text" size="small" shortcut="add-details" onClick={expand}>
                        Add details
                      </Button>
                    )}
                    {expanded && attach && canEdit && (
                      <IconButton
                        size="small"
                        icon={IconPaperclip}
                        label="Attach a file"
                        onClick={() => files.current?.choose()}
                      />
                    )}
                    <Button
                      variant="primary"
                      size="small"
                      shortcut={expanded ? 'submit' : 'create-from-title'}
                      aria-disabled={inert ? true : undefined}
                      aria-describedby={canEdit ? undefined : cannotEditId}
                      onClick={() => void submit()}
                    >
                      Create issue
                    </Button>
                  </div>
                </div>
              </div>
            </div>
            {/* The lines under the chips. Each brings its own space, so the dialog's gap is taken back. */}
            <div className="-mt-3 flex flex-col">
              <Fold className="pt-3">
                {template && template.sub_issues.length > 0 && (
                  <p className="text-small text-text-tertiary">
                    {templateExtras(template.sub_issues.length, draft.parentId !== null)}
                  </p>
                )}
              </Fold>
              {/* Why the form can't be sent. The shell announces a stop, so this is no live region. */}
              <Fold className="pt-3">
                {!canEdit &&
                  (refused && stopped === 'refused' ? (
                    <RefusedChangeLine
                      change={refused}
                      text={REFUSED_FIELD_TEXT}
                      textId={cannotEditId}
                      className=""
                      focusAfter={() => titleRef.current?.focus()}
                    />
                  ) : (
                    <p id={cannotEditId} className="text-small text-text-tertiary">
                      {cannotEdit}
                    </p>
                  ))}
              </Fold>
              {/* Always in the page, so a screen reader announces the notice as it appears. */}
              <div role="status">
                <Fold className="pt-3">
                  {(problem === 'long' || note) && (
                    <p className="text-small text-text-tertiary">
                      {problem === 'long' ? `Use ${ISSUE_TITLE_MAX_LENGTH} characters or fewer in the title.` : note}
                    </p>
                  )}
                </Fold>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <DiscardDialog
        open={confirming}
        onOpenChange={setConfirming}
        onDiscard={() => {
          setConfirming(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}

type PickerName =
  | 'project'
  | 'status'
  | 'priority'
  | 'assignee'
  | 'labels'
  | 'cycle'
  | 'milestone'
  | 'estimate'
  | 'due'
  | 'template';

/** The template picker's row that takes the template off again. */
const NO_TEMPLATE = 'none';

/** What a template brings that no chip shows: its sub-issues. A sub-issue can't have any of its own. */
function templateExtras(count: number, underParent: boolean) {
  if (underParent) return 'The template’s sub-issues are left out: a sub-issue can’t have its own.';
  return `Also creates ${count === 1 ? '1 sub-issue' : `${count} sub-issues`}.`;
}

/** The labels chip: "Labels" with a tag, one label with its dot and name, several as a count. */
function LabelsChipContent({ labels }: { labels: readonly { name: string; color: string }[] }) {
  const [first] = labels;
  if (!first) {
    return (
      <>
        <Icon as={IconTag} className="text-text-secondary" />
        Labels
      </>
    );
  }
  const color = labelColorSchema.safeParse(first.color);
  return (
    <>
      {color.success && labels.length === 1 ? <LabelDot color={color.data} /> : <Icon as={IconPlus} />}
      <span className="truncate">{labels.length === 1 ? first.name : `${labels.length} labels`}</span>
    </>
  );
}

/** "Discard this issue?" (F6): the destructive confirmation `Esc` raises over a form with content. */
function DiscardDialog({
  open,
  onOpenChange,
  onDiscard,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDiscard: () => void;
}): ReactElement {
  return (
    <ConfirmDialog
      tone="danger"
      title="Discard this issue?"
      confirmLabel="Discard issue"
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={onDiscard}
    >
      What you wrote won’t be saved.
    </ConfirmDialog>
  );
}
