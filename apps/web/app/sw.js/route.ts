import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { findBoardChunks } from '../../lib/offline/board-chunks';
import { shellConfig } from '../../lib/offline/config';
import { findWorkerFiles } from '../../lib/offline/web-worker-files';
import { workerScript } from '../../lib/offline/worker';

// The worker names its cache after the build, so the script is built per request from the running build.
export const dynamic = 'force-dynamic';

let buildId: Promise<string> | undefined;

/** `.next/BUILD_ID`, which `next build` writes and `next start` and the standalone server read from their folder. */
function readBuildId(): Promise<string> {
  buildId ??= readFile(path.join(process.cwd(), '.next/BUILD_ID'), 'utf8').then((id) => id.trim());
  return buildId;
}

let boardChunks: Promise<string[]> | undefined;

/** A build that can't be read for them is served a worker all the same: only the board then waits for a connection. */
function readBoardChunks(): Promise<string[]> {
  boardChunks ??= findBoardChunks(path.join(process.cwd(), '.next')).catch(() => []);
  return boardChunks;
}

let workerFiles: Promise<string[]> | undefined;

/** As above: without them, long texts are only formatted offline once the page has run the parser. */
function readWorkerFiles(): Promise<string[]> {
  workerFiles ??= findWorkerFiles(path.join(process.cwd(), '.next')).catch(() => []);
  return workerFiles;
}

/**
 * The service worker of the app shell (#457). It is a route and not a file in `public/` because its text carries the
 * build: a worker the browser sees changed is a worker it installs, and a new build must install one that drops the old
 * build's cache. Served from the root so its scope is the whole app; never kept by the browser's own cache.
 */
export async function GET() {
  const id = await readBuildId().catch(() => null);
  // No build to name (development, or a build folder without its ID): no worker. 404 makes `register` fail quietly.
  if (!id) return new Response('No service worker without a build.', { status: 404 });
  const script = workerScript(shellConfig(id, await readBoardChunks(), await readWorkerFiles()));
  return new Response(script, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache, max-age=0' },
  });
}
