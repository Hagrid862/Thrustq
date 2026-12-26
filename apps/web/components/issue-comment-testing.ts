import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Opens a comment's "Comment actions" menu. */
export const openCommentMenu = (user: UserEvent, comment: HTMLElement) =>
  user.click(within(comment).getByRole('button', { name: 'Comment actions' }));

/** Picks an item of a comment's menu: "Edit comment", "Delete comment". */
export async function pickCommentAction(user: UserEvent, comment: HTMLElement, name: string) {
  await openCommentMenu(user, comment);
  await user.click(await screen.findByRole('menuitem', { name }));
}
