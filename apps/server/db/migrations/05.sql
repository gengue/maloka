-- Chat apps of the company (Google Chat, ClickUp) where an assistant answers.
create table channels (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('google', 'clickup')),
  title text not null,
  -- The team space that answers. A direct message is answered by the person's own assistant instead.
  space_id bigint not null references users on delete cascade,
  -- Who it is, from the catalog. Null: the team space's plain assistant.
  item_id bigint references catalog_items on delete set null,
  -- Only people who can work in the team space may ask.
  members_only boolean not null,
  -- The secret end of the address that the service calls.
  address text not null unique,
  secret bytea not null,
  created_at timestamptz not null default now()
);

-- What came in, until it is answered. The text is removed then.
create table channel_messages (
  id bigint generated always as identity primary key,
  channel_id bigint not null references channels on delete cascade,
  -- The service's own number for it: the same message may be delivered twice.
  delivery text not null,
  conversation text not null,
  payload jsonb not null,
  state text not null default 'waiting' check (state in ('waiting', 'answered', 'failed', 'refused')),
  note text not null default '',
  at timestamptz not null default now(),
  unique (channel_id, delivery)
);
create index on channel_messages (channel_id, conversation) where state = 'waiting';

-- Which chat of T3 Code continues a conversation of theirs.
create table channel_chats (
  channel_id bigint not null references channels on delete cascade,
  conversation text not null,
  account_id bigint not null references users on delete cascade,
  thread_id text not null,
  at timestamptz not null default now(),
  primary key (channel_id, conversation)
);

-- Where to write to a person: their direct messages with the assistant.
create table channel_people (
  channel_id bigint not null references channels on delete cascade,
  user_id bigint not null references users on delete cascade,
  place text not null,
  primary key (channel_id, user_id)
);

-- Who wants a message when an automation of this account finishes, and since when.
create table notices (
  account_id bigint not null references users on delete cascade,
  user_id bigint not null references users on delete cascade,
  since timestamptz not null default now(),
  primary key (account_id, user_id)
);
-- The last run of each automation that was told.
alter table environments add told jsonb not null default '{}';

alter table connectors
  -- mcp: tools for the assistant. api: an address that skills and scripts call, with the key added on the way.
  add kind text not null default 'mcp' check (kind in ('mcp', 'api')),
  -- Someone's own. Only they see it, and it may only be on the internet.
  add owner_id bigint references users on delete cascade;

-- Keys for other programs to talk to an account's assistant.
create table api_keys (
  id bigint generated always as identity primary key,
  account_id bigint not null references users on delete cascade,
  author_id bigint not null references users on delete cascade,
  name text not null,
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create table feedback (
  id bigint generated always as identity primary key,
  user_id bigint not null references users on delete cascade,
  text text not null,
  at timestamptz not null default now(),
  done_at timestamptz
);
