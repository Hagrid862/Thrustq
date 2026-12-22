import { once } from 'node:events';
import { createGzip } from 'node:zlib';
import type { PullResponse } from '@thrustq/shared';

/** How many changes are turned into text in one go: about 300 kB, a few milliseconds of work. */
const CHANGES_PER_PART = 1000;

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The text of `JSON.stringify(response)`, in parts. */
function* jsonParts(response: PullResponse): Generator<string> {
  if (response.type !== 'changes') {
    yield JSON.stringify(response);
    return;
  }
  const { changes, ...head } = response;
  yield `${JSON.stringify(head).slice(0, -1)},"changes":[`;
  for (let from = 0; from < changes.length; from += CHANGES_PER_PART) {
    const list = JSON.stringify(changes.slice(from, from + CHANGES_PER_PART)).slice(1, -1);
    yield from === 0 ? list : `,${list}`;
  }
  yield ']}';
}

/**
 * A pull answer as the bytes to send, made a part at a time with other requests served in between: stringifying a
 * whole workspace in one call stops the process for hundreds of milliseconds (#616). With `gzip` the bytes are a
 * gzip stream, a tenth of the size, so an answer waiting for a slow reader takes little memory.
 */
export async function encodePullBody(response: PullResponse, { gzip }: { gzip: boolean }): Promise<Buffer[]> {
  const chunks: Buffer[] = [];
  if (!gzip) {
    for (const part of jsonParts(response)) {
      chunks.push(Buffer.from(part));
      await turn();
    }
    return chunks;
  }
  // Level 1: several times faster than the default for a slightly larger answer.
  const zip = createGzip({ level: 1 });
  zip.on('data', (chunk: Buffer) => chunks.push(chunk));
  const ended = once(zip, 'end');
  for (const part of jsonParts(response)) {
    if (zip.write(part)) await turn();
    else await once(zip, 'drain');
  }
  zip.end();
  await ended;
  return chunks;
}
