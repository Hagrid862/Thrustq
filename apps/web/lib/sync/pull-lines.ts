/**
 * A first sync answered a change a line (sync-protocol.md, "A first sync as lines"): a whole workspace can be longer
 * than a string can be in a browser, so it is never read as one (#617).
 */
import { PULL_LINES_TYPE, type PullResponse, pullLinesReader } from '@thrustq/shared';

/** A pull answer already read and checked, so the engine doesn't parse it (and copy every row) again. */
export class ParsedPull {
  constructor(readonly response: PullResponse) {}
}

async function read(body: ReadableStream<Uint8Array>): Promise<ParsedPull> {
  const answer = pullLinesReader();
  const decoder = new TextDecoder();
  const stream = body.getReader();
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await stream.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) answer.line(line);
      if (done) break;
    }
  } catch (error) {
    await stream.cancel().catch(() => {});
    throw error;
  }
  if (rest !== '') answer.line(rest);
  return new ParsedPull(answer.response());
}

/** `undefined` for an answer in any other form, which is read as JSON (a server from before this, a reset). */
export function readPullLines(response: Response): Promise<ParsedPull> | undefined {
  if (!response.headers.get('content-type')?.startsWith(PULL_LINES_TYPE) || !response.body) return undefined;
  return read(response.body);
}
