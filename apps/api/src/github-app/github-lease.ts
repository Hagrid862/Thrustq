import { type SQL, sql } from 'drizzle-orm';

// How the job takes a marked row. The mark is moved ahead, not cleared: a process that dies leaves the row marked, and
// it is picked up when the lease ends. A delivery that marks the row meanwhile moves the mark, so finishing keeps it.

/** The mark of a row being worked on. Longer than a run of the job may take. */
export const LEASE: SQL = sql`now() + interval '10 minutes'`;
