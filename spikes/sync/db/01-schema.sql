create database ps_storage;

create table team_member (id text primary key, team_id text not null, user_id text not null);
create table project (id text primary key, team_id text not null, visibility text not null);
create table project_member (id text primary key, project_id text not null, user_id text not null);
create table issue (id text primary key, project_id text not null, title text not null, status text not null);
create table activity (id text primary key, issue_id text not null, project_id text not null, actor_id text not null, kind text not null, detail text);
-- The other project of a move is kept apart, so each viewer can get it or not.
create table activity_ref (id text primary key, project_id text not null, other_project_id text not null);

create table change (seq bigint primary key, entity text not null, entity_id text not null, project_id text not null);
create table counter (id int primary key, seq bigint not null);
insert into counter values (1, 0);
create table applied_mutation (client_id text, mutation_id text, result text not null, primary key (client_id, mutation_id));

-- The one visibility rule of the backend.
create view visible_project as
  select p.id as project_id, tm.user_id
  from project p join team_member tm on tm.team_id = p.team_id
  where p.visibility = 'public'
     or exists (select 1 from project_member pm where pm.project_id = p.id and pm.user_id = tm.user_id);

create publication powersync for table team_member, project, project_member, issue, activity, activity_ref;
