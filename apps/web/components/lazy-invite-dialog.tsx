'use client';

import type { ComponentProps } from 'react';
import type { InviteDialog } from './invite-dialog';
import { lazyDialog, useLazyDialog } from './use-lazy-dialog';

const inviteDialog = lazyDialog(() => import('./invite-dialog').then((module) => module.InviteDialog), {
  failed: 'Couldn’t open the invite dialog. Try again.',
});

/** `InviteDialog`, loaded when it is first opened. Inviting needs a connection anyway. */
export function LazyInviteDialog(props: ComponentProps<typeof InviteDialog>) {
  const Loaded = useLazyDialog(inviteDialog, props.open, props.onOpenChange);
  return Loaded ? <Loaded {...props} /> : null;
}
