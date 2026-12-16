import { idempotencyKey as coreKey } from '../../import-core/src/index.ts';
import { KEY_PREFIX } from './source.ts';

// The client of the issue API is the core's (`scripts/import-core/src/client.ts`): pacing, retries, token scrubbing.
export {
  ApiError,
  type ClientOptions,
  type CommentItem,
  checkToken,
  type IssueDetail,
  type IssueSummary,
  type LabelRef,
  type Me,
  type Page,
  type Project,
  parseBaseUrl,
  type Team,
  ThrustqClient,
} from '../../import-core/src/index.ts';

/** A stable `Idempotency-Key` for something the import makes: the same repository and item always give the same key. */
export const idempotencyKey = (repo: string, item: string): string => coreKey(KEY_PREFIX, repo, item);
