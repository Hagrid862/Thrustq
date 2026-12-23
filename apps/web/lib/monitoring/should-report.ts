// Which browser errors are worth a part of the quota. What a user's network or session does is not a fault of the app.

/** The messages browsers give a request that never got an answer. */
const NETWORK = /failed to fetch|networkerror|network request failed|load failed|loading chunk|failed to load chunk/i;

export function shouldReport(error: unknown): boolean {
  // Not an `Error`: an event without one ("Script error." from an extension) or a rejection with a plain value.
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError' || error.name === 'ChunkLoadError') return false;
  const { code, status, digest } = error as { code?: unknown; status?: unknown; digest?: unknown };
  // Thrown on the server, where it is already reported.
  if (digest !== undefined) return false;
  if (error.name === 'ApiRequestError') {
    // No answer, signed out, or not there. A 5xx is reported by the API itself.
    if (code === 'network_error' || status === 401 || status === 404) return false;
    if (typeof status === 'number' && status >= 500) return false;
  }
  return !NETWORK.test(error.message);
}
