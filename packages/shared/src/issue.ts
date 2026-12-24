import { z } from 'zod';

// Issue, label, comment and Activity values (docs/architecture/data-model.md).
// The database checks are written from these. Status and priority have their own files.

/** The longest issue title, in code points after trimming. A title has at least one. */
export const ISSUE_TITLE_MAX_LENGTH = 255;

/** The longest description or comment body, in code points. Markdown is stored as written, so nothing is trimmed away first. */
export const MARKDOWN_MAX_LENGTH = 100_000;

/** The five `label/*` design tokens (docs/design/tokens.md). */
export const labelColorSchema = z.enum(['red', 'blue', 'purple', 'orange', 'green']);

export type LabelColor = z.infer<typeof labelColorSchema>;

/** The longest label description, in code points after trimming. Empty is none. */
export const LABEL_DESCRIPTION_MAX_LENGTH = 255;

/** What an Activity entry records. The shape of its `data` follows from it (data model, `activity_event`). */
export const activityEventKindSchema = z.enum([
  'issue_created',
  'title_changed',
  'description_changed',
  'status_changed',
  'priority_changed',
  'assignee_changed',
  'label_added',
  'label_removed',
  'due_date_changed',
  'parent_changed',
  'cycle_changed',
  'cycle_rollover',
  'moved',
  'comment_created',
  'comment_edited',
  'comment_deleted',
  'comment_resolved',
  'comment_unresolved',
  'relation_added',
  'relation_removed',
  'milestone_changed',
  'estimate_changed',
  'archived',
  'unarchived',
  'deleted',
  'restored',
]);

export type ActivityEventKind = z.infer<typeof activityEventKindSchema>;

/**
 * Which end an `activity_event_ref` names: the two projects of a move, or, for a relation entry, the `other` issue of
 * the relation (its project and number).
 */
export const activityEventRefSideSchema = z.enum(['from', 'to', 'other']);

export type ActivityEventRefSide = z.infer<typeof activityEventRefSideSchema>;
