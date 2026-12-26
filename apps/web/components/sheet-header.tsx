'use client';

import { IconX } from '@tabler/icons-react';
import type { ComponentProps, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { IconButton } from './icon-button';

/**
 * The top of every bottom sheet on a phone (menus, pickers, the Display panel, filters): the title as a dialog has it,
 * and a "×" at the right.
 */
export function SheetHeader({
  title,
  children,
  className,
}: {
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex h-48 shrink-0 items-center gap-8 pl-12', children ? 'pr-4' : 'pr-48', className)}>
      <h2 className="m-0 min-w-0 flex-1 truncate text-section text-text-primary">{title}</h2>
      {children}
    </div>
  );
}

/**
 * The "×" of a sheet. In a modal sheet it goes after the content, so it comes last in the tab order (as a dialog's
 * does) and the sheet opens on its first control; `corner` puts it at the right of the header.
 */
export function SheetClose({
  corner,
  className,
  ...rest
}: Partial<ComponentProps<typeof IconButton>> & { corner?: boolean }) {
  return (
    <IconButton
      plain
      icon={IconX}
      label="Close"
      {...rest}
      className={cx(corner && 'absolute! top-12 right-8', className)}
    />
  );
}
