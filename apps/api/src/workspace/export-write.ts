import type { Writable } from 'node:stream';

/** How long a download may make the export wait for the client to take the data already sent. */
export const EXPORT_DRAIN_TIMEOUT_MS = 30_000;

/**
 * A `write` for the export's sink on a response (or any writable): resolves when the chunk is accepted, waiting for
 * `drain` when the buffer is full (backpressure). Rejects when the connection closes meanwhile, and when no `drain`
 * comes within `timeoutMs`: the export holds a database connection and a transaction while it waits, so a client that
 * stops reading must not keep them (ending the export releases both).
 */
export function writeWithBackpressure(
  stream: Pick<Writable, 'write' | 'once' | 'off' | 'destroyed'>,
  timeoutMs = EXPORT_DRAIN_TIMEOUT_MS,
): (chunk: string) => Promise<void> {
  return (chunk) =>
    new Promise<void>((resolve, reject) => {
      if (stream.destroyed) return reject(new Error('The client closed the connection'));
      if (stream.write(chunk)) return resolve();
      const settle = (error?: Error) => {
        clearTimeout(timer);
        stream.off('drain', onDrain);
        stream.off('close', onClose);
        if (error) reject(error);
        else resolve();
      };
      const onDrain = () => settle();
      const onClose = () => settle(new Error('The client closed the connection'));
      const timer = setTimeout(() => settle(new Error('The client stopped reading the export')), timeoutMs);
      stream.once('drain', onDrain);
      stream.once('close', onClose);
    });
}
