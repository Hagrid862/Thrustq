import { stopStack } from './support/stack';

export default async function globalTeardown() {
  // `E2E_KEEP_STACK=1` leaves the images running, so the next local run starts in seconds.
  if (process.env.E2E_STACK === 'external' || process.env.E2E_KEEP_STACK) return;
  await stopStack();
}
