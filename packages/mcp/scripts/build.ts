import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// `pnpm --filter @thrustq/mcp build` has to work on a fresh clone, where packages/shared is not built yet. When it is
// built (`pnpm build` at the root builds it first, because this package depends on it), it is left alone: building it
// again here would rewrite its files while another package is reading them.
const shared = new URL('../../shared/dist/index.js', import.meta.url);
if (!existsSync(shared)) {
  execFileSync('pnpm', ['--filter', '@thrustq/shared', 'build'], { stdio: 'inherit' });
}
execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
