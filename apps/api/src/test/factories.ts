import type { Db, Transaction } from '../database/database.js';
import { type NewProbe, type Probe, probes } from '../database/schema.js';

// Small factories: valid rows with unique defaults, and overrides for what a test cares about.
// One function per table, named `create<Row>`. Add them as tables arrive.

let sequence = 0;
/** A number unique within the test file, for labels, names and prefixes. */
export const nextSequence = () => ++sequence;

export async function createProbe(db: Db | Transaction, overrides: Partial<NewProbe> = {}): Promise<Probe> {
  const [row] = await db
    .insert(probes)
    .values({ label: `Probe ${nextSequence()}`, ...overrides })
    .returning();
  if (!row) throw new Error('insert returned no row');
  return row;
}
