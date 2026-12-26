create table users (
  id bigint generated always as identity primary key,
  email text not null unique,
  name text not null default '',
  role text not null default 'member' check (role in ('member', 'admin')),
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash bytea primary key,
  user_id bigint not null references users on delete cascade,
  expires_at timestamptz not null
);

create table groups (
  id bigint generated always as identity primary key,
  name text not null unique,
  -- Models this group may use. Empty: every model the company allows.
  models text[] not null default '{}'
);

create table group_members (
  group_id bigint not null references groups on delete cascade,
  user_id bigint not null references users on delete cascade,
  editor boolean not null default false,
  primary key (group_id, user_id)
);

create table environments (
  user_id bigint primary key references users on delete cascade,
  -- Raising it makes every pass handed out before useless.
  generation int not null default 1,
  -- Set while the person has routines, which only run if the environment is on.
  keep_on boolean not null default false,
  -- Null: the default version.
  image text
);

create table catalog_items (
  id bigint generated always as identity primary key,
  -- Null: for the whole company.
  group_id bigint references groups on delete cascade,
  kind text not null check (kind in ('context', 'skill')),
  slug text not null,
  current_revision bigint
);
create unique index on catalog_items (slug) where kind = 'skill';
create unique index on catalog_items (coalesce(group_id, 0)) where kind = 'context';

create table catalog_revisions (
  id bigint generated always as identity primary key,
  item_id bigint not null references catalog_items on delete cascade,
  description text not null,
  body text not null,
  author_id bigint not null references users,
  state text not null default 'proposed' check (state in ('proposed', 'published', 'rejected')),
  created_at timestamptz not null default now()
);
alter table catalog_items add foreign key (current_revision) references catalog_revisions;

create table usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id bigint not null references users,
  model text not null,
  input_tokens bigint not null,
  output_tokens bigint not null,
  usd numeric(14, 8) not null
);
create index on usage (user_id, at);
create index on usage (at);

create table spend_limits (
  -- company: everyone together. group: its members together. person: each person. user: one person, instead of "person".
  kind text not null check (kind in ('company', 'group', 'person', 'user')),
  ref_id bigint not null default 0,
  period text not null check (period in ('day', 'week', 'month')),
  usd numeric(12, 2) not null check (usd >= 0),
  primary key (kind, ref_id, period)
);

create table audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id bigint references users,
  action text not null,
  target text not null default ''
);
