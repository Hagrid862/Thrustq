/**
 * Which built files hold the board's code. It is loaded on demand, so a page's HTML does not name it, and the shell
 * worker is told (`app/sw.js/route.ts`). Server only: the marker must not be in any other file of the app.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** An attribute `components/issue-board.tsx` renders. It survives minification. */
export const BOARD_CODE_MARKER = 'data-board-code';

/** The names, as the bundler's loader writes them (`static/chunks/…`), of the scripts that hold the marker. */
export async function findBoardChunks(nextDir: string): Promise<string[]> {
  const chunks = path.join(nextDir, 'static/chunks');
  const names = (await readdir(chunks)).filter((name) => name.endsWith('.js'));
  const marked = await Promise.all(
    names.map(async (name) => (await readFile(path.join(chunks, name), 'utf8')).includes(BOARD_CODE_MARKER)),
  );
  return names.filter((_, index) => marked[index]).map((name) => `static/chunks/${name}`);
}
