import { ApiError } from './client.ts';
import { clip } from './text.ts';

// What of an imported issue depends on the team it goes to: the team's own status and its estimate scale.

/** A copy of `ESTIMATE_SCALE_VALUES` of packages/shared, as a script can't import the app. teams.test.ts keeps them the same. */
export const ESTIMATE_SCALE_VALUES: Readonly<Record<string, readonly number[]>> = {
  none: [],
  exponential: [1, 2, 4, 8, 16],
  fibonacci: [1, 2, 3, 5, 8],
  linear: [1, 2, 3, 4, 5],
  tshirt: [1, 2, 3, 5, 8],
};

/** `TEAM_STATUS_NAME_MAX` of packages/shared. */
export const STATUS_NAME_MAX = 40;

/** The estimate to send, or undefined when the team's scale doesn't have the source's value. */
export const estimateOnScale = (scale: string | undefined, value: number | undefined): number | undefined =>
  value !== undefined && ESTIMATE_SCALE_VALUES[scale ?? 'none']?.includes(value) ? value : undefined;

/** How two status names are compared: ignoring case, spaces and punctuation, so "To Do" is "Todo". */
export function statusKey(name: string): string {
  const bare = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '')
    .replace('cancelled', 'canceled');
  return bare || name.trim().toLowerCase();
}

const CLOSED = new Set(['done', 'canceled']);

/**
 * Whether an issue the source puts in `planned` may be in a status of `category`: the same one, or both still open (a
 * status called "In Review" can be in another category than the source's one for it). Never open for closed, or Done
 * for Canceled.
 */
export const statusFits = (category: string, planned: string): boolean =>
  category === planned || (!CLOSED.has(category) && !CLOSED.has(planned));

/** Whether an imported issue has the status the plan gives it: the category, or the status of the source's name. */
export function hasPlannedStatus(
  planned: { readonly status: string; readonly statusName?: string },
  detail: { readonly status: string; readonly status_name?: string | null },
): boolean {
  if (detail.status === planned.status) return true;
  if (planned.statusName === undefined || !detail.status_name) return false;
  const wanted = statusKey(clip(planned.statusName.trim(), STATUS_NAME_MAX).trim());
  return statusKey(detail.status_name) === wanted && statusFits(detail.status, planned.status);
}

export interface TeamStatus {
  readonly id: string;
  readonly team_id: string;
  readonly category: string;
  readonly name: string;
}

export interface StatusCounts {
  made: number;
  notMade: number;
}

export interface StatusOptions {
  /** False for a person who does not own the workspace: only an owner makes a status. */
  readonly mayMake: boolean;
  readonly dryRun: boolean;
  /** `POST /api/workspaces/{id}/teams/{teamId}/statuses`. */
  readonly make: (teamId: string, name: string, category: string) => Promise<TeamStatus>;
  readonly out: (line: string) => void;
  readonly counts: StatusCounts;
}

/** The statuses of the teams: matched by name, and made when the team has none of that name. */
export class TeamStatuses {
  /** By team and `statusKey`; null for a name that could not be made. */
  private readonly known = new Map<string, Pick<TeamStatus, 'id' | 'category'> | null>();
  private mayMake: boolean;
  private readonly options: StatusOptions;

  constructor(statuses: readonly TeamStatus[], options: StatusOptions) {
    this.options = options;
    this.mayMake = options.mayMake;
    for (const status of statuses) this.known.set(`${status.team_id}\n${statusKey(status.name)}`, status);
  }

  /**
   * The id of the team's status of this name, made with `category` when the team has none, or undefined, which leaves
   * the issue with its category: the status of that name does not fit it (`statusFits`), or it could not be made.
   */
  async idFor(teamId: string, name: string, category: string): Promise<string | undefined> {
    const clipped = clip(name.trim(), STATUS_NAME_MAX).trim();
    if (clipped === '') return undefined;
    const key = `${teamId}\n${statusKey(clipped)}`;
    let status = this.known.get(key);
    if (status === undefined) {
      status = await this.add(teamId, clipped, category);
      this.known.set(key, status);
    }
    return status && status.id !== '' && statusFits(status.category, category) ? status.id : undefined;
  }

  private async add(
    teamId: string,
    name: string,
    category: string,
  ): Promise<Pick<TeamStatus, 'id' | 'category'> | null> {
    const { counts, dryRun, out } = this.options;
    if (!this.mayMake) {
      counts.notMade++;
      return null;
    }
    if (dryRun) {
      counts.made++;
      out(`would    status "${name}" (${category})`);
      return { id: '', category };
    }
    try {
      const made = await this.options.make(teamId, name, category);
      counts.made++;
      out(`created  status "${made.name}" (${made.category})`);
      return made;
    } catch (error) {
      // Not allowed, or an API without the route: asking again for the next name would get the same answer.
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) this.mayMake = false;
      counts.notMade++;
      out(`warning: status "${name}" could not be made (${error instanceof Error ? error.message : String(error)})`);
      return null;
    }
  }
}
