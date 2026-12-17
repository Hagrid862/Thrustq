import {
  type Context,
  type Deps as CoreDeps,
  type ImportOptions as CoreOptions,
  type Report as CoreReport,
  prepare as corePrepare,
  runImport as coreRun,
  existingQuery,
} from '../../import-core/src/index.ts';
import type { GhData } from './github.ts';
import type { Mapping } from './plan.ts';
import { countGithub, type GithubCounts, githubSource } from './source.ts';

// The run of the GitHub importer is the core's (`scripts/import-core/src/run.ts`). This file hands it the GitHub source.

export {
  type Failure,
  FatalError,
  PreflightError,
  resolveTargets,
} from '../../import-core/src/index.ts';
export { repoUrlOf } from './source.ts';

export interface ImportOptions extends CoreOptions {
  /** `owner/name`. */
  readonly repo: string;
}

export interface Deps extends CoreDeps {
  readonly data: GhData;
  readonly mapping: Mapping;
}

export interface Report extends CoreReport {
  readonly github: GithubCounts;
}

export const EXISTING_QUERY = existingQuery('GitHub');

/** Resolves the workspace and builds the plan. Only reads. */
export function prepare(options: ImportOptions, deps: Deps): Promise<Context> {
  return corePrepare(githubSource(options.repo, deps.data, deps.mapping), options, deps);
}

/** The import itself, or with `dryRun` what it would do. It writes only through the API and never reads GitHub. */
export async function runImport(options: ImportOptions, deps: Deps): Promise<Report> {
  const report = await coreRun(githubSource(options.repo, deps.data, deps.mapping), options, deps);
  return { ...report, github: countGithub(deps.data) };
}
