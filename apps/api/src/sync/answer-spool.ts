import { randomUUID } from 'node:crypto';
import { closeSync, openSync, read, unlinkSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

/** An answer up to this many bytes waits for its reader in memory; what is over it goes to a temporary file. */
export const SPOOL_MEMORY_BYTES = 128 * 1024;

/** Read from the file this much at a time. */
const READ_BYTES = 64 * 1024;

/**
 * The bytes of one answer between the build and the reader: written as fast as they are built, read as fast as the
 * client takes them. However slow the client, a large answer then holds disk and little memory (#629). The file has no
 * name once it is open, so the system frees it with the stream, or with the process.
 *
 * When the file can't be made or written (a full or read-only disk), the rest stays in memory, `keptInMemory` counts
 * it and `degraded` hears of it once. `failed` hears of a file that can't be read back, and must drop the connection:
 * the answer is incomplete.
 */
export class AnswerSpool extends Readable {
  private readonly memory: Buffer[] = [];
  private memoryBytes = 0;
  private fd: number | null = null;
  private fileBytes = 0;
  private fileRead = 0;
  /** What came after the file could no longer be written, in order. */
  private readonly rest: Buffer[] = [];
  private fileBroken = false;
  /** Bytes held in memory because the file can't take them. */
  keptInMemory = 0;
  private complete = false;
  private reading = false;
  private wanted = false;

  constructor(
    private readonly failed: (error: unknown) => void,
    private readonly degraded: (error: unknown) => void = () => {},
  ) {
    super();
  }

  /** Takes the next bytes. Never throws, and does nothing once the reader has gone. */
  append(chunk: Buffer): void {
    if (this.destroyed) return;
    // Once one chunk is in the file, all that follow are: the reader takes memory first, then the file, then the rest.
    if (!this.fileBroken && this.fd === null && this.memoryBytes + chunk.length <= SPOOL_MEMORY_BYTES) {
      this.memory.push(chunk);
      this.memoryBytes += chunk.length;
    } else if (this.fileBroken || !this.writeToFile(chunk)) {
      this.rest.push(chunk);
      this.keptInMemory += chunk.length;
    }
    this.serve();
  }

  private writeToFile(chunk: Buffer): boolean {
    try {
      this.fd ??= openUnnamed();
      for (let at = 0; at < chunk.length; ) {
        at += writeSync(this.fd, chunk, at, chunk.length - at, this.fileBytes + at);
      }
      this.fileBytes += chunk.length;
      return true;
    } catch (error) {
      // Whatever part of the chunk got there is past `fileBytes` and never read.
      this.fileBroken = true;
      this.degraded(error);
      return false;
    }
  }

  /** No more bytes come: the stream ends after the last one. */
  finish(): void {
    this.complete = true;
    this.serve();
  }

  override _read(): void {
    this.wanted = true;
    this.serve();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.memory.length = 0;
    this.rest.length = 0;
    // A read in progress closes the file when it returns: the number must not be reused while it runs.
    if (!this.reading) this.close();
    callback(error);
  }

  private serve(): void {
    if (!this.wanted || this.reading || this.destroyed) return;
    const chunk = this.memory.shift();
    if (chunk) {
      this.memoryBytes -= chunk.length;
      this.wanted = false;
      this.push(chunk);
    } else if (this.fd !== null && this.fileRead < this.fileBytes) {
      this.readFile(this.fd);
    } else if (this.rest.length > 0) {
      this.wanted = false;
      this.push(this.rest.shift());
    } else if (this.complete) {
      this.wanted = false;
      this.push(null);
    }
  }

  private readFile(fd: number): void {
    this.reading = true;
    const buffer = Buffer.allocUnsafe(Math.min(READ_BYTES, this.fileBytes - this.fileRead));
    read(fd, buffer, 0, buffer.length, this.fileRead, (error, length) => {
      this.reading = false;
      if (this.destroyed) return this.close();
      if (error || length === 0) return this.fail(error ?? new Error('The answer file ended too soon'));
      this.fileRead += length;
      this.wanted = false;
      this.push(buffer.subarray(0, length));
    });
  }

  private fail(error: unknown): void {
    this.failed(error);
    this.destroy();
  }

  private close(): void {
    if (this.fd === null) return;
    closeSync(this.fd);
    this.fd = null;
  }
}

function openUnnamed(): number {
  const path = join(tmpdir(), `thrustq-answer-${randomUUID()}`);
  const fd = openSync(path, 'wx+', 0o600);
  unlinkSync(path);
  return fd;
}
