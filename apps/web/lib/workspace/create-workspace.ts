import { NAME_MAX_LENGTH, nameSchema, projectPrefixFromName, workspaceSlugFromName } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { formatWait } from '../auth/sign-in-request';
import { firstRunPath } from '../routes';

/** Every answer `POST /api/workspaces` can give, as the screen shows it. */
export type CreateWorkspaceOutcome =
  /** Created: `to` is the first-run list of its Triage project (F1 step 7). */
  | { kind: 'created'; to: string }
  /** Not a name, by our check or the API's (400). */
  | { kind: 'invalid-name'; reason: 'empty' | 'too-long' | 'unusable' }
  /**
   * 409: already in a workspace (D13), made in another tab or by a request whose answer was lost. The other 409, a
   * taken address, can't happen: no `slug` is sent, so the API picks a free one.
   */
  | { kind: 'in-workspace' }
  /** 403: this person may not create one (D17). */
  | { kind: 'invite-only' }
  /** 429. */
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  /** No answer: offline, or the connection dropped. */
  | { kind: 'offline' }
  /** Anything else (a server error, a proxy page). */
  | { kind: 'failed' };

type Send = typeof api;

/**
 * What the API will make of a name: the workspace address and the first project's prefix (`@thrustq/shared`, the same
 * helpers it uses). Both are fixed once created, so the form shows them. The address can still get a number when
 * another workspace has it. `undefined` while there is no name.
 */
export function namePreview(input: string): { slug: string; prefix: string } | undefined {
  const name = input.trim();
  return name === '' ? undefined : { slug: workspaceSlugFromName(name), prefix: projectPrefixFromName(name) };
}

/**
 * Creates the workspace from its name, the one field of F1; the API derives the address and the prefix. The name is
 * checked with the API's own `nameSchema` first. Never throws.
 */
export async function createWorkspace(input: string, send: Send = api): Promise<CreateWorkspaceOutcome> {
  const parsed = nameSchema.safeParse(input);
  if (!parsed.success) {
    // Code points, as `nameSchema` counts them.
    const length = [...input.trim()].length;
    const reason = length === 0 ? 'empty' : length > NAME_MAX_LENGTH ? 'too-long' : 'unusable';
    return { kind: 'invalid-name', reason };
  }
  try {
    const { workspace, triageProject } = await send('post', '/api/workspaces', { body: { name: parsed.data } });
    return { kind: 'created', to: firstRunPath(workspace.slug, triageProject.prefix) };
  } catch (error) {
    if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
    switch (error.code) {
      case 'validation_failed':
        return { kind: 'invalid-name', reason: 'unusable' };
      case 'conflict':
        return { kind: 'in-workspace' };
      case 'forbidden':
        return { kind: 'invite-only' };
      case 'rate_limited':
        return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
      case 'network_error':
        return { kind: 'offline' };
      default:
        return { kind: 'failed' };
    }
  }
}

/** The message for an outcome that keeps the person on the screen, or `undefined` for the others. */
export function createWorkspaceMessage(outcome: CreateWorkspaceOutcome): string | undefined {
  switch (outcome.kind) {
    case 'invalid-name':
      if (outcome.reason === 'empty') return 'Enter a name for your workspace.';
      if (outcome.reason === 'too-long') return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
      return "This name can't be used. Enter a different one.";
    case 'in-workspace':
      return "You're already in a workspace.";
    case 'rate-limited':
      return outcome.retryAfterSeconds === undefined
        ? 'Too many tries. Wait a few minutes and try again.'
        : `Too many tries. Try again in ${formatWait(outcome.retryAfterSeconds)}.`;
    case 'offline':
      return "Can't reach Thrustq. Check your connection and try again.";
    case 'failed':
      return 'Something went wrong. Try again.';
    default:
      return undefined;
  }
}
