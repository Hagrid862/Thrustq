import { currentUserSchema } from '@thrustq/shared';
import { type ApiClient, ThrustqError } from './api.js';
import type { Links } from './shape.js';

/** The person the token acts as and the workspace the tools work in. */
export type Me = { userId: string; workspaceId: string; slug: string };

export type Context = {
  api: ApiClient;
  /** Where the web app is. */
  appUrl: string;
  /** Who and where, from `GET /api/auth/me`. It is asked again until the person has a workspace. */
  me: () => Promise<Me>;
  /**
   * The route of an issue (`suffix` such as `/comments`) with the workspace named, so a key like WEB-42 can never mean
   * an issue of another workspace of the same person.
   */
  issueRoute: (ref: string, suffix?: string) => Promise<{ path: string; query: { workspace_id: string } }>;
  /** Where an issue opens in the web app. */
  links: () => Promise<Links>;
};

export function makeContext(api: ApiClient, appUrl: string): Context {
  let known: Me | undefined;
  async function me(): Promise<Me> {
    if (known) return known;
    const current = await api.get('/api/auth/me', currentUserSchema);
    if (!current.workspace) {
      throw new ThrustqError(
        'This API token reaches no workspace in Thrustq: its account has none yet, or it was made for one the account is no longer in. Open Thrustq in a browser and make a new token in a workspace.',
      );
    }
    known = { userId: current.user.id, workspaceId: current.workspace.id, slug: current.workspace.slug };
    return known;
  }
  return {
    api,
    appUrl,
    me,
    issueRoute: async (ref, suffix = '') => ({
      path: `/api/issues/${encodeURIComponent(ref)}${suffix}`,
      query: { workspace_id: (await me()).workspaceId },
    }),
    links: async () => {
      const { slug } = await me();
      return { issueUrl: (key) => `${appUrl}/${slug}/issue/${encodeURIComponent(key)}` };
    },
  };
}
