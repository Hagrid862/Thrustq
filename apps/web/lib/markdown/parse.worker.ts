// First: the parser's modules use it as they load.
import './worker-document';
import { parseMarkdown } from './parse';
import type { WorkerReply } from './trees';

// The parser of long texts, off the page's thread (`trees.ts`): one text at a time, so the page can time it and end
// the worker when a text takes too long.

const send = (reply: WorkerReply) => self.postMessage(reply);

self.onmessage = (event: MessageEvent<string>) => {
  try {
    send({ tree: parseMarkdown(event.data) });
  } catch {
    send({ tree: null });
  }
};

// The page can't see what a worker loads, so the worker says: the shell worker keeps these files for offline.
send({
  ready: true,
  files: [self.location.href, ...performance.getEntriesByType('resource').map((entry) => entry.name)],
});
