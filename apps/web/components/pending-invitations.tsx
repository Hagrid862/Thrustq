'use client';

import { IconDots, IconLink, IconUserMinus } from '@tabler/icons-react';
import type { Invitation } from '@thrustq/shared';
import { useEffect, useId, useRef, useState } from 'react';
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
import { useListMotion } from '../lib/list/use-list-motion';
import { roleLabel } from '../lib/members';
import { useRow } from '../lib/store';
import { useConnectionGuard } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { Button } from './button';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { ListHeading, listRow } from './list-heading';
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
    // On a phone the address takes the first line, whole, and the buttons the second.
    <li
      data-row={invitation.id}
      data-motion-key={invitation.id}
      className={cx(listRow, 'h-row pr-2 max-md:h-auto max-md:min-h-11 max-md:flex-wrap max-md:gap-y-2 max-md:py-2')}
    >
      {isEmail ? (
        <Avatar name={label} userId={invitation.id} size={18} />
      ) : (
        <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-surface-raised text-text-secondary">
          <Icon as={IconLink} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 items-baseline gap-2 max-md:basis-[calc(100%-30px)] max-md:flex-col max-md:gap-0">
        <span className="min-w-0 truncate text-body text-text-primary max-md:max-w-full max-md:whitespace-normal max-md:wrap-anywhere">
          {label}
        </span>
        <span className="min-w-0 shrink-0 truncate text-small text-text-tertiary max-md:max-w-full">
          {[invitation.role === 'member' ? null : roleLabel[invitation.role], where, expiryText(invitation.expiresAt)]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-3 max-md:ml-auto">
        {isEmail && (
          <Button
            size="small"
            aria-label={`Resend the invitation to ${label}`}
            aria-disabled={unavailable !== null || busy ? true : undefined}
            aria-busy={busy || undefined}
            onClick={() => void resend()}
          >
            Resend
          </Button>
        )}
        <DropdownMenu
          label={`Actions for ${label}`}
          items={menu}
          align="end"
          trigger={<IconButton icon={IconDots} label={`More for ${label}`} size="small" />}
        />
      </div>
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

  const ids = state.status === 'ready' ? state.invitations.map((invitation) => invitation.id) : null;
  const rows = useFocusAfterRemoval(ids);
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, ids);

  const unavailable = online ? null : needsConnection;
  // Nothing for a member, and nothing once it is known that none is pending: the section folds away.
  const shown = manages && !(state.status === 'ready' && state.invitations.length === 0);
  return (
    <Appear>
      {shown && (
        <div className="motion-fold">
          <div>
            <section aria-labelledby={headingId} className="flex flex-col pt-1">
              <ListHeading
                heading
                ref={rows.headingRef}
                id={headingId}
                title="Pending invitations"
                count={ids?.length}
              />
              {state.status === 'ready' ? (
                <ul
                  ref={list}
                  aria-label="Pending invitations"
                  onFocus={rows.onFocus}
                  onBlur={rows.onBlur}
                  className="relative flex flex-col"
                >
                  {state.invitations.map((invitation) => (
                    <InvitationRow key={invitation.id} invitation={invitation} unavailable={unavailable} />
                  ))}
                </ul>
              ) : state.status === 'failed' ? (
                <p className="px-4 py-2 text-small text-text-secondary">
                  Couldn’t load the pending invitations.{' '}
                  <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
                    Try again
                  </Button>
                </p>
              ) : (
                <p className="px-4 py-2 text-small text-text-tertiary">{online ? 'Loading…' : unreachable}</p>
              )}
            </section>
          </div>
        </div>
      )}
    </Appear>
  );
}
