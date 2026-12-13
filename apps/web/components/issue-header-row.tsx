'use client';

import { IconCopy, IconDots, IconLink, IconSparkles } from '@tabler/icons-react';
import { useState } from 'react';
import { useIssueCopy } from '../lib/issue/use-issue-copy';
import { Button } from './button';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem } from './menu';

type Props = {
  issueId: string;
  /** `WEB-42`, or `WEB-?` before the server has numbered the issue. */
  issueKey: string;
  /** The workspace slug, for the address Copy link gives. */
  workspace: string;
};

/**
 * The row above the title (components.md, "Issue view blocks"): the issue ID in `text/tertiary`, the secondary "Copy
 * prompt" button and the "⋯" menu with Copy issue ID, Copy link and Copy prompt (F18, #127; the same three are in `⌘K`).
 * Each copy confirms with a polite toast, and a blocked clipboard says so. They read the local copy, so they work
 * offline; the ID can only be copied once the server has numbered the issue.
 */
export function IssueHeaderRow({ issueId, issueKey, workspace }: Props) {
  const [open, setOpen] = useState(false);
  const copy = useIssueCopy(issueId, workspace);
  const items: MenuItem[] = [
    {
      id: 'copy-id',
      label: 'Copy issue ID',
      icon: IconCopy,
      disabled: copy?.id == null,
      disabledReason: 'The ID comes when the issue has synced',
      onSelect: () => copy?.copyId(),
    },
    { id: 'copy-link', label: 'Copy link', icon: IconLink, onSelect: () => copy?.copyLink() },
    { id: 'copy-prompt', label: 'Copy prompt', icon: IconSparkles, onSelect: () => copy?.copyPrompt() },
  ];

  return (
    <div className="flex h-28 items-center gap-8">
      <p className="flex-1 text-small text-text-tertiary">{issueKey}</p>
      <Button variant="secondary" size="small" icon={IconSparkles} onClick={() => copy?.copyPrompt()}>
        Copy prompt
      </Button>
      <DropdownMenu
        label="Issue actions"
        open={open}
        onOpenChange={setOpen}
        align="end"
        items={items}
        trigger={<IconButton icon={IconDots} label="More" />}
      />
    </div>
  );
}
