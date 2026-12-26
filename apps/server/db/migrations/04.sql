-- A team space is an account that nobody signs in to: it has its own environment, spending, skills and integrations.
-- Its members use it together.
alter table users add space boolean not null default false;

create table space_members (
  space_id bigint not null references users on delete cascade,
  user_id bigint not null references users on delete cascade,
  -- viewer: reads. editor: also works in it. owner: also decides who is in it.
  role text not null check (role in ('viewer', 'editor', 'owner')),
  primary key (space_id, user_id)
);

-- What administrators set in the app: suggested prompts, announcement, models.
create table settings (
  key text primary key,
  value jsonb not null
);

-- What the reviewer asks to change.
alter table catalog_revisions add note text not null default '';

-- A copy of a file or a chat behind a link, as it was when it was shared.
create table shares (
  id text primary key,
  account_id bigint not null references users on delete cascade,
  author_id bigint not null references users on delete cascade,
  kind text not null check (kind in ('file', 'chat')),
  -- The file's path or the chat's id: sharing it again keeps the link.
  source text not null,
  title text not null,
  content bytea not null,
  access text not null check (access in ('people', 'company', 'anyone')),
  people text[] not null default '{}',
  updated_at timestamptz not null default now(),
  unique (account_id, kind, source)
);
