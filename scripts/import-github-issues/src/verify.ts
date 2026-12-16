import {
  type Context,
  runVerify as coreVerify,
  type Mismatch,
  type VerifyResult,
} from '../../import-core/src/index.ts';

// `--verify` is the core's (`scripts/import-core/src/verify.ts`); a mismatch also says which GitHub number it is.

export interface GithubMismatch extends Mismatch {
  readonly number: number;
}

export interface GithubVerifyResult extends VerifyResult {
  readonly mismatches: readonly GithubMismatch[];
}

export async function runVerify(context: Context, sampleSize: number): Promise<GithubVerifyResult> {
  const result = await coreVerify(context, sampleSize);
  return {
    ...result,
    mismatches: result.mismatches.map((mismatch) => ({ ...mismatch, number: Number(mismatch.ref) })),
  };
}
