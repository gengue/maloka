-- Programs that an administrator uploads for people's environments. Who has one, and how they sign in, is its connector.
-- hosts: addresses that get the key in the stand-in's place, each only from its path on.
alter table connectors add hosts text[] not null default '{}';

create table tools (
  connector_id bigint primary key references connectors on delete cascade,
  command text not null unique,
  -- Variables that it always runs with. None is a secret.
  settings jsonb not null default '{}',
  -- The skill that explains it.
  description text not null,
  body text not null,
  files jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table tool_builds (
  connector_id bigint not null references tools on delete cascade,
  -- The processor it is for, as Go calls it. Empty: a script, for any.
  arch text not null,
  hash text not null,
  content bytea not null,
  primary key (connector_id, arch)
);
