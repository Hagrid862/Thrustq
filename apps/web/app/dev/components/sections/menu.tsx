'use client';

import {
  IconAntennaBars5,
  IconArrowRight,
  IconCircleDashed,
  IconCopy,
  IconDots,
  IconLink,
  IconLogout,
  IconSparkles,
  IconTag,
  IconUser,
  IconUserMinus,
  IconUserShield,
  IconUsers,
} from '@tabler/icons-react';
import { useRef, useState } from 'react';
import { Button } from '../../../../components/button';
import { ConfirmDialog } from '../../../../components/confirm-dialog';
import { IconButton } from '../../../../components/icon-button';
import { listRow } from '../../../../components/list-heading';
import { ContextMenu, DropdownMenu, type MenuSection } from '../../../../components/menu';
import { StatusIcon } from '../../../../components/status-icon';
import { cx } from '../../../../lib/cx';
import { toast } from '../../../../lib/toast';
import { Row, Specimen } from '../specimen';

/** Components.md `Kind=issue`: the issue row's context menu and the issue view's "⋯". */
const issueItems: MenuSection[] = [
  {
    id: 'set',
    items: [
      { id: 'status', label: 'Set status', icon: IconCircleDashed, shortcut: 'issue.set-status' },
      { id: 'priority', label: 'Set priority', icon: IconAntennaBars5, shortcut: 'issue.set-priority' },
      { id: 'assign', label: 'Assign to…', icon: IconUser, shortcut: 'issue.assign' },
      {
        id: 'me',
        label: 'Assign to me',
        icon: IconUser,
        shortcut: 'issue.assign-to-me',
        disabled: true,
        disabledReason: 'Already assigned to you',
      },
      { id: 'labels', label: 'Add labels', icon: IconTag, shortcut: 'issue.add-labels' },
    ],
  },
  {
    id: 'move',
    items: [
      {
        id: 'move',
        label: 'Move to project',
        icon: IconArrowRight,
        submenu: [
          { id: 'triage', label: 'Triage', onSelect: () => toast('Moved to Triage') },
          { id: 'web', label: 'Web app', onSelect: () => toast('Moved to Web app') },
          { id: 'api', label: 'API', onSelect: () => toast('Moved to API') },
        ],
      },
    ],
  },
  {
    id: 'copy',
    items: [
      { id: 'id', label: 'Copy issue ID', icon: IconCopy, onSelect: () => toast('Issue ID copied') },
      { id: 'link', label: 'Copy link', icon: IconLink, onSelect: () => toast('Link copied') },
      { id: 'prompt', label: 'Copy prompt', icon: IconSparkles, onSelect: () => toast('Prompt copied') },
    ],
  },
];

/** `Kind=workspace`: Members, divider, Sign out (danger, last). */
const workspaceItems: MenuSection[] = [
  { id: 'members', items: [{ id: 'members', label: 'Members', icon: IconUsers }] },
  { id: 'out', items: [{ id: 'out', label: 'Sign out', icon: IconLogout, tone: 'danger' }] },
];

/** `Kind=member`: the destructive item opens the confirm dialog, which returns focus to "More". */
function MemberMenu() {
  const [confirming, setConfirming] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu
        label="Ana Kowalska"
        trigger={<IconButton ref={moreRef} icon={IconDots} label="More" size="small" />}
        items={[
          {
            id: 'role',
            items: [
              {
                id: 'role',
                label: 'Change role',
                icon: IconUserShield,
                submenu: [
                  { id: 'admin', label: 'Admin' },
                  { id: 'member', label: 'Member' },
                  { id: 'guest', label: 'Guest' },
                ],
              },
            ],
          },
          {
            id: 'remove',
            items: [
              {
                id: 'remove',
                label: 'Remove Ana',
                icon: IconUserMinus,
                tone: 'danger',
                onSelect: () => setConfirming(true),
              },
            ],
          },
        ]}
      />
      <ConfirmDialog
        tone="danger"
        open={confirming}
        onOpenChange={setConfirming}
        returnFocus={moreRef}
        title="Remove Ana?"
        confirmLabel="Remove Ana"
        onConfirm={() => {
          toast('Ana removed');
        }}
      >
        Ana will lose access to 3 private projects. 12 issues will be unassigned.
      </ConfirmDialog>
    </>
  );
}

export default function MenuSpecimen() {
  return (
    <Specimen title="Menu">
      <Row label="workspace">
        <DropdownMenu label="Workspace" items={workspaceItems} trigger={<Button size="small">Acme</Button>} />
      </Row>
      <Row label="issue">
        <DropdownMenu
          label="Issue actions"
          items={issueItems}
          trigger={<IconButton icon={IconDots} label="More" size="small" />}
        />
      </Row>
      <Row label="member">
        <span className="text-body text-text-primary">Ana Kowalska</span>
        <MemberMenu />
      </Row>
      <Row label="context menu">
        <ContextMenu label="Issue actions" items={issueItems}>
          {/* A stand-in issue row: right-click it, or focus it and press Shift+F10. */}
          <button
            type="button"
            className={cx(
              listRow,
              'h-row w-80 max-w-full text-left text-body text-text-primary focus-visible:-outline-offset-2',
            )}
          >
            <StatusIcon status="in_progress" />
            <span className="text-text-tertiary">WEB-42</span>
            <span className="truncate">Right-click or Shift+F10</span>
          </button>
        </ContextMenu>
      </Row>
    </Specimen>
  );
}
