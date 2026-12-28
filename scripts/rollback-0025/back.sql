-- Before `web` AND `api` both go back to the release of migration 0025 (docs/guides/release.md, Rollback), after
-- `api.sql`. That web app fails its whole pull on a value it doesn't know, and that API sends such values as they are.
-- This puts the rows that hold one aside, in the schema `kept_0025`, and makes every device download the workspace
-- again. `forward.sql` puts them back. Run it after the new API has stopped, or it writes more of them.
begin;

do $$ begin
  if to_regclass('kept_0025.rollback') is null then
    raise exception 'Run api.sql first.';
  end if;
end $$;

create table kept_0025.activity_event as select * from activity_event where kind in
  ('comment_resolved', 'comment_unresolved', 'milestone_changed', 'estimate_changed', 'archived', 'unarchived', 'deleted', 'restored');
create table kept_0025.activity_event_ref as
  select r.* from activity_event_ref r join kept_0025.activity_event e on e.id = r.activity_event_id;
create table kept_0025.notification as select * from notification where type in ('reacted', 'reminder', 'due_soon', 'initiative_updated');
create table kept_0025.notification_preference as
  select * from notification_preference where type in ('reacted', 'reminder', 'due_soon', 'initiative_updated');
create table kept_0025.group_collapse as select * from group_collapse where status in ('triage', 'duplicate');
-- Leaving Triage ends a snooze (the trigger of 0057), so its time is kept too.
create table kept_0025.issue as
  select id, status, status_id, snoozed_until from issue where status in ('triage', 'duplicate');
-- `removed_at` and `updated_at` tell `forward.sql` whether the previous API wrote the row meanwhile.
create table kept_0025.workspace_member as
  select id, role, removed_at, updated_at from workspace_member where role in ('admin', 'guest');
create table kept_0025.team as select id, cycle_length_weeks from team where cycle_length_weeks > 4;

delete from activity_event_ref where id in (select id from kept_0025.activity_event_ref);
delete from activity_event where id in (select id from kept_0025.activity_event);
delete from notification where id in (select id from kept_0025.notification);
delete from notification_preference where id in (select id from kept_0025.notification_preference);
delete from group_collapse where id in (select id from kept_0025.group_collapse);
update issue set status = case status when 'triage' then 'backlog' else 'canceled' end where status in ('triage', 'duplicate');
update workspace_member set role = 'member' where role in ('admin', 'guest');
update team set cycle_length_weeks = 4 where cycle_length_weeks > 4;

update workspace_counter set last_seq = last_seq + 1, expired_seq = last_seq + 1;
commit;
