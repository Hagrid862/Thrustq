import { once } from 'node:events';
import { constants, createGzip, type Gzip } from 'node:zlib';
import type { PullResponse, SyncChange } from '@thrustq/shared';
import type { FirstSyncSink } from './pull.service.js';

/** Text is handed on once it is this long: a few milliseconds of work between two turns of the event loop. */
const PART_LENGTH = 256 * 1024;

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * `json`: the response as `JSON.stringify` writes it. `ndjson`: one JSON value a line, the response without `changes`,
 * then each change, then `{"end": <number of changes>}` (sync-protocol.md, "A first sync as lines").
 */
export type PullBodyFormat = 'json' | 'ndjson';

/**
 * Writes a first sync as bytes while its rows are read, so neither the rows nor the text of a whole workspace are ever
 * in memory at once, and other requests are served in between (#616, #617). With `gzip` the bytes are a gzip stream, a
 * tenth of the size. `write` must take every chunk at once: nothing here waits for the reader.
 */
export class PullBodyWriter implements FirstSyncSink {
  private readonly zip: Gzip | null;
  private readonly ended: Promise<unknown> | null;
  private text = '';
  private count = 0;
  /** The answer was written as one value: nothing closes it. */
  private closedByValue = false;
  /** Bytes handed to `write` so far. */
  length = 0;

  constructor(
    private readonly write: (chunk: Buffer) => void,
    private readonly options: { format: PullBodyFormat; gzip: boolean },
  ) {
    // Level 1: several times faster than the default for a slightly larger answer.
    this.zip = options.gzip ? createGzip({ level: 1 }) : null;
    this.zip?.on('data', (chunk: Buffer) => this.send(chunk));
    this.ended = this.zip ? once(this.zip, 'end') : null;
  }

  async head(head: Parameters<FirstSyncSink['head']>[0]): Promise<void> {
    const json = JSON.stringify(head);
    this.text += this.options.format === 'ndjson' ? `${json}\n` : `${json.slice(0, -1)},"changes":[`;
  }

  async changes(changes: readonly SyncChange[]): Promise<void> {
    for (const change of changes) {
      const json = JSON.stringify(change);
      if (this.options.format === 'ndjson') this.text += `${json}\n`;
      else this.text += this.count === 0 ? json : `,${json}`;
      this.count++;
      if (this.text.length >= PART_LENGTH) await this.flush();
    }
  }

  /** An answer that has no `changes`, such as `reset`, as one value. */
  async value(response: PullResponse): Promise<void> {
    this.text += JSON.stringify(response);
    this.closedByValue = true;
  }

  /**
   * A space, sent at once, ahead of whatever is written next: before the answer, or between two of its values, where
   * JSON, and each line of lines, allows any number of them. It keeps a connection open whose answer is not built yet.
   * Never after `end`.
   */
  pad(): void {
    if (this.zip) {
      this.zip.write(' ');
      this.zip.flush(constants.Z_SYNC_FLUSH);
    } else this.send(Buffer.from(' '));
  }

  /** The end of the answer. Resolves when every byte has been given to `write`. */
  async end(): Promise<void> {
    if (!this.closedByValue) this.text += this.options.format === 'ndjson' ? `{"end":${this.count}}\n` : ']}';
    await this.flush();
    this.zip?.end();
    await this.ended;
  }

  /** Gives up: frees the compressor. */
  discard(): void {
    this.zip?.destroy();
  }

  private async flush(): Promise<void> {
    const text = this.text;
    this.text = '';
    if (!this.zip) {
      this.send(Buffer.from(text));
      await turn();
    } else if (this.zip.write(text)) await turn();
    else await once(this.zip, 'drain');
  }

  private send(chunk: Buffer): void {
    this.length += chunk.length;
    this.write(chunk);
  }
}
