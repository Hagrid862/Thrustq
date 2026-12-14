/**
 * Hands a caught error to the global error handler, as if nothing had caught it. Where the global `reportError`
 * is missing (Node, jsdom, Safari before 15.4) it goes to the console, so that reporting never throws itself.
 */
export function safeReportError(error: unknown) {
  if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
  else console.error(error);
}
