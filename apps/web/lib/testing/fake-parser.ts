/**
 * Tests only: stands in for the worker of the Markdown parser (`lib/markdown/parse.worker.ts`), which jsdom can't run.
 * It answers when the test says so.
 */
import { parseMarkdown } from '../markdown/parse';
import type { WorkerReply } from '../markdown/workers';

export class FakeParser {
  /** Every worker the page has started, in order. */
  static started: FakeParser[] = [];
  onmessage: ((event: { data: WorkerReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  texts: string[] = [];
  terminated = false;

  constructor() {
    FakeParser.started.push(this);
  }

  static get last(): FakeParser {
    const last = FakeParser.started.at(-1);
    if (!last) throw new Error('No parser was started');
    return last;
  }

  postMessage(text: string) {
    this.texts.push(text);
  }

  terminate() {
    this.terminated = true;
  }

  /** The worker's code has arrived. */
  load() {
    this.onmessage?.({ data: { ready: true, files: [] } });
  }

  /**
   * Answers for the text it was given last, as the worker does. `ms` is the time it says the parser took: by default too
   * long for the page to parse the text itself the next time.
   */
  answer(ms = 1_000) {
    this.onmessage?.({ data: { tree: parseMarkdown(this.texts.at(-1) ?? ''), ms } });
  }
}
