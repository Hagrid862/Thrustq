import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOARD_CODE_MARKER, findBoardChunks } from './board-chunks';

describe('the built files of the board', () => {
  it('are the scripts that hold its attribute, named as the loader names them', async () => {
    const nextDir = await mkdtemp(path.join(tmpdir(), 'next-'));
    try {
      const chunks = path.join(nextDir, 'static/chunks');
      await mkdir(chunks, { recursive: true });
      await writeFile(path.join(chunks, 'board.js'), `jsx("div",{"${BOARD_CODE_MARKER}":""})`);
      await writeFile(path.join(chunks, 'list.js'), 'jsx("div",{})');
      await writeFile(path.join(chunks, 'styles.css'), `[${BOARD_CODE_MARKER}]{}`);
      expect(await findBoardChunks(nextDir)).toEqual(['static/chunks/board.js']);
    } finally {
      await rm(nextDir, { recursive: true, force: true });
    }
  });

  it('can be found: the board renders the attribute', async () => {
    const board = await readFile(path.join(import.meta.dirname, '../../components/issue-board.tsx'), 'utf8');
    expect(board).toContain(`${BOARD_CODE_MARKER}=""`);
  });
});
