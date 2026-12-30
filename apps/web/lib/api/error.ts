import { type ApiErrorCode, type ApiErrorIssue, apiErrorSchema } from '@thrustq/shared';

/**
 * The API's codes, plus two for answers that never reached it:
 * `network_error` (offline, or the connection dropped) and `invalid_response` (not the API's body, e.g. a proxy page).
 */
export type ApiRequestErrorCode = ApiErrorCode | 'network_error' | 'invalid_response';

type Init = {
  code: ApiRequestErrorCode;
  /** The HTTP status, or 0 when there was no response. A success cut off halfway keeps its own. */
  status: number;
  requestId?: string;
  issues?: ApiErrorIssue[];
  retryAfterSeconds?: number;
  cause?: unknown;
};

/** The one error every failed API call throws. Branch on `code`; show `requestId` so a report can be traced. */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';
  readonly code: ApiRequestErrorCode;
  readonly status: number;
  readonly requestId: string | undefined;
  /** Empty unless `code` is `validation_failed`. */
  readonly issues: ApiErrorIssue[];
  /** From the `Retry-After` header (in seconds) of a 429 or 503, when the API sent one. */
  readonly retryAfterSeconds: number | undefined;

  constructor(message: string, { code, status, requestId, issues = [], retryAfterSeconds, cause }: Init) {
    super(message, { cause });
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.issues = issues;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** `Retry-After` as whole seconds. The API sends seconds; an HTTP date or anything else is ignored. */
function retryAfter(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim();
  return value && /^\d+$/.test(value) ? Number(value) : undefined;
}

/** The error for a response that is not what the endpoint promised: a failure status, or a success that isn't JSON. */
export function errorFromResponse(response: Response, body: unknown): ApiRequestError {
  const parsed = apiErrorSchema.safeParse(body);
  const { status } = response;
  if (!response.ok && parsed.success) {
    const { message, ...rest } = parsed.data;
    return new ApiRequestError(message, { ...rest, status, retryAfterSeconds: retryAfter(response) });
  }
  return new ApiRequestError(`The server answered ${status} with an unexpected body`, {
    // The status alone says the session is gone, whoever wrote the body.
    code: status === 401 ? 'unauthorized' : 'invalid_response',
    status,
    requestId: response.headers.get('x-request-id') ?? undefined,
  });
}
