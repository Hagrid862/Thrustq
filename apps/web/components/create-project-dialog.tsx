'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconUsers } from '@tabler/icons-react';
import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { type CreateProjectOutcome, createProject, type ProjectAccess } from '../lib/project/create-project';
import { useSelfOnList } from '../lib/project/use-self-on-list';
import { personLabel, usePrefixHolder, useTeamMembers, useTeams } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { nameMessage, prefixMessage, proposePrefix, suggestPrefix } from '../lib/team/create-team';
import { useKeptForm } from '../lib/use-kept-form';
import { useShowProblem } from '../lib/use-show-problem';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Field } from './field';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Picker } from './picker';
import { SegmentedControl } from './segmented-control';
import { TextInput } from './text-input';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The team the dialog starts with: the current one, or the one whose "+" opened it (F5, D1). */
  teamId: string | undefined;
  /** Created: open the project at `prefix`. The dialog has asked to close already. */
  onCreated: (prefix: string) => void;
  /** Where focus goes on close: the control that opened the dialog, which is not the element focused when a menu did. */
  returnFocus?: RefObject<HTMLElement | null>;
  /** What the form held when the page loaded again under it. */
  restored?: KeptProjectForm;
};

type Errors = { name?: string; prefix?: string; suggestion?: string; form?: string };

/** What an unsent form holds: kept across a page load the app makes itself, and opened again (`KeptDialogs`). */
export type KeptProjectForm = {
  teamId: string;
  name: string;
  prefix: string;
  prefixEdited: boolean;
  access: ProjectAccess;
  memberIds: string[];
};

/** The form's way to say what is in it, `null` while there is nothing to keep. */
type Snapshot = RefObject<() => KeptProjectForm | null>;

const ACCESS_OPTIONS = [
  { value: 'public', label: 'Public' },
  { value: 'private', label: 'Private' },
] as const;

/** The line under the form for outcomes that keep the dialog open and are not about a field. */
function formMessage(outcome: CreateProjectOutcome): string | undefined {
  if (outcome.kind === 'refused') return "You can't create a project here. Only owners and admins can.";
  if (outcome.kind === 'members-changed')
    return 'Someone you picked is no longer in this team. Check the list and try again.';
  if (outcome.kind === 'failed') return "Couldn't create the project. Try again.";
  return undefined;
}

/** The team the project goes to, as a chip that opens a picker (as in "Create issue"). */
function TeamChip({
  teams,
  value,
  onChange,
  disabled,
}: {
  teams: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const name = teams.find((team) => team.id === value)?.name ?? 'none';
  return (
    <div className="flex flex-col gap-6">
      <span className="text-small-medium text-text-secondary">Team</span>
      <Picker
        label="Team"
        placeholder="Find a team…"
        items={teams.map((team) => ({ value: team.id, label: team.name }))}
        value={value}
        onValueChange={(id) => id !== null && onChange(id)}
        disabled={disabled}
        trigger={
          <Button size="small" icon={IconUsers} aria-label={`Team: ${name}`} className="min-w-0 max-w-full self-start">
            <span className="truncate">{name}</span>
          </Button>
        }
      />
    </div>
  );
}

/**
 * `[PROJECT-CREATE]` (F5): a form `dialog` like `[TEAM-CREATE]` (components.md: 400 wide, `radius/12`, `space/24`, on the
 * scrim) with the team (the current one to start with), the name, the prefix, the access (Public or Private) and, for
 * a private project, the members to pick from the team. Cancel then "Create project".
 *
 * Decisions where the flow text and the rules differ (data-model.md):
 *
 * - The prefix is letters only (2–5, D15), so a taken one is not suggested as `WEB2` but as a free one made of letters
 *   (`WEBP`, `WP`), with a button that fills it in.
 * - An owner is **not** preselected as a member: owners see every project without a membership (D20). The members list
 *   says so, and "Owner alone" is a private project with nobody ticked. An admin is always on the list (#715).
 * - A public project has no member list (D20): the whole team is in.
 *
 * The prefix is proposed from the name until the person types their own, and is fixed after creation (D15); the hint
 * says so. Create is `aria-disabled` while there is no connection, with "Needs a connection" beside it
 * (`project.create` is online only). Errors come when the form is sent, in their field, with focus
 * moved there. While the mutation runs both buttons are inert and `Esc` waits; if the connection drops meanwhile the
 * person may close the dialog, and the queued mutation still runs when it is back.
 */
export function CreateProjectDialog({ open, onOpenChange, teamId, onCreated, returnFocus, restored }: Props) {
  // Set by the form while a running mutation holds the dialog open: `Esc` waits for it.
  const locked = useRef(false);
  const snapshot = useRef<() => KeptProjectForm | null>(() => null);
  const forget = useKeptForm('project', () => (open ? (snapshot.current() ?? 'empty') : null));
  const change = (next: boolean) => {
    if (!next) forget();
    onOpenChange(next);
  };
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && locked.current) {
          details.cancel();
          return;
        }
        change(next);
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        {/* `forceRender`: opened over a drawer or another dialog, it still dims what is under it. */}
        <Dialog.Backdrop forceRender className={scrimClass} />
        <Dialog.Popup
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-var(--space-16))] w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col overflow-y-auto rounded-12 p-16',
          )}
        >
          <CreateProjectForm
            locked={locked}
            initialTeamId={teamId}
            restored={restored}
            snapshot={snapshot}
            onSent={forget}
            onClose={() => change(false)}
            onCreated={onCreated}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CreateProjectForm({
  locked,
  initialTeamId,
  restored,
  snapshot,
  onSent,
  onClose,
  onCreated,
}: {
  locked: RefObject<boolean>;
  initialTeamId: string | undefined;
  restored: KeptProjectForm | undefined;
  snapshot: Snapshot;
  /** The form went to the queue: what was kept of it must not open again. */
  onSent: () => void;
  onClose: () => void;
  onCreated: (prefix: string) => void;
}) {
  const needsConnection = useNeedsConnectionText();
  const lostNote = useNeedsConnectionText("Connection lost. The project is created when you're back online.");
  const engine = useSyncEngine();
  const holder = usePrefixHolder();
  const teams = useTeams();
  const { online: canCreate } = useConnectionGuard();
  const noteId = useId();
  const [pickedTeam, setPickedTeam] = useState(restored?.teamId ?? initialTeamId);
  // The team asked for, else the first one: a team the person can't see (or none yet) never leaves the select empty.
  const teamId = teams.find((team) => team.id === pickedTeam)?.id ?? teams[0]?.id ?? '';
  const [name, setName] = useState(restored?.name ?? '');
  const [prefix, setPrefix] = useState(restored?.prefix ?? '');
  const [prefixEdited, setPrefixEdited] = useState(restored?.prefixEdited ?? false);
  const [access, setAccess] = useState<ProjectAccess>(restored?.access ?? 'public');
  // Ticked people by team: the list belongs to the team, so changing the team starts it empty again.
  const [picked, setPicked] = useState<{ teamId: string; ids: ReadonlySet<string> }>({
    teamId,
    ids: new Set(restored?.memberIds),
  });
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const prefixInput = useRef<HTMLInputElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const showProblem = useShowProblem(fields);

  const teamMembers = useTeamMembers(teamId);
  const memberIds = picked.teamId === teamId ? picked.ids : new Set<string>();
  const self = useSelfOnList();

  const lostConnection = pending && !canCreate;
  const unavailable = !canCreate && !pending;
  const inert = pending || unavailable || teamId === '';
  snapshot.current = () => {
    const touched = name !== '' || prefix !== '' || access !== 'public' || memberIds.size > 0;
    if (!touched || sending.current) return null;
    return { teamId, name, prefix, prefixEdited, access, memberIds: [...memberIds] };
  };
  // Set to be ready for the next `Esc`, not during render (a render can be replayed).
  useEffect(() => {
    locked.current = pending && !lostConnection;
    return () => {
      locked.current = false;
    };
  }, [locked, pending, lostConnection]);
  // The person closed the dialog (Close while offline, or it unmounted) before the answer came: the mutation still
  // runs when the connection is back, but nothing opens by itself then.
  const dismissed = useRef(false);
  useEffect(() => {
    dismissed.current = false;
    return () => {
      dismissed.current = true;
    };
  }, []);

  const changeName = (value: string) => {
    setName(value);
    if (!prefixEdited) setPrefix(proposePrefix(value));
    setErrors({});
  };

  const changePrefix = (value: string) => {
    const next = value.toUpperCase();
    setPrefix(next);
    // Emptying the field hands the prefix back to the name: the next change of the name proposes one again.
    setPrefixEdited(next !== '');
    setErrors({});
  };

  const applySuggestion = (suggestion: string) => {
    setPrefix(suggestion);
    setPrefixEdited(true);
    setErrors({});
    prefixInput.current?.focus();
  };

  const toggleMember = (userId: string, checked: boolean) => {
    const next = new Set(memberIds);
    if (checked) next.add(userId);
    else next.delete(userId);
    setPicked({ teamId, ids: next });
    setErrors({});
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inert || sending.current || !engine) return;
    const problems: Errors = { name: nameMessage(name), prefix: prefixMessage(prefix) };
    if (problems.name || problems.prefix) {
      setErrors(problems);
      (problems.name ? nameInput : prefixInput).current?.focus();
      showProblem();
      return;
    }
    sending.current = true;
    onSent();
    setPending(true);
    setErrors({});
    // Only people still in the team: someone ticked who has left it since is dropped, not sent.
    const ids = teamMembers.filter((user) => memberIds.has(user.id) || user.id === self).map((user) => user.id);
    const outcome = await createProject({ teamId, name, prefix, access, memberIds: ids }, { engine, holder });
    sending.current = false;
    setPending(false);
    switch (outcome.kind) {
      case 'created':
        if (dismissed.current) return;
        onClose();
        onCreated(outcome.prefix);
        return;
      case 'elsewhere':
        // Another tab sent it; its effect, if any, arrives with the pull. Nothing to open yet.
        onClose();
        return;
      case 'invalid-name':
        setErrors({ name: nameMessage(name) });
        nameInput.current?.focus();
        showProblem();
        return;
      case 'invalid-prefix':
        setErrors({ prefix: prefixMessage(prefix) });
        prefixInput.current?.focus();
        showProblem();
        return;
      case 'prefix-taken': {
        const suggestion = suggestPrefix(name, holder);
        setErrors({ prefix: outcome.message, suggestion });
        prefixInput.current?.focus();
        showProblem();
        return;
      }
      default:
        setErrors({ form: formMessage(outcome) });
    }
  }

  const note = lostConnection ? lostNote : unavailable && needsConnection;
  const accessHintId = useId();
  const membersHintId = useId();

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex min-h-0 flex-col">
      <Dialog.Title className="text-section text-text-primary">Create project</Dialog.Title>
      {/* The title and the actions stay put; on a short screen only this part scrolls. */}
      <div ref={fields} className="relative -mx-16 mt-8 min-h-0 scroll-py-4 overflow-y-auto px-16 pb-4">
        <Dialog.Description className="text-reading text-text-secondary">
          A project holds issues. It belongs to one team.
        </Dialog.Description>
        <div className="mt-16 flex flex-col gap-16">
          <TeamChip
            teams={teams}
            value={teamId}
            onChange={(id) => {
              setPickedTeam(id);
              // The list belongs to the team: starting it empty again is what "a subset of the team" asks for.
              setPicked({ teamId: id, ids: new Set() });
              setErrors({});
            }}
            disabled={pending}
          />
          <Field label="Project name" error={errors.name}>
            <TextInput
              ref={nameInput}
              name="name"
              autoComplete="off"
              placeholder="Website"
              value={name}
              onChange={(event) => changeName(event.target.value)}
              readOnly={pending}
              autoFocus
            />
          </Field>
          <Field
            label="Prefix"
            error={
              errors.prefix && (
                <>
                  {errors.prefix}
                  {errors.suggestion && (
                    <>
                      {' '}
                      <button
                        type="button"
                        onClick={() => applySuggestion(errors.suggestion as string)}
                        className="rounded-4 text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
                      >
                        Use {errors.suggestion}
                      </button>
                    </>
                  )}
                </>
              )
            }
            hint={
              prefix
                ? `Starts every issue ID, like ${prefix}-1. Can't be changed later.`
                : "Starts every issue ID. Can't be changed later."
            }
          >
            <TextInput
              ref={prefixInput}
              name="prefix"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="WEB"
              value={prefix}
              onChange={(event) => changePrefix(event.target.value)}
              readOnly={pending}
            />
          </Field>
          <fieldset disabled={pending} className="flex min-w-0 flex-col gap-6">
            <legend className="mb-6 text-small-medium text-text-secondary">Access</legend>
            <SegmentedControl
              label="Access"
              options={ACCESS_OPTIONS}
              value={access}
              onValueChange={(next) => {
                setAccess(next);
                setErrors({});
              }}
              className="self-start"
            />
            <p id={accessHintId} className="text-small text-text-tertiary">
              {access === 'public'
                ? 'Everyone in the team can see it.'
                : 'Only the people you pick can see it. Owners always can.'}
            </p>
          </fieldset>
          {access === 'private' && (
            <MembersField
              describedBy={membersHintId}
              hintId={membersHintId}
              members={teamMembers}
              picked={memberIds}
              self={self}
              onToggle={toggleMember}
              disabled={pending}
            />
          )}
        </div>
      </div>
      <div className="mt-12 flex shrink-0 items-center justify-end gap-8">
        {note && (
          <p id={noteId} role={lostConnection ? 'status' : undefined} className="mr-auto text-small text-text-tertiary">
            {note}
          </p>
        )}
        <Button
          variant="secondary"
          aria-disabled={pending && !lostConnection ? true : undefined}
          onClick={() => {
            if (pending && !lostConnection) return;
            dismissed.current = true;
            onClose();
          }}
        >
          {lostConnection ? 'Close' : 'Cancel'}
        </Button>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={inert ? true : undefined}
          aria-busy={pending || undefined}
          aria-describedby={unavailable ? noteId : undefined}
        >
          {pending ? 'Creating…' : 'Create project'}
        </Button>
      </div>
      {/* Always in the page, so a screen reader announces the message as it appears. */}
      <p role="alert" className="mt-8 text-small text-danger-text empty:hidden">
        {errors.form}
      </p>
    </form>
  );
}

/**
 * The people of the team to put in a private project (D2: a subset of the team). Nobody is ticked to start with, and
 * the creator is not added: owners see every project (D20). So nobody ticked is "Owner alone".
 */
function MembersField({
  members,
  picked,
  self,
  onToggle,
  disabled,
  hintId,
  describedBy,
}: {
  members: readonly { id: string; name: string | null; email: string }[];
  picked: ReadonlySet<string>;
  /** The admin creating it, who is on the list; `null` for an owner. */
  self: string | null;
  onToggle: (userId: string, checked: boolean) => void;
  disabled: boolean;
  hintId: string;
  describedBy: string;
}): ReactNode {
  const outside = self !== null && !members.some((user) => user.id === self);
  const count = picked.size + (self !== null && !outside && !picked.has(self) ? 1 : 0);
  return (
    <fieldset disabled={disabled} aria-describedby={describedBy} className="flex min-w-0 flex-col gap-6">
      <legend className="mb-6 text-small-medium text-text-secondary">Members</legend>
      {members.length > 0 && (
        <ul className="flex max-h-160 flex-col gap-8 overflow-y-auto rounded-12 border border-transparent p-8 shadow-card max-md:gap-24 max-md:py-12">
          {members.map((user) => (
            <li key={user.id}>
              <Checkbox
                label={personLabel(user)}
                checked={picked.has(user.id) || user.id === self}
                disabled={user.id === self}
                onChange={(event) => onToggle(user.id, event.target.checked)}
              />
            </li>
          ))}
        </ul>
      )}
      <p id={hintId} className="text-small text-text-tertiary">
        {outside
          ? 'Join the team first: as an admin you see a private project only as its member.'
          : self !== null
            ? `${count} picked, you included: as an admin you see a private project only as its member.`
            : members.length === 0
              ? 'This team has no members yet. Only owners will see the project.'
              : picked.size === 0
                ? "Nobody picked: only owners will see the project. You don't need to add yourself."
                : `${picked.size} picked. Owners always see the project, so you don't need to add yourself.`}
      </p>
    </fieldset>
  );
}
