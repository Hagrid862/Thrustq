// Own protocol, client side. In memory here; the product needs IndexedDB on top.
import { randomUUID } from 'node:crypto';
import type { Client, Snapshot } from '../client.ts';
import type { Mutation } from '../backend.ts';

type Issue = { id: string; project_id: string; title: string; status: string };
type Activity = { id: string; project_id: string; other_project_id: string | null };

export function ownClient(userId: string, base: string): Client {
  const clientId = randomUUID();
  let cursor = 0;
  let projects: string[] = [];
  let queue: Mutation[] = [];
  let lastSent: Mutation[] = [];
  let online = true;
  const issues = new Map<string, Issue>();
  const activity = new Map<string, Activity>();

  const request = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(base + path, { ...init, headers: { 'x-user': userId } });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  };
  const push = (mutations: Mutation[]) => request('/push', { method: 'POST', body: JSON.stringify({ clientId, mutations }) });

  async function sync() {
    if (!online) return;
    if (queue.length) {
      await push(queue);
      lastSent = queue;
      queue = []; // applied or rejected, either way it leaves the queue
    }
    const r = await request(`/pull?cursor=${cursor}&held=${projects.join(',')}`);
    for (const id of r.deleted.issues) issues.delete(id);
    for (const id of r.deleted.activity) activity.delete(id);
    for (const row of r.issues) issues.set(row.id, row);
    for (const row of r.activity) activity.set(row.id, row);
    // Purge: rows of lost projects, and references to them in rows we keep.
    for (const [id, row] of issues) if (r.purge.includes(row.project_id)) issues.delete(id);
    for (const [id, row] of activity) {
      if (r.purge.includes(row.project_id)) activity.delete(id);
      else if (r.purge.includes(row.other_project_id)) row.other_project_id = null;
    }
    projects = r.projects;
    cursor = r.cursor;
  }

  return {
    sync,
    async setOnline(value) {
      online = value;
    },
    async setStatus(issueId, status) {
      queue.push({ id: randomUUID(), name: 'issue.set_status', args: { issueId, status } });
    },
    async resend() {
      await push(lastSent);
    },
    async snapshot(): Promise<Snapshot> {
      // What the screen shows: server rows with pending mutations on top.
      const view = new Map([...issues].map(([id, row]) => [id, { ...row }]));
      for (const m of queue) if (m.name === 'issue.set_status') view.get(m.args.issueId) && (view.get(m.args.issueId)!.status = m.args.status);
      return {
        issues: Object.fromEntries([...view].map(([id, row]) => [id, row.status])),
        everything: JSON.stringify([projects, [...view.values()], [...activity.values()], queue]),
        pending: queue.length,
      };
    },
    async close() {},
  };
}
