-- Other systems that every agent of the company can use, over MCP. Their keys never reach an environment.
create table connectors (
  id bigint generated always as identity primary key,
  group_id bigint references groups on delete cascade,
  slug text not null unique,
  title text not null,
  url text not null,
  -- open: no key. company: one key for all. key: each person's own key. account: each person signs in.
  access text not null check (access in ('open', 'company', 'key', 'account')),
  -- The header that carries the key. For "Authorization" the key goes after "Bearer".
  header text not null default 'Authorization',
  -- Encrypted: the company's key, or how to ask that system for people's sign-in.
  secret bytea
);

create table connections (
  connector_id bigint not null references connectors on delete cascade,
  user_id bigint not null references users on delete cascade,
  secret bytea not null,
  primary key (connector_id, user_id)
);
