-- What assistants learned that others need too: for a team, or for the whole company. What is about one person stays in their own folder.
create table notes (
  id bigint generated always as identity primary key,
  -- Null: for the whole company.
  group_id bigint references groups on delete cascade,
  text text not null,
  -- The text as numbers that stand for its meaning. Null until the model provider gives them: then only its words find it.
  meaning bytea,
  author_id bigint not null references users,
  created_at timestamptz not null default now(),
  -- When it was deleted, or gave way to another note. It can come back for 30 days.
  ended_at timestamptz,
  replaced_by bigint references notes on delete set null
);
create index on notes (group_id) where ended_at is null;
create index on notes (replaced_by);
create index on notes (author_id, created_at);
