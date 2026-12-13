'use client';

import { IconArrowsExchange, IconDots, IconInbox, IconLink, IconSquareRounded, IconTag } from '@tabler/icons-react';
import { useState } from 'react';
import { copyText } from '../lib/invitation/invite';
import { NEEDS_CONNECTION_TEXT } from '../lib/sync/connection-guard';
import { toast } from '../lib/toast';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem, type MenuItems } from './menu';
import { useMoveIssue } from './move-issue-dialog';
import { projectSections } from './project-picker';

type Props = {
  /** The issue, for Move to project. */
  issueId: string;
  /** `WEB-42`, or `WEB-?` before the server has numbered the issue. */
  issueKey: string;
  /** Whether the issue has its ID: only then can the ID be copied. */
  numbered: boolean;
  /** The absolute address of the issue, for Copy link. */
  link: string;
};

async function copyToClipboard(text: string, done: string) {
  toast((await copyText(text)) ? done : 'Couldn’t copy. Copy it by hand.');
}

/**
 * The row above the title (components.md, "Issue view blocks"): the issue ID in `text/tertiary`, and the "⋯" menu with
 * Copy issue ID and Copy link. Each copy confirms with a polite toast. Copy prompt (F18) is its own issue and joins
 * this row and the menu there.
 */
export function IssueHeaderRow({ issueId, issueKey, numbered, link }: Props) {
  const [open, setOpen] = useState(false);
  const { targets, canEdit, online, request, dialog } = useMoveIssue(issueId);
  const defaults = new Set(targets.map(({ team }) => team.default_project_id));
  const projectItems: MenuItem[] = projectSections(targets, online).flatMap(({ items }) =>
    items.map((item) => ({
      id: `move:${item.value}`,
      label: item.label,
      icon: defaults.has(item.value) ? IconInbox : IconSquareRounded,
      onSelect: () => request(item.value),
    })),
  );
  // Moving needs the server for the new number: offline it is disabled with the reason. Nowhere to go, no item.
  const move: MenuItem[] =
    projectItems.length > 0
      ? [
          {
            id: 'move',
            label: 'Move to project',
            icon: IconArrowsExchange,
            disabled: !numbered || !canEdit || !online,
            disabledReason: !numbered
              ? 'The ID comes when the issue has synced'
              : canEdit
                ? NEEDS_CONNECTION_TEXT
                : 'Sync stopped',
            submenu: projectItems,
          },
        ]
      : [];
  const copy: MenuItem[] = [
    {
      id: 'copy-id',
      label: 'Copy issue ID',
      icon: IconTag,
      disabled: !numbered,
      disabledReason: 'The ID comes when the issue has synced',
      onSelect: () => void copyToClipboard(issueKey, 'Issue ID copied'),
    },
    { id: 'copy-link', label: 'Copy link', icon: IconLink, onSelect: () => void copyToClipboard(link, 'Link copied') },
  ];
  const items: MenuItems =
    move.length > 0
      ? [
          { id: 'move', items: move },
          { id: 'copy', items: copy },
        ]
      : copy;

  return (
    <div className="flex h-28 items-center gap-8">
      <p className="flex-1 text-small text-text-tertiary">{issueKey}</p>
      <DropdownMenu
        label="Issue actions"
        open={open}
        onOpenChange={setOpen}
        align="end"
        items={items}
        trigger={<IconButton icon={IconDots} label="More" />}
      />
      {dialog}
    </div>
  );
}
