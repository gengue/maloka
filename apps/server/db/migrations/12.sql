-- Computers where someone signed in to the app. Each has its own pass for the models, which ends with its session.
create table computers (
  id bigint generated always as identity primary key,
  session_hash bytea not null unique references sessions on delete cascade,
  name text not null,
  pass_hash bytea not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
