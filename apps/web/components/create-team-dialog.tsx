'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconChevronDown } from '@tabler/icons-react';
import type { TeamAccess } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { selectVisibleTeams, usePrefixHolder, useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { TEAM_ACCESS_HINT } from '../lib/team/access';
import {
  type CreateTeamOutcome,
  createTeam,
  nameMessage,
  prefixMessage,
  proposePrefix,
  suggestPrefix,
} from '../lib/team/create-team';
import { useKeptForm } from '../lib/use-kept-form';
import { useShowProblem } from '../lib/use-show-problem';
import { Button } from './button';
import { Field } from './field';
import { Icon } from './icon';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Picker } from './picker';
import { SegmentedControl } from './segmented-control';
import { TextInput, textControlEdge } from './text-input';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Created: open `prefix`'s project, the new team's Triage list. The dialog has asked to close already. */
  onCreated: (prefix: string) => void;
  /** Where focus goes on close: the "+" that opened the dialog, which is not the element focused when a menu opened it. */
  returnFocus?: RefObject<HTMLElement | null>;
  /** What the form held when the page loaded again under it. */
  restored?: KeptTeamForm;
};

type Errors = { name?: string; prefix?: string; suggestion?: string; form?: string };

/** What an unsent form holds: kept across a page load the app makes itself, and opened again (`KeptDialogs`). */
export type KeptTeamForm = {
  name: string;
  prefix: string;
  prefixEdited: boolean;
  access?: TeamAccess;
  parentId?: string | null;
};

const NO_PARENT = 'none';

/** The form's way to say what is in it, `null` while there is nothing to keep. */
type Snapshot = RefObject<() => KeptTeamForm | null>;

/** The line under the form for outcomes that keep the dialog open and are not about a field. */
function formMessage(outcome: CreateTeamOutcome): string | undefined {
  if (outcome.kind === 'invalid-team') return outcome.message;
  if (outcome.kind === 'refused') return "You can't create a team here. Only owners and admins can.";
  if (outcome.kind === 'failed') return "Couldn't create the team. Try again.";
  return undefined;
}

/**
 * `[TEAM-CREATE]` (F4): a form `dialog` (components.md: 400 wide, `radius/12`, `space/24`, on the scrim) with the team
 * name and the prefix of its Triage project, Cancel then "Create team". The prefix is proposed from the name until the
 * person types their own; it is fixed after creation (D21) and the hint says so. Create stays disabled while the name
 * is empty, and while there is no connection (`aria-disabled`, with "Needs a connection" beside it, so the reason is
 * reachable by keyboard).
 *
 * Errors come when the form is sent, in the field they belong to, with focus moved there: a name that is too long, a
 * prefix that isn't 2–5 letters, a taken prefix ("WEB is already used by Web Platform." with a button for a free
 * one). Anything else is announced under the form. While the mutation runs both buttons are inert and `Esc` waits;
 * if the connection drops meanwhile the person may close the dialog, and the queued mutation still runs when it is
 * back. Built on Base UI `Dialog`, like `ConfirmDialog`.
 */
export function CreateTeamDialog({ open, onOpenChange, onCreated, returnFocus, restored }: Props) {
  // Set by the form while a running mutation holds the dialog open: `Esc` waits for it, as in `ConfirmDialog`.
  const locked = useRef(false);
  const snapshot = useRef<() => KeptTeamForm | null>(() => null);
  const forget = useKeptForm('team', () => (open ? (snapshot.current() ?? 'empty') : null));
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
          <CreateTeamForm
            locked={locked}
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

function CreateTeamForm({
  locked,
  restored,
  snapshot,
  onSent,
  onClose,
  onCreated,
}: {
  locked: RefObject<boolean>;
  restored: KeptTeamForm | undefined;
  snapshot: Snapshot;
  /** The form went to the queue: what was kept of it must not open again. */
  onSent: () => void;
  onClose: () => void;
  onCreated: (prefix: string) => void;
}) {
  const needsConnection = useNeedsConnectionText();
  const lostNote = useNeedsConnectionText("Connection lost. The team is created when you're back online.");
  const engine = useSyncEngine();
  const holder = usePrefixHolder();
  const { online: canCreate } = useConnectionGuard();
  const noteId = useId();
  const [name, setName] = useState(restored?.name ?? '');
  const [prefix, setPrefix] = useState(restored?.prefix ?? '');
  const [prefixEdited, setPrefixEdited] = useState(restored?.prefixEdited ?? false);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const userId = useSyncIdentity()?.userId ?? '';
  // Only a top-level team can have sub-teams (#715).
  const parents = useQuery(`new-team-parents:${userId}`, (query) =>
    selectVisibleTeams(query, userId).filter((team) => team.parent_id === null),
  );
  const [chosenAccess, setAccess] = useState<TeamAccess>(restored?.access ?? 'private');
  const [parentId, setParentId] = useState<string | null>(restored?.parentId ?? null);
  const parent = parents.find((team) => team.id === parentId);
  // A sub-team of a private team is private.
  const access = parent?.access === 'private' ? 'private' : chosenAccess;
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const prefixInput = useRef<HTMLInputElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const showProblem = useShowProblem(fields);

  const lostConnection = pending && !canCreate;
  const unavailable = !canCreate && !pending;
  const empty = name.trim() === '';
  const inert = empty || pending || unavailable;
  snapshot.current = () =>
    (name === '' && prefix === '') || sending.current ? null : { name, prefix, prefixEdited, access, parentId };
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
    const outcome = await createTeam({ name, prefix, access, parentId: parent?.id }, { engine, holder });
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

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex min-h-0 flex-col">
      <Dialog.Title className="text-section text-text-primary">Create team</Dialog.Title>
      {/* Only this part scrolls, so Cancel and the submit stay in sight. The side padding keeps the focus rings whole. */}
      <div ref={fields} className="relative -mx-16 mt-8 min-h-0 scroll-py-4 overflow-y-auto px-16 pb-4">
        <Dialog.Description className="m-0 text-reading text-text-secondary">
          A team groups projects and people. It starts with a Triage project.
        </Dialog.Description>
        <div className="mt-16 flex flex-col gap-16">
          <Field label="Team name" error={errors.name}>
            <TextInput
              ref={nameInput}
              name="name"
              autoComplete="off"
              placeholder="Web"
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
                ? `Starts every issue ID in the Triage project, like ${prefix}-1. Can't be changed later.`
                : "Starts every issue ID in the Triage project. Can't be changed later."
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
          <div className="flex flex-col gap-6">
            <span className="text-small-medium text-text-secondary">Access</span>
            <SegmentedControl
              label="Access"
              options={[
                { value: 'private', label: 'Private', disabled: pending },
                { value: 'public', label: 'Public', disabled: pending || parent?.access === 'private' },
              ]}
              value={access}
              onValueChange={setAccess}
              className="self-start"
            />
            <p className="m-0 text-small text-text-tertiary">{TEAM_ACCESS_HINT[access]}</p>
          </div>
          {parents.length > 0 && (
            <div className="flex flex-col gap-6">
              <span className="text-small-medium text-text-secondary">Parent team</span>
              <Picker
                label="Parent team"
                placeholder="Find a team…"
                items={[
                  { value: NO_PARENT, label: 'No parent team' },
                  ...parents.map((team) => ({ value: team.id, label: team.name })),
                ]}
                value={parent?.id ?? NO_PARENT}
                onValueChange={(value) => {
                  if (value !== null) setParentId(value === NO_PARENT ? null : value);
                  setErrors({});
                }}
                disabled={pending}
                trigger={
                  // Drawn like `Select`: it is a field of the form.
                  <button
                    type="button"
                    aria-label={`Parent team: ${parent?.name ?? 'No parent team'}`}
                    className={cx(
                      'relative flex h-input w-full min-w-0 cursor-pointer items-center pr-32 pl-8 text-left max-md:h-44',
                      textControlEdge,
                      'enabled:hover:border-b-text-tertiary disabled:cursor-default disabled:border-b-border-default disabled:text-text-disabled',
                      'focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-offset-2 focus-visible:outline-solid',
                    )}
                  >
                    <span className="truncate">{parent?.name ?? 'No parent team'}</span>
                    <Icon
                      as={IconChevronDown}
                      className="pointer-events-none absolute top-1/2 right-8 -translate-y-1/2 text-text-tertiary"
                    />
                  </button>
                }
              />
            </div>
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
          {pending ? 'Creating…' : 'Create team'}
        </Button>
      </div>
      {/* Always in the page, so a screen reader announces the message as it appears. */}
      <p role="alert" className="mt-8 text-small text-danger-text empty:hidden">
        {errors.form}
      </p>
    </form>
  );
}
