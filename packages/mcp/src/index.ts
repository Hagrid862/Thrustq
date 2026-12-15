#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ThrustqError } from './api.js';
import { ConfigError, readConfig } from './config.js';
import { makeRedactor } from './redact.js';
import { createThrustqServer } from './server.js';

// Standard output is the protocol: everything for a person goes to standard error, through one function that takes the
// token out of the line first. No stack is ever printed: a stack can hold the text of the failing call.
const redact = makeRedactor(process.env.THRUSTQ_TOKEN?.trim() || 'no-token-set');
const log = (line: string) => process.stderr.write(`thrustq-mcp: ${redact(line)}\n`);

function fail(message: string): never {
  log(message);
  process.exit(1);
}

process.on('uncaughtException', (error) =>
  fail(`Unexpected error: ${error instanceof Error ? error.message : 'unknown'}`),
);
process.on('unhandledRejection', (error) =>
  fail(`Unexpected error: ${error instanceof Error ? error.message : 'unknown'}`),
);

async function main(): Promise<void> {
  const config = readConfig(process.env);
  const { server, scope } = await createThrustqServer({ ...config, log });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // The client closing its end of the pipe is the normal way to stop.
  process.stdin.on('end', () => process.exit(0));
  log(`ready, ${scope === 'read_write' ? 'read and write' : 'read only'} access to ${new URL(config.baseUrl).host}`);
}

main().catch((error) => {
  if (error instanceof ConfigError || error instanceof ThrustqError) fail(error.message);
  fail(`Unexpected error: ${error instanceof Error ? error.message : 'unknown'}`);
});
