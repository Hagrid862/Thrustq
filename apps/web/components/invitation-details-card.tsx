import type { InvitationDetails } from '@thrustq/shared';
import type { ReactNode } from 'react';

type Row = { label: string; value: ReactNode; detail?: string };

/** "Ana Kowalska" and her address, or the address alone when she has no name. */
function inviterRow({ invitedBy }: InvitationDetails): Row {
  return invitedBy.name
    ? { label: 'Invited by', value: invitedBy.name, detail: invitedBy.email }
    : { label: 'Invited by', value: invitedBy.email };
}

/** The scope (F2 step 3): a project names its team's project, a team its team, the workspace alone nothing more. */
function scopeRows({ team, project }: InvitationDetails): Row[] {
  if (project) return [{ label: 'Project', value: `${project.name} (${project.prefix})` }];
  if (team) return [{ label: 'Team', value: team.name }];
  return [];
}

const roleNames = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' } as const;

/**
 * The details card of `[INVITE-ACCEPT]` (prototypes.md, #29, point 13): who invited the person, to which workspace,
 * with which role, and which team or project. A description list, so a screen reader reads each label with its value.
 * `surface/raised`, `shadow/card`, `radius/12`; labels in one column and values left-aligned beside them, so a value
 * of two lines (the inviter's address) keeps the rows even.
 */
export function InvitationDetailsCard({ invitation }: { invitation: InvitationDetails }) {
  const rows: Row[] = [
    inviterRow(invitation),
    { label: 'Workspace', value: invitation.workspace.name },
    { label: 'Role', value: roleNames[invitation.role] },
    ...scopeRows(invitation),
  ];
  return (
    <dl className="flex flex-col rounded-12 border border-transparent bg-surface-raised px-16 py-8 shadow-card">
      {rows.map(({ label, value, detail }) => (
        <div key={label} className="grid min-h-36 grid-cols-[96px_minmax(0,1fr)] items-baseline gap-12 py-8">
          <dt className="text-body text-text-secondary">{label}</dt>
          <dd className="min-w-0 text-reading text-text-primary">
            <span className="break-words">{value}</span>
            {detail && <span className="block wrap-anywhere text-small text-text-tertiary">{detail}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
