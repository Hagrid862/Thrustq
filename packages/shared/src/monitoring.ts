// What leaves the app for the error tracker (#143, docs/guides/monitoring.md). The API, the web server and the browser
// all pass their events through `scrubEvent`. It builds a new event from the fields listed here, so anything else an
// SDK collects (the request with its URL, headers, cookies and body, the user, breadcrumbs, the server's name) is
// dropped without being named. Not exported from the package root: the browser loads it only when an error happens.

const MAX_TEXT = 500;

/** Removes what could be personal or secret from a free text, such as an error message. */
export function scrubText(text: string): string {
  return (
    text
      .slice(0, 4 * MAX_TEXT)
      // A query or a fragment of a URL or a path: sign-in and invitation tokens travel there.
      .replace(/((?:https?:\/\/|\/)[^\s"'`?#)]*)[?#][^\s"'`)]*/g, '$1')
      .replace(/[^\s"'`<>()/=:,;]+(?:@|%40)[^\s"'`<>()/=:,;]+/gi, '[email]')
      // Quoted text is often what a person typed (a JSON parse error quotes its input). A single-quoted identifier,
      // as in "reading 'name'", is kept.
      .replace(/"[^"]*"|`[^`]*`/g, '"[text]"')
      .replace(/(?<![A-Za-z0-9])'(?![A-Za-z_$][\w$.]{0,40}')[^']*'(?![A-Za-z0-9])/g, "'[text]'")
      // Keys, tokens, hashes and IDs: long runs with a digit in them.
      .replace(/(?=[A-Za-z0-9_+=-]*\d)[A-Za-z0-9_+=-]{24,}/g, '[redacted]')
      // Sign-in codes and other long numbers.
      .replace(/\b\d{6,}\b/g, '[number]')
      .slice(0, MAX_TEXT)
  );
}

/**
 * The file of a stack frame, without a query or a fragment. In a browser, code that is not one of the app's built files
 * is reported as the page's URL, which names the workspace, so it becomes `page`.
 */
function scrubFile(file: string): string {
  const path = file.split(/[?#]/, 1)[0] ?? '';
  return /^https?:/i.test(path) && !path.includes('/_next/') ? 'page' : path;
}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

/** `source[key]` for each key that holds a value of the type `check` accepts, passed through `clean`. */
function pick(source: Fields, keys: readonly string[], clean: (value: string) => string = (value) => value): Fields {
  const result: Fields = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string') result[key] = clean(value);
    else if (typeof value === 'number' || typeof value === 'boolean') result[key] = value;
  }
  return result;
}

function scrubFrame(frame: unknown): Fields {
  if (!isObject(frame)) return {};
  return {
    ...pick(frame, ['lineno', 'colno', 'in_app', 'platform']),
    ...pick(frame, ['filename', 'abs_path', 'module'], scrubFile),
    ...pick(frame, ['function'], (name) => scrubText(name)),
  };
}

function scrubException(value: unknown): Fields {
  if (!isObject(value)) return {};
  const { stacktrace, mechanism } = value;
  return {
    ...pick(value, ['type', 'value'], scrubText),
    ...(isObject(mechanism) ? { mechanism: pick(mechanism, ['type', 'handled']) } : {}),
    ...(isObject(stacktrace) && Array.isArray(stacktrace.frames)
      ? { stacktrace: { frames: stacktrace.frames.map(scrubFrame) } }
      : {}),
  };
}

/** The tags the app sets itself. `route` is a route's pattern (`/api/issues/:id`), never a path someone opened. */
const TAGS = ['route', 'method', 'status', 'request_id', 'job', 'source'] as const;

/** A copy of an error event with only the safe fields. Use it as the SDK's `beforeSend`. */
export function scrubEvent<Event extends object>(event: Event): Event {
  const source = event as Fields;
  const { exception, tags, sdk } = source;
  const result: Fields = {
    ...pick(source, ['event_id', 'timestamp', 'platform', 'level', 'release', 'environment']),
    ...pick(source, ['message'], scrubText),
  };
  if (isObject(exception) && Array.isArray(exception.values)) {
    result.exception = { values: exception.values.map(scrubException) };
  }
  if (isObject(tags)) result.tags = pick(tags, TAGS, (tag) => tag.slice(0, 200));
  if (isObject(sdk)) result.sdk = pick(sdk, ['name', 'version']);
  return result as Event;
}

/**
 * Protects the monthly quota: `true` for the first `key` in each `windowMs`, and at most `limit` times in all per
 * window.
 */
export function createThrottle({ limit, windowMs }: { limit: number; windowMs: number }) {
  let start = 0;
  const seen = new Set<string>();
  return (key: string, now: number = Date.now()): boolean => {
    if (now - start >= windowMs) {
      start = now;
      seen.clear();
    }
    if (seen.has(key) || seen.size >= limit) return false;
    seen.add(key);
    return true;
  };
}
