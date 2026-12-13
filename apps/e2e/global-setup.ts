import { startStack } from './support/stack';

export default async function globalSetup() {
  if (process.env.E2E_STACK === 'external') return;
  await startStack();
}
