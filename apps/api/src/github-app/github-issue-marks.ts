import { and, eq, sql } from 'drizzle-orm';
import type { Client } from '../database/database.js';
import { githubSyncedIssue } from '../database/schema.js';

/**
 * Notes that a GitHub issue of a sync may have changed, for the job to look at. An issue made before the sync is left
 * alone for good: only new ones are synced.
 */
export async function markGithubIssue(
  db: Client,
  sync: { readonly id: string; readonly createdAt: Date },
  issue: { readonly number: number; readonly createdAt: string },
): Promise<void> {
  const marked = await db
    .update(githubSyncedIssue)
    .set({ dirtyAt: sql`now()`, attempts: 0 })
    .where(and(eq(githubSyncedIssue.syncId, sync.id), eq(githubSyncedIssue.number, issue.number)))
    .returning({ id: githubSyncedIssue.id });
  // GitHub's time is to the second.
  if (marked.length > 0 || Date.parse(issue.createdAt) < Math.floor(sync.createdAt.getTime() / 1000) * 1000) return;
  await db
    .insert(githubSyncedIssue)
    .values({ syncId: sync.id, number: issue.number, dirtyAt: sql`now()` })
    .onConflictDoNothing();
}
