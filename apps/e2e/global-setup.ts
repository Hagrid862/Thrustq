import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { startStack } from './support/stack';

const run = promisify(execFile);

export default async function globalSetup() {
  // The MCP server tests start the built `packages/mcp/dist/index.js`, so it is built first, in CI as on a laptop.
  await run('pnpm', ['--filter', '@thrustq/mcp...', 'build'], { cwd: path.resolve(import.meta.dirname, '../..') });
  if (process.env.E2E_STACK === 'external') return;
  await startStack();
}
