-- Before the previous `api` takes over, whether `web` goes back too or not, and once more after the new one has stopped
-- (docs/guides/release.md, Rollback). The previous API does not read some newer columns, and can't delete or move a row
-- that a newer table hangs on. This puts aside what that concerns, in the schema `kept_0025`, and makes every device
-- download the workspace again. `forward.sql` brings it back. Safe to run again.
begin;

do $$ begin
  if exists (select 1 from workspace_member where role = 'guest' and removed_at is null) then
    raise exception 'There are guests, a role the previous API does not know. Do not roll api back.';
  end if;
end $$;

create schema if not exists kept_0025;
create table if not exists kept_0025.rollback (started_at timestamptz not null);
create table if not exists kept_0025.api_token (id uuid primary key, revoked_at timestamptz not null);
create table if not exists kept_0025.invitation (id uuid primary key, revoked_at timestamptz not null);
create table if not exists kept_0025.reaction (like reaction including indexes);
create table if not exists kept_0025.issue_milestone (id uuid primary key, milestone_id uuid not null);
insert into kept_0025.rollback select now() where not exists (select 1 from kept_0025.rollback);

-- The previous API does not read a token's workspace: the tokens of people who are in another one are revoked.
with revoked as (
  update api_token t set revoked_at = now()
  where t.revoked_at is null and exists (
    select 1 from workspace_member m
    where m.user_id = t.user_id and m.removed_at is null and m.workspace_id is distinct from t.workspace_id
  )
  returning t.id, t.revoked_at
)
insert into kept_0025.api_token select id, revoked_at from revoked
  on conflict (id) do update set revoked_at = excluded.revoked_at;

-- The previous API reads neither an invitation's role nor whom a link is no longer for.
with revoked as (
  update invitation set revoked_at = now()
  where accepted_at is null and revoked_at is null and (role = 'guest' or cardinality(excluded_user_ids) > 0)
  returning id, revoked_at
)
insert into kept_0025.invitation select id, revoked_at from revoked
  on conflict (id) do update set revoked_at = excluded.revoked_at;

-- A comment with a reaction could not be deleted, nor an issue with a milestone moved to another project.
insert into kept_0025.reaction select * from reaction on conflict do nothing;
delete from reaction;
insert into kept_0025.issue_milestone select id, milestone_id from issue where milestone_id is not null
  on conflict (id) do update set milestone_id = excluded.milestone_id;
update issue set milestone_id = null where milestone_id is not null;

update workspace_counter set last_seq = last_seq + 1, expired_seq = last_seq + 1;
commit;
