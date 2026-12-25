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
 * `surface/raised`, `shadow/card`, `radius/8`; rows are 36 px with the label left and the value right-aligned.
 */
export function InvitationDetailsCard({ invitation }: { invitation: InvitationDetails }) {
  const rows: Row[] = [
    inviterRow(invitation),
    { label: 'Workspace', value: invitation.workspace.name },
    { label: 'Role', value: roleNames[invitation.role] },
    ...scopeRows(invitation),
  ];
  return (
    <dl className="flex flex-col divide-y divide-border-default rounded-8 border border-transparent bg-surface-raised px-12 shadow-card">
      {rows.map(({ label, value, detail }) => (
        <div key={label} className="flex min-h-36 items-baseline justify-between gap-16 py-8">
          <dt className="shrink-0 text-body text-text-secondary">{label}</dt>
          <dd className="min-w-0 text-right text-body text-text-primary">
            <span className="break-words">{value}</span>
            {detail && <span className="block wrap-anywhere text-small text-text-tertiary">{detail}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
