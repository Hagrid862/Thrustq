'use client';

import { IconSearch } from '@tabler/icons-react';
import { useOpenCommandMenu } from './command-menu-provider';
import { IconButton } from './icon-button';

/**
 * The search button of the phone header (#447, platform-differences.md): phone web has no `⌘K`, so this opens the
 * command menu, which is one field for issues and actions. Hidden from 768 px by CSS; nothing without a command menu.
 */
export function HeaderSearchButton() {
  const open = useOpenCommandMenu();
  if (!open) return null;
  return (
    <IconButton
      icon={IconSearch}
      label="Search"
      shortcut="command-menu"
      aria-haspopup="dialog"
      onClick={open}
      className="shrink-0 max-md:size-44 md:hidden"
    />
  );
}
