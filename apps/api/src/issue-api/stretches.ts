/**
 * The first `take` rows of an order that is read as consecutive stretches of it, one statement each, until there are
 * enough. The page after a cursor is read this way (#608). Postgres estimates a row comparison from its first column
 * alone, so among many equal keys it expects almost nothing after the cursor, picks a plan for that and reads all of
 * it. A stretch names the columns it fixes, which the planner has statistics for.
 */
export async function firstRows<Stretch, Row>(
  stretches: readonly Stretch[],
  take: number,
  read: (stretch: Stretch, take: number) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (const stretch of stretches) {
    if (rows.length === take) break;
    rows.push(...(await read(stretch, take - rows.length)));
  }
  return rows;
}
