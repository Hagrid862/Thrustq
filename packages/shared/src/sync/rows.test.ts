import { describe, expect, it } from 'vitest';
import { syncRowSchemas } from './rows.js';

/**
 * The columns each entity had in production before migration 0026. The web app reaches an API of that age while a
 * release deploys, and after the API alone is rolled back.
 */
const RELEASED: Record<string, string> = {
  workspace: 'id name slug created_at updated_at',
  user: 'id email name',
  workspace_member: 'id workspace_id user_id role removed_at created_at updated_at',
  label: 'id workspace_id name color created_at updated_at',
  team: 'id workspace_id name default_project_id cycles_enabled cycle_length_weeks cycle_start_weekday cycle_settings_by created_at updated_at',
  team_member: 'id team_id user_id created_at',
  cycle: 'id workspace_id team_id number name starts_on ends_on created_at',
  project: 'id workspace_id team_id name prefix access archived_at created_at updated_at',
  project_member: 'id project_id user_id created_at',
  issue:
    'id project_id number title description description_version status priority assignee_id creator_id parent_id due_date cycle_id created_at updated_at',
  issue_alias: 'id issue_id project_id number created_at',
  issue_label: 'id issue_id label_id created_at',
  issue_relation: 'id workspace_id issue_id related_issue_id type created_by created_at',
  comment: 'id issue_id author_id body edited_at created_at',
  activity_event: 'id issue_id actor_id kind data comment_id created_at',
  activity_event_ref: 'id activity_event_id side project_id number',
  assignment_marker: 'id issue_id user_id assigned_at assignment_seen_at',
  saved_view: 'id user_id workspace_id name scope project_id team_id filters layout created_at updated_at',
  notification: 'id workspace_id user_id issue_id type actor_id comment_id data read_at created_at',
  issue_subscription: 'id user_id issue_id subscribed created_at',
  notification_preference: 'id workspace_id user_id type in_app email',
  group_collapse: 'id workspace_id user_id status collapsed',
};

describe('rows from the API of the release before', () => {
  // One missing column fails the whole pull, so a new one of an entity that is already out needs a default.
  it.each(Object.entries(RELEASED))('%s has no newer column that must be there', (entity, columns) => {
    const shape: Record<string, { safeParse(value: unknown): { success: boolean } }> =
      syncRowSchemas[entity as keyof typeof syncRowSchemas].shape;
    const required = Object.keys(shape).filter((column) => !shape[column]?.safeParse(undefined).success);
    expect(required.filter((column) => !columns.split(' ').includes(column))).toEqual([]);
  });
});
