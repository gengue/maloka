-- Files of a team, for its members and their assistants. Each version is a row: the one in use has no end. Of a file that was
-- changed the version before stays, and one that was deleted can come back for 30 days.
create table team_files (
  id bigint generated always as identity primary key,
  group_id bigint not null references groups on delete cascade,
  path text not null,
  content bytea not null,
  size bigint not null,
  author_id bigint not null references users,
  by_assistant boolean not null default false,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  replaced_by bigint references team_files on delete set null
);
create unique index on team_files (group_id, path) where ended_at is null;
create index on team_files (replaced_by);

-- Repositories that a team works with. Each member's environment has a copy of them, with the member's own sign-in.
create table team_repos (
  id bigint generated always as identity primary key,
  group_id bigint not null references groups on delete cascade,
  url text not null,
  -- What the team decides is written here, and not in its notes.
  decisions boolean not null default false,
  unique (group_id, url)
);
create unique index on team_repos (group_id) where decisions;
