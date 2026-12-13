/**
 * Counts what a person does, for the flows that promise a number of steps and a time (success criterion 4). Each call
 * of `step` is one action of a person (a click, a typed value, a key press, opening a link), named so a failure says
 * which one the path grew by.
 */
export class Steps {
  private readonly done: string[] = [];
  private readonly startedAt = Date.now();

  async step<T>(name: string, action: () => Promise<T>): Promise<T> {
    this.done.push(name);
    return action();
  }

  get names(): readonly string[] {
    return this.done;
  }

  get count(): number {
    return this.done.length;
  }

  /** Milliseconds since this was created. */
  get elapsedMs(): number {
    return Date.now() - this.startedAt;
  }
}
