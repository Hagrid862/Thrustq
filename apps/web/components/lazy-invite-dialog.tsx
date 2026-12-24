'use client';

import type { ComponentProps } from 'react';
import type { InviteDialog } from './invite-dialog';
import { useLazy } from './use-lazy';

const load = () => import('./invite-dialog').then((module) => module.InviteDialog);

/** `InviteDialog`, out of a first load (`useLazy`). Opening it tries a failed fetch again. */
export function LazyInviteDialog(props: ComponentProps<typeof InviteDialog>) {
  const Dialog = useLazy(load, props.open);
  return Dialog ? <Dialog {...props} /> : null;
}
