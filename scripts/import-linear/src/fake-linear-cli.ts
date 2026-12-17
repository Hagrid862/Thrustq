import { FAKE_LINEAR_KEY, startFakeLinear } from './fake-linear.ts';

// Starts the fake Linear server on this machine and keeps it running: `pnpm --filter @thrustq/import-linear fake-linear`
// (or `node scripts/import-linear/src/fake-linear-cli.ts [port]`). It prints the two values the importer needs.

const port = process.argv[2] === undefined ? 4410 : Number(process.argv[2]);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('The port must be a number from 0 to 65535');
const fake = await startFakeLinear({ port });
console.log(`Fake Linear serving the recorded fixtures at ${fake.url}`);
console.log(`  export LINEAR_API_URL=${fake.url}`);
console.log(`  export LINEAR_API_KEY=${FAKE_LINEAR_KEY}`);
console.log('Stop it with Ctrl+C.');
