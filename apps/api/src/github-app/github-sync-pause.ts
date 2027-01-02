import type { GithubSyncDirection, GithubSyncPause, ProjectAccess, TeamAccess } from '@thrustq/shared';

export interface PauseFacts {
  readonly direction: GithubSyncDirection;
  readonly repositoryPrivate: boolean;
  readonly publicAllowed: boolean;
  readonly lostAccess: boolean;
  readonly projectAccess: ProjectAccess;
  readonly teamAccess: TeamAccess;
}

/**
 * Why a sync does nothing now, or `null` when it runs. Asked every time, so nothing is sent after a project is made
 * private: what is written in a private project or team must not reach GitHub.
 */
export function syncPause(facts: PauseFacts): GithubSyncPause | null {
  if (facts.lostAccess) return 'no_access';
  if (!facts.repositoryPrivate && !facts.publicAllowed) return 'repository_public';
  if (facts.direction === 'two_way' && isPrivatePlace(facts)) return 'private_project';
  return null;
}

export const isPrivatePlace = (place: { projectAccess: ProjectAccess; teamAccess: TeamAccess }): boolean =>
  place.projectAccess === 'private' || place.teamAccess === 'private';
