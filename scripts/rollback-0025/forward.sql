-- After the new API is live again, whichever rollback came before (docs/guides/release.md, Rollback). Puts back what
-- `api.sql` and `back.sql` kept, except where someone changed the row since; gives the API tokens made meanwhile their
-- workspace, as migration 0062 did; and makes every device download the workspace again. An invitation link that `api.sql`
-- revoked stays revoked. Safe to run again.
begin;

do $$
declare
  kept text;
  item record;
begin
  if to_regclass('kept_0025.workspace_member') is not null then
    -- One row at a time: what a row hung on may be gone by now (the trash emptied), and then that row is left out.
    foreach kept in array array[
      'activity_event', 'activity_event_ref', 'notification', 'notification_preference', 'group_collapse'
    ] loop
      for item in execute format('select ctid as at from kept_0025.%I', kept) loop
        begin
          execute format('insert into %I select * from kept_0025.%I where ctid = $1 on conflict do nothing', kept, kept)
            using item.at;
        exception when foreign_key_violation then
          null;
        end;
      end loop;
    end loop;
    update issue i set status = k.status, status_id = k.status_id, snoozed_until = k.snoozed_until
      from kept_0025.issue k
      where k.id = i.id and i.status = case k.status when 'triage' then 'backlog' else 'canceled' end;
    -- Not to someone removed and invited again meanwhile: that invitation gave them the role they have now.
    update workspace_member m set role = k.role from kept_0025.workspace_member k
      where k.id = m.id and m.role = 'member' and m.updated_at = k.updated_at
        and m.removed_at is not distinct from k.removed_at;
    update team t set cycle_length_weeks = k.cycle_length_weeks from kept_0025.team k
      where k.id = t.id and t.cycle_length_weeks = 4;
  end if;

  if to_regclass('kept_0025.rollback') is not null then
    update api_token t set revoked_at = null from kept_0025.api_token k
      where k.id = t.id and t.revoked_at = k.revoked_at;
    -- A guest's invitation comes back, unless the address got a newer one since (of several kept ones, the newest). A link
    -- stays revoked: whom it is no longer for may have changed, and a new one is made in a moment.
    update invitation i set revoked_at = null from kept_0025.invitation k
      where k.id = i.id and i.revoked_at = k.revoked_at and i.kind = 'email' and not exists (
        select 1 from invitation o
        where o.id <> i.id and o.kind = 'email' and o.workspace_id = i.workspace_id and o.email = i.email
          and o.team_id is not distinct from i.team_id and o.project_id is not distinct from i.project_id
          and o.created_at > i.created_at
      );
    insert into reaction select k.* from kept_0025.reaction k
      where exists (select 1 from issue i where i.id = k.issue_id)
        and (k.comment_id is null or exists (select 1 from comment c where c.id = k.comment_id))
      on conflict do nothing;
    -- Only into the milestone's own project: the previous API may have moved the issue.
    update issue i set milestone_id = k.milestone_id from kept_0025.issue_milestone k, milestone s
      where k.id = i.id and s.id = k.milestone_id and s.project_id = i.project_id and i.milestone_id is null;
    -- Only the tokens made since the rollback: an older one that names no workspace reaches none, and stays so.
    update api_token t set workspace_id = (
      select m.workspace_id from workspace_member m
      where m.user_id = t.user_id and m.removed_at is null order by m.created_at, m.id limit 1
    ) from kept_0025.rollback r where t.workspace_id is null and t.created_at >= r.started_at;
  end if;

  drop schema if exists kept_0025 cascade;
end $$;

update workspace_counter set last_seq = last_seq + 1, expired_seq = last_seq + 1;
commit;
