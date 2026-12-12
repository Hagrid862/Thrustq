'use client';

import { IconDots, IconLink, IconTag } from '@tabler/icons-react';
import { useState } from 'react';
import { copyText } from '../lib/invitation/invite';
import { toast } from '../lib/toast';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem } from './menu';

type Props = {
  /** `WEB-42`, or `WEB-?` before the server has numbered the issue. */
  issueKey: string;
  /** Whether the issue has its ID: only then can the ID be copied. */
  numbered: boolean;
  /** The absolute address of the issue, for Copy link. */
  link: string;
};

async function copy(text: string, done: string) {
  toast((await copyText(text)) ? done : 'Couldn’t copy. Copy it by hand.');
}

/**
 * The row above the title (components.md, "Issue view blocks"): the issue ID in `text/tertiary`, and the "⋯" menu with
 * Copy issue ID and Copy link. Each copy confirms with a polite toast. Copy prompt (F18) is its own issue and joins
 * this row and the menu there.
 */
export function IssueHeaderRow({ issueKey, numbered, link }: Props) {
  const [open, setOpen] = useState(false);
  const items: MenuItem[] = [
    {
      id: 'copy-id',
      label: 'Copy issue ID',
      icon: IconTag,
      disabled: !numbered,
      disabledReason: 'The ID comes when the issue has synced',
      onSelect: () => void copy(issueKey, 'Issue ID copied'),
    },
    { id: 'copy-link', label: 'Copy link', icon: IconLink, onSelect: () => void copy(link, 'Link copied') },
  ];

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
    </div>
  );
}
