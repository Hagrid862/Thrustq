// Who sends now (#584). Every webhook that has something due gets turns of a few requests in a lane, one lane per
// webhook, so a webhook has one request in flight. Webhooks whose last request was slow share lanes of their own, so
// however many of them there are, they never take the lanes of the others. A lane that is free is filled again at once,
// so a backlog drains without waiting for the next run of the job.

export interface LaneCandidate {
  readonly id: string;
  readonly slow: boolean;
}

export interface LaneOptions {
  /** Webhooks in flight at once, the slow ones not counted. */
  readonly lanes: number;
  /** Slow webhooks in flight at once. */
  readonly slowLanes: number;
  /** Webhooks with something due, the longest waiting first. */
  readonly due: () => Promise<readonly LaneCandidate[]>;
  /** One turn of a webhook. False: it sent nothing, so there is no point in asking again at once. */
  readonly visit: (id: string) => Promise<boolean>;
  readonly failed: (error: unknown) => void;
}

export class WebhookLanes {
  private readonly busy = new Map<string, { slow: boolean; done: Promise<void> }>();
  /** When each webhook last got a lane: the one that waited longest is next, so none is left out. */
  private readonly turnOf = new Map<string, number>();
  private turns = 0;
  private filling: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private waiting: (() => void)[] = [];

  constructor(private readonly options: LaneOptions) {}

  /** Gives free lanes to webhooks with something due. Returns at once. */
  fill(): void {
    if (this.stopped) return;
    if (this.filling) {
      this.again = true;
      return;
    }
    this.filling = this.start()
      .catch(this.options.failed)
      .finally(() => {
        this.filling = null;
        if (this.again) {
          this.again = false;
          this.fill();
        }
        this.settle();
      });
  }

  /** Resolves when no lane is in use and nothing is left to give one to. */
  idle(): Promise<void> {
    if (!this.filling && this.busy.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** Starts no new turn, and waits for the requests in flight. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.filling;
    await Promise.all([...this.busy.values()].map((lane) => lane.done));
  }

  get stopping(): boolean {
    return this.stopped;
  }

  private async start(): Promise<void> {
    const due = await this.options.due();
    if (this.stopped) return;
    let slowInUse = [...this.busy.values()].filter((lane) => lane.slow).length;
    let inUse = this.busy.size - slowInUse;
    // A stable sort: among webhooks that never had a turn, the longest waiting stays first.
    const next = due
      .filter((candidate) => !this.busy.has(candidate.id))
      .sort((a, b) => (this.turnOf.get(a.id) ?? 0) - (this.turnOf.get(b.id) ?? 0));
    for (const { id, slow } of next) {
      if (slow ? slowInUse >= this.options.slowLanes : inUse >= this.options.lanes) continue;
      if (slow) slowInUse++;
      else inUse++;
      this.turnOf.set(id, ++this.turns);
      const done = this.options
        .visit(id)
        .catch((error: unknown) => {
          this.options.failed(error);
          return false;
        })
        .then((sent) => {
          this.busy.delete(id);
          if (sent) this.fill();
          this.settle();
        });
      this.busy.set(id, { slow, done });
    }
  }

  private settle(): void {
    if (this.filling || this.busy.size > 0) return;
    for (const resolve of this.waiting.splice(0)) resolve();
  }
}
