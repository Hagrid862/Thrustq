'use client';

import type { ComponentProps } from 'react';
import type { CreateProjectDialog } from './create-project-dialog';
import type { CreateTeamDialog } from './create-team-dialog';
import { lazyDialog, useLazyDialog } from './use-lazy-dialog';

// The create project and create team forms: the sidebar, `⌘K` and a few pages open them, so they would be in every
// page's first load (#774). They are fetched right after their opener is drawn.

const projectDialog = lazyDialog(() => import('./create-project-dialog').then((module) => module.CreateProjectDialog), {
  failed: 'Couldn’t open the create project dialog. Try again.',
  ahead: true,
});

const teamDialog = lazyDialog(() => import('./create-team-dialog').then((module) => module.CreateTeamDialog), {
  failed: 'Couldn’t open the create team dialog. Try again.',
  ahead: true,
});

/** For who must know a dialog can be drawn before giving it something to hold (`kept-dialogs.tsx`). */
export const loadCreateProjectDialog = projectDialog.load;
export const loadCreateTeamDialog = teamDialog.load;

export function LazyCreateProjectDialog(props: ComponentProps<typeof CreateProjectDialog>) {
  const Loaded = useLazyDialog(projectDialog, props.open, props.onOpenChange);
  return Loaded ? <Loaded {...props} /> : null;
}

export function LazyCreateTeamDialog(props: ComponentProps<typeof CreateTeamDialog>) {
  const Loaded = useLazyDialog(teamDialog, props.open, props.onOpenChange);
  return Loaded ? <Loaded {...props} /> : null;
}
