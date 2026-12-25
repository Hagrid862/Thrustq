import { PULL_LINES_TYPE, type PullRequest, pullLinesReader, SYNC_USER_HEADER } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyPullChanges, openLocalDatabase } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { ParsedPull, readPullLines } from './pull-lines';
import { syncSenders } from './transport';

const { sendPull } = syncSenders(ANA);
const issue = upsert('issue', { ...rows.issue(id('d1'), WEB), title: 'Zażółć — 🚀' });
const answer = pull('1042', [issue, upsert('issue', rows.issue(id('d2'), WEB, 2))], {
  bootstrap: { workspace: true, projects: [WEB] },
});

function lines(of = answer) {
  const { changes, ...head } = of;
  return [head, ...changes, { end: changes.length }].map((value) => `${JSON.stringify(value)}\n`).join('');
}

/** `text` as an answer whose bytes arrive `size` at a time: inside a line, and inside a character. */
function arriving(text: string, size: number, type = `${PULL_LINES_TYPE}; charset=utf-8`) {
  const bytes = new TextEncoder().encode(text);
  let from = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (from >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(from, from + size));
      from += size;
    },
  });
  return new Response(body, { headers: { 'content-type': type } });
}

const request = (cursor: string | null): PullRequest => ({
  protocol_version: 1,
  workspace_id: WORKSPACE,
  cursor,
  held: { teams: [], projects: [] },
});

describe('a first sync as lines', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is read whatever the bytes arrive in', async () => {
    for (const size of [1, 7, 100_000]) {
      const read = await readPullLines(arriving(lines(), size));
      expect(read).toBeInstanceOf(ParsedPull);
      expect(read?.response).toEqual(answer);
    }
  });

  it('is refused when it is cut short', async () => {
    const cut = lines().split('\n').slice(0, -2).join('\n');
    await expect(readPullLines(arriving(cut, 50))).rejects.toThrow('before its end line');
  });

  it('leaves an answer of any other type to be read as JSON', () => {
    expect(readPullLines(arriving('{}', 10, 'application/json; charset=utf-8'))).toBeUndefined();
  });

  it('is asked for by a first sync only, and a JSON answer to it still works', async () => {
    const accepted: string[] = [];
    const named: (string | undefined)[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      named.push(headers[SYNC_USER_HEADER]);
      accepted.push(headers.accept as string);
      // A server from before this change answers JSON whatever is asked.
      return accepted.length === 1 ? arriving(lines(), 64) : Response.json(answer);
    });
    const signal = new AbortController().signal;

    const answering = vi.fn();
    expect(((await sendPull(request(null), signal, answering)) as ParsedPull).response).toEqual(answer);
    expect(answering).toHaveBeenCalledOnce();
    expect(await sendPull(request(null), signal)).toEqual(answer);
    expect(await sendPull(request('1042'), signal)).toEqual(answer);
    const asked = `${PULL_LINES_TYPE}, application/json`;
    expect(accepted).toEqual([asked, asked, 'application/json']);
    // However it is asked for, the request says whose copy it is.
    expect(named).toEqual([ANA, ANA, ANA]);
  });

  it('fails like an unreachable server when the answer is cut short', async () => {
    vi.stubGlobal('fetch', async () => arriving(lines().slice(0, -10), 64));
    // With the status of the success: how the engine tells a cut answer from no answer at all.
    await expect(sendPull(request(null), new AbortController().signal)).rejects.toMatchObject({
      code: 'network_error',
      status: 200,
    });
  });

  it('is stored whole when it is longer than one bulk write', async () => {
    useFreshIndexedDb();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    const reader = pullLinesReader();
    const many = Array.from({ length: 12_000 }, (_, index) =>
      upsert('issue', rows.issue(id(`${index + 100}`), WEB, index + 1)),
    );
    for (const line of lines(pull('1', many)).split('\n')) if (line !== '') reader.line(line);
    const response = reader.response();
    if (response.type !== 'changes') throw new Error('not changes');

    await applyPullChanges(db, response, { resultMarkAtSend: 0 });
    expect(await db.issue.count()).toBe(many.length);
    db.close();
  });
});
