import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ServerBusyException, ValidationException } from '../common/errors.js';

/** Uploads one API process reads at once, and one person's share of them. Each holds up to a file's bytes in memory. */
export const UPLOADS_AT_ONCE = 8;
export const UPLOADS_AT_ONCE_PER_PERSON = 3;

export const refuseFile = (message: string) => new ValidationException([{ path: ['file'], message }]);

/**
 * The bytes of an upload, read after the person has been checked: no body parser holds a file for someone who may not
 * send one. Stops keeping the bytes at `limit`, and reads the rest to nowhere so the answer can reach the sender.
 */
export async function readBody(request: Request, limit: number): Promise<Buffer> {
  if (!request.is('application/octet-stream')) throw refuseFile('Send the file as application/octet-stream');
  const tooLarge = () => refuseFile(`A file can be ${Math.floor(limit / 1024 / 1024)} MB at most`);
  if (Number(request.headers['content-length'] ?? 0) > limit) {
    request.resume();
    throw tooLarge();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) chunks.length = 0;
      else chunks.push(chunk);
    }
  } catch {
    // The sender went away half way: nothing of the server's to report.
    throw refuseFile('The upload was interrupted');
  }
  if (size > limit) throw tooLarge();
  if (size === 0) throw refuseFile('The file is empty');
  return Buffer.concat(chunks, size);
}

/** Counts the uploads being read in this process. Over the limit the answer is `503`, to try again in a moment. */
@Injectable()
export class UploadGate {
  private running = 0;
  private readonly byPerson = new Map<string, number>();

  async run<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const mine = this.byPerson.get(userId) ?? 0;
    if (this.running >= UPLOADS_AT_ONCE || mine >= UPLOADS_AT_ONCE_PER_PERSON) throw new ServerBusyException(2);
    this.running += 1;
    this.byPerson.set(userId, mine + 1);
    try {
      return await work();
    } finally {
      this.running -= 1;
      const left = (this.byPerson.get(userId) ?? 1) - 1;
      if (left === 0) this.byPerson.delete(userId);
      else this.byPerson.set(userId, left);
    }
  }
}
