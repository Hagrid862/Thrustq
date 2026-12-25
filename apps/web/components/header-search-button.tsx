'use client';

import { IconSearch } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import { useOpenCommandMenu } from './command-menu-provider';
import { IconButton } from './icon-button';

/**
 * The search button of the phone header (#447, platform-differences.md): phone web has no `⌘K`, so this opens the
 * command menu, which is one field for issues and actions. Hidden from 768 px by CSS; nothing without a command menu.
 */
export function HeaderSearchButton({ className }: { className?: string }) {
  const open = useOpenCommandMenu();
  if (!open) return null;
  return (
    <IconButton
      icon={IconSearch}
      label="Search"
      shortcut="command-menu"
      aria-haspopup="dialog"
      onClick={open}
      className={cx('shrink-0 max-md:size-44 md:hidden', className)}
    />
  );
}
