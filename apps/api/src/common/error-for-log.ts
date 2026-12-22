import { DrizzleQueryError } from 'drizzle-orm';

/**
 * Whether `value` carries a query and its parameters: Drizzle's error, or a copy of one, such as the plain object
 * pg-boss emits (`{ ...error, message, stack }`).
 */
export function isQueryError(value: unknown): value is { message: string; stack?: string; cause?: unknown } {
  if (value instanceof DrizzleQueryError) return true;
  return typeof value === 'object' && value !== null && 'query' in value && 'params' in value;
}

/**
 * What the log says about an unexpected error: its stack. A failed query is the exception, because Drizzle's message
 * has the query's parameters (an address, a hash), and the database's own `detail` can name the values of a unique
 * violation. So that case logs the database error's code and message and the call frames, never the parameters.
 */
export function errorForLog(exception: unknown): string {
  if (isQueryError(exception)) {
    const cause = exception.cause as { code?: unknown; message?: unknown } | undefined;
    const code = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
    const reason = typeof cause?.message === 'string' ? cause.message : 'unknown cause';
    // Only what follows the message: a parameter can have lines that look like frames. A stack that doesn't hold
    // the message gives no frames at all rather than a guess.
    const message = typeof exception.message === 'string' ? exception.message : '';
    const stack = typeof exception.stack === 'string' ? exception.stack : '';
    const at = message ? stack.indexOf(message) : -1;
    const frames =
      at < 0
        ? []
        : stack
            .slice(at + message.length)
            .split('\n')
            .filter((line) => line.trimStart().startsWith('at '));
    return [`Query failed${code}: ${reason}`, ...frames].join('\n');
  }
  return exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
}
