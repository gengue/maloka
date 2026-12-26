-- An app that an assistant published: a page with a program of its own behind it. Each version is one archive in share_files.
alter table shares drop constraint shares_kind_check;
alter table shares add constraint shares_kind_check check (kind in ('file', 'chat', 'page', 'app'));

create table programs (
  -- Also decides its network address, so the lowest free one is taken.
  id bigint primary key,
  share_id text not null unique references shares on delete cascade,
  -- The app.json of the version in use: how it starts and what it asks for.
  manifest jsonb not null default '{}',
  -- What its owner allowed, in the same form. It has only what is in both.
  allowed jsonb not null default '{}',
  "off" boolean not null default false,
  -- Why it is not working, if it is not.
  note text not null default ''
);

-- Which app a model call was for. It counts for the app's owner like any other.
alter table usage add program_id bigint references programs on delete set null;
create index on usage (program_id, at) where program_id is not null;
