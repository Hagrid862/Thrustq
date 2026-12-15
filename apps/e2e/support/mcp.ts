import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Page } from '@playwright/test';
import { appUrl } from './stack';

/** The built server (`pnpm --filter @thrustq/mcp build`, which the global setup runs). */
const serverFile = path.resolve(import.meta.dirname, '../../../packages/mcp/dist/index.js');

/** Makes an API token as the person who is signed in on `page`, the way the API tokens page does. Answers the secret. */
export async function makeToken(page: Page, scope: 'read' | 'read_write', name = `e2e ${scope}`): Promise<string> {
  const response = await page.request.post('/api/tokens', { data: { name, scope, expiresInDays: 7 } });
  if (response.status() !== 201) throw new Error(`Could not make a token: HTTP ${response.status()}`);
  return (await response.json()).secret as string;
}

/** The text of a tool result. */
export function textOf(result: unknown): string {
  return (result as { content: { text: string }[] }).content.map((part) => part.text).join('\n');
}

/** The JSON between the markers of a tool result. */
// biome-ignore lint/suspicious/noExplicitAny: a test reads whatever shape the tool answered
export function dataOf(result: unknown): Record<string, any> {
  const match = textOf(result).match(/<thrustq-data>\n([\s\S]*)\n<\/thrustq-data>/);
  if (!match?.[1]) throw new Error(`No data in: ${textOf(result)}`);
  return JSON.parse(match[1]);
}

export type McpSession = {
  client: Client;
  /** Everything the server wrote to its standard error so far. */
  stderr: () => string;
  /** The text of every answer the server gave, for the checks that a token is nowhere. */
  answers: string[];
  call: (name: string, args?: Record<string, unknown>) => Promise<Awaited<ReturnType<Client['callTool']>>>;
  close: () => Promise<void>;
};

/** Starts `node packages/mcp/dist/index.js` with the token and the address of the test stack, and connects a client. */
export async function startMcp(token: string): Promise<McpSession> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverFile],
    env: { ...getDefaultEnvironment(), THRUSTQ_URL: appUrl, THRUSTQ_TOKEN: token },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const client = new Client({ name: 'e2e', version: '0' });
  const answers: string[] = [];
  try {
    await client.connect(transport);
  } catch {
    // The server exits on a bad setting: the reason is on its standard error, which the caller reads.
    await new Promise((resolve) => setTimeout(resolve, 200));
    throw Object.assign(new Error(`The MCP server did not start. It said: ${stderr.trim()}`), { stderr });
  }
  return {
    client,
    stderr: () => stderr,
    answers,
    call: async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      answers.push(textOf(result));
      return result;
    },
    close: () => client.close(),
  };
}
