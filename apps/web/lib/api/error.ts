import { type ApiErrorCode, type ApiErrorIssue, apiErrorSchema } from '@thrustq/shared';

/**
 * The API's codes, plus two for answers that never reached it:
 * `network_error` (offline, or the connection dropped) and `invalid_response` (not the API's body, e.g. a proxy page).
 */
export type ApiRequestErrorCode = ApiErrorCode | 'network_error' | 'invalid_response';

type Init = {
  code: ApiRequestErrorCode;
  /** The HTTP status, or 0 when there was no response. */
  status: number;
  requestId?: string;
  issues?: ApiErrorIssue[];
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

  constructor(message: string, { code, status, requestId, issues = [], cause }: Init) {
    super(message, { cause });
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.issues = issues;
  }
}

/** The error for a response that is not what the endpoint promised: a failure status, or a success that isn't JSON. */
export function errorFromResponse(response: Response, body: unknown): ApiRequestError {
  const parsed = apiErrorSchema.safeParse(body);
  const { status } = response;
  if (!response.ok && parsed.success) {
    const { message, ...rest } = parsed.data;
    return new ApiRequestError(message, { ...rest, status });
  }
  return new ApiRequestError(`The server answered ${status} with an unexpected body`, {
    // The status alone says the session is gone, whoever wrote the body.
    code: status === 401 ? 'unauthorized' : 'invalid_response',
    status,
    requestId: response.headers.get('x-request-id') ?? undefined,
  });
}
