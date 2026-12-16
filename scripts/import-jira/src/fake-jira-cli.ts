import { FAKE_JIRA_EMAIL, FAKE_JIRA_TOKEN, startFakeJira } from './fake-jira.ts';

// Starts the fake Jira server on this machine and keeps it running: `pnpm --filter @thrustq/import-jira fake-jira`
// (or `node scripts/import-jira/src/fake-jira-cli.ts [port]`). It prints the three values the importer needs.

const port = process.argv[2] === undefined ? 4411 : Number(process.argv[2]);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('The port must be a number from 0 to 65535');
const fake = await startFakeJira({ port });
console.log(`Fake Jira serving the recorded fixtures at ${fake.url}`);
console.log(`  export JIRA_URL=${fake.url}`);
console.log(`  export JIRA_EMAIL=${FAKE_JIRA_EMAIL}`);
console.log(`  export JIRA_API_TOKEN=${FAKE_JIRA_TOKEN}`);
console.log('Stop it with Ctrl+C.');
