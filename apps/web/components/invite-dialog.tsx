'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconLink } from '@tabler/icons-react';
import { INVITATION_MAX_EMAILS, type WorkspaceRole } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { coarsePointer } from '../lib/coarse-pointer';
import { notifyInvitationsChanged } from '../lib/invitation/changes';
import {
  copyText,
  createInviteLink,
  EXPIRY_TEXT,
  emailProblem,
  GUEST_NEEDS_TEAM_TEXT,
  type InviteScope,
  inviteByEmail,
  inviteTitle,
  keptRoleText,
  LINK_IS_MEMBER_TEXT,
  parseEmails,
  ROLE_EXPLANATION,
  scopeBody,
  scopeExplanation,
  sentText,
  TOO_MANY_EMAILS_TEXT,
  troubleText,
} from '../lib/invitation/invite';
import { safeReportError } from '../lib/report-error';
import { useWorkspace, useWorkspaceMembers, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useShowProblem } from '../lib/use-show-problem';
import { Button } from './button';
import { DialogPopup } from './dialog-popup';
import { Field } from './field';
import { scrimClass } from './overlay';
import { SegmentedControl } from './segmented-control';
import { TextInput } from './text-input';
import { Textarea } from './textarea';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the invited people land: from the page being shown (`useInviteScope`). */
  scope: InviteScope;
  returnFocus?: RefObject<HTMLElement | null>;
};

/**
 * `[INVITE]` (F2, #98): a form `dialog` (components.md: 400 wide, `radius/12`, `space/24`, on the scrim). It says what
 * joining means for the scope of the page the owner is on, takes email addresses (any number, split at commas, spaces
 * and new lines) and offers "Copy invitation link" for someone who has no address to hand. Sending and copying need a
 * connection: offline both are `aria-disabled` with "Needs a connection" beside them (accessibility.md).
 *
 * Each address is answered on its own: the ones that went out leave the field, the others stay with the reason under
 * it ("Invalid email", "Already in this team"), so the rest of the list still sends. A member of the workspace who is
 * not in the team or project is added directly. A copied link says "Invitation link copied"; when the browser blocks
 * the clipboard the link is shown to copy by hand, because it is single-use and shown only once.
 */
export function InviteDialog({ open, onOpenChange, scope, returnFocus }: Props) {
  // Set by the form while a request holds the dialog open: `Esc` waits for it, as in `CreateTeamDialog`.
  const locked = useRef(false);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && locked.current) {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        {/* `forceRender`: opened over a drawer or another dialog, it still dims what is under it. */}
        <Dialog.Backdrop forceRender className={scrimClass} />
        <DialogPopup
          finalFocus={returnFocus}
          className="flex max-h-[calc(100dvh-var(--space-16))] w-400 flex-col overflow-y-auto p-16"
        >
          <InviteForm scope={scope} locked={locked} onClose={() => onOpenChange(false)} />
        </DialogPopup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Line = { key: string; text: string };

function InviteForm({
  scope,
  locked,
  onClose,
}: {
  scope: InviteScope;
  locked: RefObject<boolean>;
  onClose: () => void;
}) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const identity = useSyncIdentity();
  const workspace = useWorkspace(identity?.workspaceId ?? '');
  const people = useWorkspaceMembers(identity?.workspaceId ?? '');
  const { online: canInvite } = useConnectionGuard();
  const noteId = useId();
  const [text, setText] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('member');
  const linkNoteId = useId();
  const viewerRole = useWorkspaceRole(identity?.userId);
  /** A link is for whoever holds it, so it only ever makes a member. */
  const linkOff = role !== 'member';
  /** A guest sees only the teams they are in: their invitation has to name one (#715). */
  const noTeam = role === 'guest' && scope.kind === 'workspace';
  const [problems, setProblems] = useState<Line[]>([]);
  const [notes, setNotes] = useState<Line[]>([]);
  const [form, setForm] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [copying, setCopying] = useState(false);
  /** A link the browser would not copy: shown to copy by hand. */
  const [manualLink, setManualLink] = useState<string | null>(null);
  const busy = sending || copying;
  // A second click in the same tick, before the state has updated.
  const running = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const showProblem = useShowProblem(fields);

  const workspaceName = workspace?.name ?? 'the workspace';
  const emails = parseEmails(text);
  const unavailable = !canInvite && !busy;
  const lostConnection = busy && !canInvite;

  // Set to be ready for the next `Esc`, not during render (a render can be replayed).
  useEffect(() => {
    locked.current = busy && !lostConnection;
    return () => {
      locked.current = false;
    };
  }, [locked, busy, lostConnection]);

  // A link that could not be copied is selected, so one keystroke copies it.
  useEffect(() => {
    if (!manualLink) return;
    linkField.current?.select();
    linkField.current?.scrollIntoView?.({ block: 'nearest' });
  }, [manualLink]);

  const change = (value: string) => {
    setText(value);
    setProblems([]);
    setForm(undefined);
  };

  /** Adds a member of the workspace to the team or project (F2: "added directly, no invitation needed"). */
  async function addDirectly(email: string): Promise<boolean> {
    const person = people.find((p) => p.user.email.toLowerCase() === email.toLowerCase());
    if (!engine || !person || scope.kind === 'workspace') return false;
    try {
      const handle =
        scope.kind === 'team'
          ? await engine.mutate('team_member.add', { team_id: scope.teamId, user_id: person.user.id })
          : await engine.mutate('project_member.add', { project_id: scope.projectId, user_id: person.user.id });
      return (await handle.settled).status === 'applied';
    } catch (error) {
      safeReportError(error);
      return false;
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || unavailable || busy || noTeam) return;
    if (emails.length === 0) {
      setForm('Enter an email address.');
      field.current?.focus();
      showProblem();
      return;
    }
    if (emails.length > INVITATION_MAX_EMAILS) {
      setForm(TOO_MANY_EMAILS_TEXT);
      field.current?.focus();
      showProblem();
      return;
    }
    running.current = true;
    setSending(true);
    setForm(undefined);
    setNotes([]);
    setManualLink(null);
    const answer = await inviteByEmail(emails, scopeBody(scope), role);
    if (!answer.ok) {
      running.current = false;
      setSending(false);
      setForm(troubleText(answer.trouble, 'send the invitations'));
      showProblem();
      return;
    }

    const sent: string[] = [];
    const left: Line[] = [];
    const hints: Line[] = [];
    for (const result of answer.value.results) {
      if (result.status === 'invited' || result.status === 'resent') {
        sent.push(result.email);
      } else if (result.status === 'in_workspace') {
        if (await addDirectly(result.email)) {
          sent.push(result.email);
          if (role !== 'member') hints.push({ key: result.email, text: keptRoleText(result.email) });
        } else
          left.push({ key: result.email, text: `${result.email}: couldn’t add them to the ${scope.kind}. Try again.` });
      } else {
        left.push({
          key: result.email,
          text:
            result.status === 'invalid_email'
              ? `“${result.email}” is not an email address`
              : `${result.email}: ${emailProblem(result, scope) ?? 'Not invited'}`,
        });
      }
    }
    running.current = false;
    setSending(false);
    if (answer.value.results.some((result) => result.invitation)) notifyInvitationsChanged();
    if (sent.length > 0) toast(sentText(sent));
    if (left.length === 0 && hints.length === 0) {
      onClose();
      return;
    }
    setText(left.map((line) => line.key).join('\n'));
    setProblems(left);
    setNotes(hints);
    field.current?.focus();
    showProblem();
  }

  async function copyLink() {
    if (running.current || unavailable || busy || linkOff) return;
    running.current = true;
    setCopying(true);
    setForm(undefined);
    setManualLink(null);
    const created = createInviteLink(scopeBody(scope));
    const copied = copyText(
      created.then((answer) => {
        if (!answer.ok) throw new Error('No link');
        return answer.value;
      }),
    );
    const [answer, ok] = await Promise.all([created, copied]);
    running.current = false;
    setCopying(false);
    if (!answer.ok) {
      setForm(troubleText(answer.trouble, 'create the link'));
      showProblem();
      return;
    }
    notifyInvitationsChanged();
    if (ok) toast('Invitation link copied');
    else setManualLink(answer.value);
  }

  const note = lostConnection
    ? 'Connection lost. Check the invitations list before you send again.'
    : unavailable && needsConnection;
  const count = emails.length;

  return (
    <form noValidate onSubmit={submit} aria-busy={busy || undefined} className="flex min-h-0 flex-col">
      <Dialog.Title className="text-section text-text-primary">{inviteTitle(scope, workspaceName)}</Dialog.Title>
      {/* Only this part scrolls, so Cancel and the submit stay in sight. The side padding keeps the focus rings whole. */}
      <div ref={fields} className="relative -mx-16 mt-8 min-h-0 scroll-py-4 overflow-y-auto px-16 pb-4">
        <Dialog.Description className="m-0 text-reading text-text-secondary">
          {scopeExplanation(scope, workspaceName, role)} {EXPIRY_TEXT}
        </Dialog.Description>
        <div className="mt-16 flex flex-col gap-16">
          <Field
            label="Email addresses"
            hint="Separate addresses with commas, spaces or new lines."
            error={
              problems.length > 0 || form ? (
                <>
                  {problems.map((line) => (
                    <span key={line.key} className="block">
                      {line.text}
                    </span>
                  ))}
                  {form && <span className="block">{form}</span>}
                </>
              ) : undefined
            }
          >
            <Textarea
              ref={field}
              name="emails"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="ana@example.com, ben@example.com"
              value={text}
              onChange={(event) => change(event.target.value)}
              readOnly={sending}
              autoFocus={!coarsePointer()}
            />
          </Field>
          <div className="flex flex-col gap-6">
            <span className="text-small-medium text-text-secondary">Workspace role</span>
            <SegmentedControl
              label="Workspace role"
              options={[
                { value: 'member', label: 'Member' },
                { value: 'admin', label: 'Admin' },
                { value: 'guest', label: 'Guest' },
                // Only an owner makes owners.
                ...(viewerRole === 'owner' ? [{ value: 'owner' as const, label: 'Owner' }] : []),
              ]}
              value={role}
              onValueChange={setRole}
              className="self-start"
            />
            <p className="m-0 text-small text-text-tertiary">{ROLE_EXPLANATION[role]}</p>
            {noTeam && <p className="m-0 text-small text-text-secondary">{GUEST_NEEDS_TEAM_TEXT}</p>}
          </div>
          {notes.length > 0 && (
            <p role="status" className="text-small text-text-secondary">
              {notes.map((line) => (
                <span key={line.key} className="block">
                  {line.text}
                </span>
              ))}
            </p>
          )}
          <div className="flex flex-col gap-8 border-t border-border-default pt-12">
            <div className="flex items-center justify-between gap-12">
              <p className="min-w-0 text-small text-text-secondary">No address yet? Share a link instead.</p>
              <Button
                variant="text"
                icon={IconLink}
                aria-disabled={busy || unavailable || linkOff ? true : undefined}
                aria-busy={copying || undefined}
                aria-describedby={linkOff ? linkNoteId : unavailable ? noteId : undefined}
                onClick={() => void copyLink()}
              >
                Copy invitation link
              </Button>
            </div>
            {linkOff && (
              <p id={linkNoteId} className="m-0 text-small text-text-tertiary">
                {LINK_IS_MEMBER_TEXT}
              </p>
            )}
            {manualLink && (
              <Field
                label="Invitation link"
                hint="Your browser blocked copying. Copy this link now: it works once and is shown only here."
              >
                <TextInput
                  ref={linkField}
                  readOnly
                  value={manualLink}
                  onFocus={(event) => event.currentTarget.select()}
                  spellCheck={false}
                />
              </Field>
            )}
          </div>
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
          aria-disabled={busy && !lostConnection ? true : undefined}
          onClick={() => {
            if (busy && !lostConnection) return;
            onClose();
          }}
        >
          {lostConnection ? 'Close' : 'Cancel'}
        </Button>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={unavailable || busy || noTeam || count === 0 ? true : undefined}
          aria-busy={sending || undefined}
          aria-describedby={unavailable ? noteId : undefined}
        >
          {sending ? 'Sending…' : count > 1 ? `Send ${count} invitations` : 'Send invitation'}
        </Button>
      </div>
    </form>
  );
}
