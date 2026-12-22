import { DrizzleQueryError } from 'drizzle-orm';

/**
 * What the log says about an unexpected error: its stack. A failed query is the exception, because Drizzle's message
 * has the query's parameters (an address, a hash), and the database's own `detail` can name the values of a unique
 * violation. So that case logs the database error's code and message and the call frames, never the parameters.
 */
export function errorForLog(exception: unknown): string {
  if (exception instanceof DrizzleQueryError) {
    const cause = exception.cause as { code?: unknown; message?: unknown } | undefined;
    const code = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
    const reason = typeof cause?.message === 'string' ? cause.message : 'unknown cause';
    // Only what follows the message: a parameter can have lines that look like frames. A stack that doesn't start
    // with the message (it can't, today) gives no frames at all rather than a guess.
    const stack = exception.stack ?? '';
    const header = `${exception.name}: ${exception.message}`;
    const frames = stack.startsWith(header)
      ? stack
          .slice(header.length)
          .split('\n')
          .filter((line) => line.trimStart().startsWith('at '))
      : [];
    return [`Query failed${code}: ${reason}`, ...frames].join('\n');
  }
  return exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
}
