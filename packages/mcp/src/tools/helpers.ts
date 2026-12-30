import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { ThrustqError } from '../api.js';
import { dataResult, errorResult } from '../result.js';

export type ToolSetup = {
  /** Where an unexpected error (a bug here, never a failed call) is logged, redacted and without a stack. */
  log: (line: string) => void;
  /** Takes the token out of a text. Every answer passes through it, so even an API that echoes the header leaks nothing. */
  redact: (text: string) => string;
  /** A sentence for the person when the token is about to expire, from the clock at the moment of the call. */
  notice: () => string | undefined;
};

function redacted(result: CallToolResult, redact: (text: string) => string): CallToolResult {
  return {
    ...result,
    content: result.content.map((part) => (part.type === 'text' ? { ...part, text: redact(part.text) } : part)),
  };
}

/** Adds the expiry warning as a part of its own, outside the data markers: it comes from this server, not from Thrustq. */
function withNotice(result: CallToolResult, setup: ToolSetup): CallToolResult {
  const notice = setup.notice();
  return notice ? { ...result, content: [...result.content, { type: 'text', text: notice }] } : result;
}

const READY = Symbol('ready');

/** For a handler whose answer is more than data, such as an image: it is sent as it is. */
export function asResult(result: CallToolResult): { [READY]: CallToolResult } {
  return { [READY]: result };
}

function resultOf(answer: unknown): CallToolResult {
  if (typeof answer === 'object' && answer !== null && READY in answer) {
    return (answer as { [READY]: CallToolResult })[READY];
  }
  return dataResult(answer);
}

/**
 * Registers one tool. The handler answers the data; a `ThrustqError` becomes a readable failed result, and anything
 * else a short generic one, so no stack and no internal text reaches the agent.
 */
export function defineTool<Shape extends z.ZodRawShape>(
  server: McpServer,
  setup: ToolSetup,
  name: string,
  config: { title: string; description: string; inputSchema: Shape; annotations: ToolAnnotations },
  handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>,
): void {
  // The SDK checks the arguments against `inputSchema` before it calls the handler.
  server.registerTool(name, config, (async (args: z.infer<z.ZodObject<Shape>>) => {
    try {
      return withNotice(redacted(resultOf(await handler(args)), setup.redact), setup);
    } catch (error) {
      if (error instanceof ThrustqError) return withNotice(redacted(errorResult(error.message), setup.redact), setup);
      setup.log(`${name} failed unexpectedly: ${error instanceof Error ? error.message : 'unknown error'}`);
      return errorResult(
        `${name} failed because of a problem in the Thrustq MCP server. Try again; if it persists, check its log.`,
      );
    }
  }) as never);
}

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
export const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
export const WRITE_IDEMPOTENT: ToolAnnotations = { ...WRITE, idempotentHint: true };
export const DESTRUCTIVE: ToolAnnotations = { ...WRITE, destructiveHint: true };

/** A page of a list the API answers whole: the cursor is the position of the next item. */
export function pageOf<T>(items: T[], limit: number | undefined, cursor: string | undefined) {
  const size = limit ?? 50;
  if (cursor !== undefined && !/^\d{1,6}$/.test(cursor)) {
    throw new ThrustqError('cursor is not valid: pass next_cursor from the previous answer, or leave cursor out.');
  }
  const start = cursor ? Number(cursor) : 0;
  const end = start + size;
  return { items: items.slice(start, end), next_cursor: end < items.length ? String(end) : null };
}

/** What `limit` means for a list of issues or comments: at most 50, 25 when it is left out. */
export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 50;
