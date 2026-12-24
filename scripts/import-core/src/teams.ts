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

/** `TEAM_STATUS_NAME_MAX` and `TEAM_STATUSES_MAX` of packages/shared. */
export const STATUS_NAME_MAX = 40;
export const STATUSES_MAX = 30;

/** Answers that stay the same however often the status is asked for: the issue then keeps its category. */
const REFUSED: ReadonlySet<number> = new Set([400, 403, 404, 422]);

/** The estimate to send, or undefined when the team's scale doesn't have the source's value. */
export const estimateOnScale = (scale: string | undefined, value: number | undefined): number | undefined =>
  value !== undefined && ESTIMATE_SCALE_VALUES[scale ?? 'none']?.includes(value) ? value : undefined;

/**
 * How two status names are compared when no status has the very name: ignoring case, spaces and punctuation, so
 * "To Do" is "Todo". `+` and `#` stay: "C++" is not "C#", and "QA +" is not "QA -".
 */
export function statusKey(name: string): string {
  const bare = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]/gu, '')
    .replace('cancelled', 'canceled');
  return bare || name.trim().toLowerCase();
}

const EXACT = new Set(['done', 'canceled', 'triage', 'duplicate']);

/** Every team has one status of each already, and nobody makes a second. */
const NEVER_MADE = new Set(['triage', 'duplicate']);

/**
 * Whether an issue the source puts in `planned` may be in a status of `category`: the same one, or both still open (a
 * status called "In Review" can be in another category than the source's one for it). Never open for closed, or Done
 * for Canceled.
 */
export const statusFits = (category: string, planned: string): boolean =>
  category === planned || (!EXACT.has(category) && !EXACT.has(planned));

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
  /** Why the first of `notMade` wasn't made. */
  why?: string;
}

export interface StatusOptions {
  /** False for a person who is not an owner or admin of the workspace: only they make a status. */
  readonly mayMake: boolean;
  readonly dryRun: boolean;
  /** `POST /api/workspaces/{id}/teams/{teamId}/statuses`. */
  readonly make: (teamId: string, name: string, category: string) => Promise<TeamStatus>;
  readonly out: (line: string) => void;
  readonly counts: StatusCounts;
}

/** The statuses of the teams: matched by name, and made when the team has none of that name. */
export class TeamStatuses {
  /** By team and the name in lower case. */
  private readonly named = new Map<string, Pick<TeamStatus, 'id' | 'category'>>();
  /** By team and `statusKey`: the first status of each, or null for a name that could not be made. */
  private readonly alike = new Map<string, Pick<TeamStatus, 'id' | 'category'> | null>();
  /** How many statuses each team has that count against `STATUSES_MAX`: not its `triage` and `duplicate` ones. */
  private readonly sizes = new Map<string, number>();
  private mayMake: boolean;
  private readonly options: StatusOptions;

  constructor(statuses: readonly TeamStatus[], options: StatusOptions) {
    this.options = options;
    this.mayMake = options.mayMake;
    for (const status of statuses) this.keep(status.team_id, status.name, status);
  }

  private keep(teamId: string, name: string, status: Pick<TeamStatus, 'id' | 'category'>): void {
    this.named.set(`${teamId}\n${name.trim().toLowerCase()}`, status);
    const key = `${teamId}\n${statusKey(name)}`;
    if (!this.alike.get(key)) this.alike.set(key, status);
    if (!NEVER_MADE.has(status.category)) this.sizes.set(teamId, (this.sizes.get(teamId) ?? 0) + 1);
  }

  /**
   * The id of the team's status of this name, made with `category` when the team has none, or undefined, which leaves
   * the issue with its category: the status of that name does not fit it (`statusFits`), or the server refuses to make
   * it. Throws when it could not be asked, so the issue is left for a later run.
   */
  async idFor(teamId: string, name: string, category: string): Promise<string | undefined> {
    const clipped = clip(name.trim(), STATUS_NAME_MAX).trim();
    if (clipped === '') return undefined;
    const key = `${teamId}\n${statusKey(clipped)}`;
    let status: Pick<TeamStatus, 'id' | 'category'> | null | undefined = this.named.get(
      `${teamId}\n${clipped.toLowerCase()}`,
    );
    if (status === undefined) status = this.alike.get(key);
    if (status === undefined) {
      if (NEVER_MADE.has(category)) return undefined;
      status = await this.add(teamId, clipped, category);
      if (status) this.keep(teamId, clipped, status);
      else this.alike.set(key, null);
    }
    return status && status.id !== '' && statusFits(status.category, category) ? status.id : undefined;
  }

  private async add(
    teamId: string,
    name: string,
    category: string,
  ): Promise<Pick<TeamStatus, 'id' | 'category'> | null> {
    const { counts, dryRun, out } = this.options;
    const full = (this.sizes.get(teamId) ?? 0) >= STATUSES_MAX;
    if (!this.mayMake || full) {
      counts.notMade++;
      counts.why ??= full
        ? `a team has at most ${STATUSES_MAX} statuses`
        : "only the workspace's owner or an admin can make one";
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
      // Anything else may be gone on a later run, which would not change an issue made now without its status.
      if (!(error instanceof ApiError && REFUSED.has(error.status))) throw error;
      // Not allowed, or an API without the route: asking again for the next name would get the same answer.
      if (error.status === 403 || error.status === 404) this.mayMake = false;
      counts.notMade++;
      counts.why ??= error.message;
      out(`warning: status "${name}" could not be made (${error.message})`);
      return null;
    }
  }
}
