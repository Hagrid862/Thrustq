-- After the new API is live again, whichever rollback came before (docs/guides/release.md, Rollback). Puts back what
-- `back.sql` kept, except where someone changed the row since; gives the API tokens made meanwhile their workspace, as
-- migration 0062 did; and makes every device download the workspace again, with what the previous API left out.
begin;

do $$ begin
  if to_regnamespace('kept_0025') is not null then
    insert into activity_event select * from kept_0025.activity_event on conflict do nothing;
    insert into activity_event_ref select * from kept_0025.activity_event_ref on conflict do nothing;
    insert into notification select * from kept_0025.notification on conflict do nothing;
    insert into notification_preference select * from kept_0025.notification_preference on conflict do nothing;
    insert into group_collapse select * from kept_0025.group_collapse on conflict do nothing;
    update issue i set status = k.status, status_id = k.status_id from kept_0025.issue k
      where k.id = i.id and i.status = case k.status when 'triage' then 'backlog' else 'canceled' end;
    update workspace_member m set role = k.role from kept_0025.workspace_member k where k.id = m.id and m.role = 'member';
    update team t set cycle_length_weeks = k.cycle_length_weeks from kept_0025.team k
      where k.id = t.id and t.cycle_length_weeks = 4;
    drop schema kept_0025 cascade;
  end if;
end $$;

update api_token t set workspace_id = (
  select m.workspace_id from workspace_member m
  where m.user_id = t.user_id and m.removed_at is null order by m.created_at, m.id limit 1
) where t.workspace_id is null;

update workspace_counter set expired_seq = last_seq;
commit;
