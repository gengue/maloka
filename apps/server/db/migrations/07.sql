alter table connectors drop constraint connectors_access_check;
alter table connectors
  -- shared: an administrator signs in once, for everyone.
  add check (access in ('open', 'company', 'key', 'account', 'shared')),
  drop constraint connectors_kind_check;
alter table connectors
  -- cli: a program in the environment reads its key from a variable. It only holds a stand-in, changed on the way out.
  add check (kind in ('mcp', 'api', 'cli')),
  add env text not null default '',
  -- Where the API is described (OpenAPI), so agents can look for what they need.
  add spec text not null default '';

-- Null: the company's own sign-in, for "shared".
alter table connections drop constraint connections_pkey;
alter table connections alter user_id drop not null, add unique nulls not distinct (connector_id, user_id);

-- Addresses that other systems call to give an account's assistant something to do.
create table hooks (
  id bigint generated always as identity primary key,
  account_id bigint not null references users on delete cascade,
  author_id bigint not null references users on delete cascade,
  title text not null,
  -- What the assistant does with what arrives.
  text text not null,
  -- Hash of the secret end of the address.
  address bytea not null unique,
  -- Encrypted. What the other system signs with.
  secret bytea not null,
  created_at timestamptz not null default now()
);

create table hook_calls (
  hook_id bigint not null references hooks on delete cascade,
  delivery text not null,
  at timestamptz not null default now(),
  state text not null default 'working' check (state in ('working', 'done', 'failed')),
  thread_id text not null,
  primary key (hook_id, delivery)
);
create index on hook_calls (hook_id, at);
