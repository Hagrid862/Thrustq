'use client';

import { IconDots, IconLink, IconUserMinus } from '@tabler/icons-react';
import type { Invitation } from '@thrustq/shared';
import { useEffect, useId, useState } from 'react';
import { cx } from '../lib/cx';
import { notifyInvitationsChanged, useInvitationsVersion } from '../lib/invitation/changes';
import {
  expiryText,
  inviteByEmail,
  listPendingInvitations,
  revokeInvitation,
  scopeOfInvitation,
  troubleText,
} from '../lib/invitation/invite';
import { roleLabel } from '../lib/members';
import { useRow } from '../lib/store';
import { useConnectionGuard } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Avatar } from './avatar';
import { Button } from './button';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { listHeadClass } from './list-head';
import { memberColumns } from './member-columns';
import { DropdownMenu, type MenuItems } from './menu';

type Props = {
  /** An owner or admin. Invitations are theirs to see (the API refuses others): for anyone else nothing renders. */
  manages: boolean;
};

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; invitations: Invitation[] };

/** What an invitation is called in a sentence: the address, or "the invitation link". */
const labelOf = (invitation: Invitation) => invitation.email ?? 'the invitation link';

function InvitationRow({ invitation, unavailable }: { invitation: Invitation; unavailable: string | null }) {
  const [busy, setBusy] = useState(false);
  const team = useRow('team', invitation.projectId ? null : invitation.teamId);
  const project = useRow('project', invitation.projectId);
  const where = project?.name ?? team?.name;
  const isEmail = invitation.email !== null;
  const label = invitation.email ?? 'Invitation link';

  const resend = async () => {
    if (!invitation.email || busy || unavailable) return;
    setBusy(true);
    const answer = await inviteByEmail([invitation.email], scopeOfInvitation(invitation));
    setBusy(false);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, `resend the invitation to ${invitation.email}`));
      return;
    }
    const status = answer.value.results[0]?.status;
    if (status === 'resent' || status === 'invited') {
      toast(`Invitation resent to ${invitation.email}`);
      notifyInvitationsChanged();
    } else if (status === 'already_in_scope') {
      toast(`${invitation.email} has already joined.`);
      notifyInvitationsChanged();
    } else {
      toast(`Couldn’t resend the invitation to ${invitation.email}. Try again.`);
    }
  };

  const revoke = async () => {
    if (busy) return;
    setBusy(true);
    const answer = await revokeInvitation(invitation.id);
    setBusy(false);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, `revoke ${labelOf(invitation)}`));
      return;
    }
    toast(`Revoked ${labelOf(invitation)}`);
    notifyInvitationsChanged();
  };

  const menu: MenuItems = [
    {
      id: 'revoke',
      items: [
        {
          id: `revoke-${invitation.id}`,
          label: `Revoke ${label}`,
          icon: IconUserMinus,
          tone: 'danger',
          disabled: unavailable !== null || busy,
          disabledReason: unavailable ?? undefined,
          onSelect: () => void revoke(),
        },
      ],
    },
  ];

  return (
    // On a phone the address takes as many lines as it needs, over where it leads; the buttons stay at the end.
    <li
      data-row={invitation.id}
      className="flex h-44 items-center gap-12 rounded-8 px-16 hover:bg-surface-hover max-md:h-auto max-md:min-h-48 max-md:py-8"
    >
      {isEmail ? (
        <Avatar name={label} userId={invitation.id} size={18} />
      ) : (
        <span className="grid size-18 shrink-0 place-items-center rounded-full bg-surface-raised text-text-secondary">
          <Icon as={IconLink} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 items-baseline gap-12 max-md:flex-col max-md:gap-0">
        <span
          className={cx(
            'min-w-0 truncate text-body text-text-primary max-md:max-w-full max-md:whitespace-normal max-md:wrap-anywhere',
            memberColumns.name,
          )}
        >
          {label}
        </span>
        <span className="min-w-0 flex-1 truncate text-small text-text-tertiary max-md:max-w-full">
          {[invitation.role === 'member' ? null : roleLabel[invitation.role], where, expiryText(invitation.expiresAt)]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <span className={memberColumns.role}>
        {isEmail && (
          <Button
            size="small"
            className="max-md:h-36 max-md:px-12"
            aria-label={`Resend the invitation to ${label}`}
            aria-disabled={unavailable !== null || busy ? true : undefined}
            aria-busy={busy || undefined}
            onClick={() => void resend()}
          >
            Resend
          </Button>
        )}
      </span>
      <span className="flex w-24 shrink-0 justify-center">
        <DropdownMenu
          label={`Actions for ${label}`}
          items={menu}
          align="end"
          trigger={<IconButton icon={IconDots} label={`More for ${label}`} size="small" />}
        />
      </span>
    </li>
  );
}

/**
 * The pending invitations of the workspace (F2 step 4, `[WS-MEMBERS]`, #98): the address (or "Invitation link"), where
 * it leads when that is a team or a project, when it expires, "Resend" for an email and "Revoke" behind "⋯" in the
 * danger tone. Invitations don't sync, so the list asks `GET /api/invitations` when it opens, when the connection is
 * back and whenever one was made, resent or revoked in this tab. A revoke goes at once, with a toast: it can't hurt,
 * the owner just invites again. Offline the last list stays and both actions say "Needs a connection".
 */
export function PendingInvitations({ manages }: Props) {
  const needsConnection = useNeedsConnectionText();
  const unreachable = useNeedsConnectionText('Pending invitations need a connection.');
  const { online } = useConnectionGuard();
  const version = useInvitationsVersion();
  const headingId = useId();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `attempt` only re-run the request
  useEffect(() => {
    if (!manages || !online) return;
    const controller = new AbortController();
    listPendingInvitations({}, controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setState((current) =>
        answer.ok
          ? { status: 'ready', invitations: answer.value }
          : current.status === 'ready'
            ? current
            : { status: 'failed' },
      );
    });
    return () => controller.abort();
  }, [manages, online, version, attempt]);

  const rows = useFocusAfterRemoval(
    state.status === 'ready' ? state.invitations.map((invitation) => invitation.id) : null,
  );

  if (!manages) return null;
  if (state.status === 'ready' && state.invitations.length === 0) return null;

  const unavailable = online ? null : needsConnection;
  return (
    <section aria-labelledby={headingId} className="flex flex-col px-8 pb-16">
      {/* The head of the members' table again: the same band and the same columns. */}
      <div className={cx(listHeadClass, 'mt-12 flex items-center gap-12 rounded-8 px-16')}>
        <span className="flex min-w-0 flex-1 items-center gap-12">
          <h2
            ref={rows.headingRef}
            tabIndex={-1}
            id={headingId}
            className="truncate text-body-medium text-text-primary md:w-270 md:shrink-0"
          >
            Pending invitations
          </h2>
          <span aria-hidden className="max-md:hidden">
            Invited to
          </span>
        </span>
      </div>
      {state.status === 'ready' ? (
        <ul
          aria-label="Pending invitations"
          onFocus={rows.onFocus}
          onBlur={rows.onBlur}
          className="flex flex-col gap-2"
        >
          {state.invitations.map((invitation) => (
            <InvitationRow key={invitation.id} invitation={invitation} unavailable={unavailable} />
          ))}
        </ul>
      ) : state.status === 'failed' ? (
        <p className="px-16 py-8 text-small text-text-secondary">
          Couldn’t load the pending invitations.{' '}
          <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
            Try again
          </Button>
        </p>
      ) : (
        <p className="px-16 py-8 text-small text-text-tertiary">{online ? 'Loading…' : unreachable}</p>
      )}
    </section>
  );
}
