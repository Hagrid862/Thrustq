import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Every table of the API. drizzle-kit reads this file to generate migrations (see drizzle.config.ts).
// Columns are camelCase here and snake_case in the database (`casing: 'snake_case'`).

/**
 * A placeholder that proves the chain: schema, generated migration, `migrate`, test harness.
 * Nothing reads it. The first schema issue (#62) drops it in the same migration that adds the real tables.
 */
export const probes = pgTable('probes', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  label: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export type Probe = typeof probes.$inferSelect;
export type NewProbe = typeof probes.$inferInsert;
