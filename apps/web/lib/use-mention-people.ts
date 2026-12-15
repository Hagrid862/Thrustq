import type { SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import type { MentionPerson } from './mention-picker';
import { personLabel, useIssue, useProjectViewers } from './store';

/** What the picker lists of a person: their name (or e-mail when they have none), by which it is also found. */
export function mentionPeopleOf(users: readonly SyncRow<'user'>[]): MentionPerson[] {
  return users.map((user) => ({ id: user.id, name: personLabel(user), email: user.email }));
}

/**
 * The people the `@` picker offers for a project (P8): everyone who can see it, as the assignee picker's list is (the
 * permission rule on the local copy), so nobody outside a private project is offered. `[]` for no project.
 */
export function useProjectMentionPeople(projectId: string | null | undefined): MentionPerson[] {
  const viewers = useProjectViewers(projectId ?? '');
  return useMemo(() => mentionPeopleOf(viewers), [viewers]);
}

/** The people the `@` picker offers on an issue: those who can see its project. */
export function useIssueMentionPeople(issueId: string): MentionPerson[] {
  return useProjectMentionPeople(useIssue(issueId)?.project_id);
}
