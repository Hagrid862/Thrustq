// Seeds the database and serves /pull and /push, for trying the Swift clients by hand.
// Prints a PowerSync token for the user given as the first argument.
import { seed } from './backend.ts';
import { startServer } from './own/server.ts';
import { token } from './powersync/token.ts';

await seed();
await startServer(3999);
console.log(`PS_TOKEN=${token(process.argv[2] ?? 'ben')}`);
