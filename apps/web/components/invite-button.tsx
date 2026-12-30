'use client';

import { IconUserPlus } from '@tabler/icons-react';
import { useRef, useState } from 'react';
import { useInviteScope } from '../lib/invitation/scope';
import { useConnectionGuard } from '../lib/sync/provider';
import { Button } from './button';
import { LazyInviteDialog } from './lazy-invite-dialog';
import { Tooltip } from './tooltip';

/**
 * "Invite people" in the header of the settings pages that list who is in: the workspace's Members, a team's and a project's
 * settings, where the app's sidebar with its row of that name is away. Only for owners and admins. The dialog is about the
 * team or project of the page, else the workspace.
 */
export function InviteButton() {
  const { unavailable } = useConnectionGuard();
  const scope = useInviteScope();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const invite = (
    <Button
      ref={button}
      variant="primary"
      size="small"
      icon={IconUserPlus}
      aria-haspopup="dialog"
      aria-disabled={unavailable ? true : undefined}
      onClick={() => !unavailable && setOpen(true)}
    >
      Invite people
    </Button>
  );
  return (
    <>
      {unavailable ? <Tooltip label={unavailable}>{invite}</Tooltip> : invite}
      <LazyInviteDialog open={open} onOpenChange={setOpen} scope={scope} returnFocus={button} />
    </>
  );
}
