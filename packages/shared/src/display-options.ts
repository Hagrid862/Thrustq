// How a list or a board shows its issues (#694): grouping, ordering, which properties a row and a card show, completed
// issues, empty groups and hidden board columns. A saved view stores one (`saved_view.display`); the other lists keep
// theirs in the browser. Pure data, so the web app, the API and (later) the native apps read one definition.
import { z } from 'zod';
import { uniqueList } from './sync/types.js';

/** The `version` of the stored shape. A shape an older client can't read gets a new number. */
export const DISPLAY_OPTIONS_VERSION = 1;

/** What the groups of a list and the columns of a board are. `none` is one flat list; a board then shows statuses. */
export const DISPLAY_GROUPINGS = [
  'status',
  'assignee',
  'priority',
  'project',
  'label',
  'cycle',
  'estimate',
  'none',
] as const;
export type DisplayGrouping = (typeof DISPLAY_GROUPINGS)[number];

/** What orders the issues inside a group. */
export const DISPLAY_ORDERINGS = ['priority', 'created', 'updated', 'due_date', 'sla', 'title', 'estimate'] as const;
export type DisplayOrdering = (typeof DISPLAY_ORDERINGS)[number];

/** What a row or a card can show besides the title, in the order the display menu lists them. */
export const DISPLAY_PROPERTIES = [
  'priority',
  'id',
  'status',
  'assignee',
  'labels',
  'project',
  'cycle',
  'due_date',
  'estimate',
  'sub_issues',
  'comments',
  'created',
  'updated',
] as const;
export type DisplayProperty = (typeof DISPLAY_PROPERTIES)[number];

/** How many board columns can be hidden at once. */
export const HIDDEN_COLUMNS_MAX = 100;

/**
 * A board column or a list group: the grouping and the value, `status:done`, `assignee:<user id>`, `cycle:none`. The
 * grouping is part of the key, so a column hidden while grouped one way stays out of the way of the others.
 */
export const displayColumnKeySchema = z
  .string()
  .regex(/^(status|assignee|priority|project|label|cycle|estimate):[0-9a-z_-]{1,64}$/);

export const displayOptionsSchema = z.strictObject({
  version: z.literal(DISPLAY_OPTIONS_VERSION),
  group_by: z.enum(DISPLAY_GROUPINGS),
  order_by: z.enum(DISPLAY_ORDERINGS),
  /**
   * `false` is each ordering's own direction: most urgent, newest created, newest updated, earliest due date, nearest SLA
   * deadline (issues without one stay last), A to Z and largest estimate (none stays last). `true` turns it around.
   */
  reverse: z.boolean(),
  /** Whether Done and Canceled issues show. */
  show_completed: z.boolean(),
  /** Whether groups with no issue show. `null` leaves it to the grouping: status shows them, the others don't. */
  show_empty_groups: z.boolean().nullable(),
  /** Properties switched on or off by hand. One that isn't here follows the page's default. */
  properties: z.partialRecord(z.enum(DISPLAY_PROPERTIES), z.boolean()),
  /** Board columns the person hid. */
  hidden_columns: uniqueList(displayColumnKeySchema, HIDDEN_COLUMNS_MAX),
});

export type DisplayOptions = z.infer<typeof displayOptionsSchema>;

/** What a page shows before anything is chosen: groups by status, by priority then newest, everything in. */
export const DEFAULT_DISPLAY_OPTIONS: DisplayOptions = Object.freeze({
  version: DISPLAY_OPTIONS_VERSION,
  group_by: 'status',
  order_by: 'priority',
  reverse: false,
  show_completed: true,
  show_empty_groups: null,
  properties: Object.freeze({}),
  hidden_columns: Object.freeze([]) as unknown as string[],
});

/** The same options in canonical order, so equal ones compare equal as text. */
export function normalizeDisplayOptions(options: DisplayOptions): DisplayOptions {
  const properties: DisplayOptions['properties'] = {};
  for (const property of DISPLAY_PROPERTIES) {
    const chosen = options.properties[property];
    if (chosen !== undefined) properties[property] = chosen;
  }
  return {
    version: DISPLAY_OPTIONS_VERSION,
    group_by: options.group_by,
    order_by: options.order_by,
    reverse: options.reverse,
    show_completed: options.show_completed,
    show_empty_groups: options.show_empty_groups,
    properties,
    hidden_columns: [...new Set(options.hidden_columns)].sort(),
  };
}

/** A stable text for some options. `null`, as a saved view without any stores it, is the default. */
export function displayOptionsKey(options: DisplayOptions | null): string {
  return JSON.stringify(normalizeDisplayOptions(options ?? DEFAULT_DISPLAY_OPTIONS));
}

export function sameDisplayOptions(a: DisplayOptions | null, b: DisplayOptions | null): boolean {
  return displayOptionsKey(a) === displayOptionsKey(b);
}
