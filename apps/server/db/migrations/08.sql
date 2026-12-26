-- Who may use, change or manage one item, person by person or group by group, on top of the place it belongs to.
-- private: only the people here see it. "own" also decides who is here.
alter table catalog_items add private boolean not null default false;
create table item_people (
  item_id bigint not null references catalog_items on delete cascade,
  user_id bigint references users on delete cascade,
  group_id bigint references groups on delete cascade,
  role text not null check (role in ('use', 'edit', 'own')),
  check (num_nonnulls(user_id, group_id) = 1),
  unique nulls not distinct (item_id, user_id, group_id)
);
-- What only a bot has: its icon and what one could ask it.
alter table catalog_revisions add settings jsonb not null default '{}';

-- The chat of an account that gives work to bots.
alter table environments add main text not null default '';
-- What it gave them. Written before the bot starts, so a restart neither loses it nor does it twice.
create table bot_jobs (
  id bigint generated always as identity primary key,
  account_id bigint not null references users on delete cascade,
  item_id bigint not null references catalog_items on delete cascade,
  revision bigint not null,
  -- The chat that asked, and the one where the bot works: the same for its next jobs.
  main text not null,
  chat text not null,
  -- Whether this job starts the bot's chat.
  first boolean not null,
  text text not null,
  -- working, then told: the main chat has the answer.
  state text not null default 'working' check (state in ('working', 'told')),
  at timestamptz not null default now()
);
create index on bot_jobs (account_id, at);
