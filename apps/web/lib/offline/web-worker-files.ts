/**
 * Which built files a web worker of the app loads (the parser of long texts, `lib/markdown/workers.ts`). Loaded on
 * demand, so a page's HTML does not name them, and the shell worker is told (`app/sw.js/route.ts`). Server only.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// As the bundler's loader is called: the worker's entry script, then the list of chunks it loads.
const WORKER_CALL = /"(static\/chunks\/turbopack-worker-[^"]+\.js)",\s*\[((?:"static\/chunks\/[^"]+",?\s*)*)\]/g;

/** The names, as the bundler's loader writes them (`static/chunks/…`), of the files of every web worker. */
export async function findWorkerFiles(nextDir: string): Promise<string[]> {
  const chunks = path.join(nextDir, 'static/chunks');
  const names = (await readdir(chunks)).filter((name) => name.endsWith('.js'));
  const files = new Set<string>();
  for (const script of await Promise.all(names.map((name) => readFile(path.join(chunks, name), 'utf8')))) {
    for (const [, entry, list] of script.matchAll(WORKER_CALL)) {
      files.add(String(entry));
      for (const [, name] of String(list).matchAll(/"([^"]+)"/g)) files.add(String(name));
    }
  }
  return [...files];
}
