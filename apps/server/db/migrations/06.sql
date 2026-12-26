-- A page that an assistant published: a folder of files behind a link, with its earlier versions.
alter table shares drop constraint shares_kind_check, drop constraint shares_access_check;
alter table shares
  add check (kind in ('file', 'chat', 'page')),
  -- private: only the account it belongs to.
  add check (access in ('private', 'people', 'company', 'anyone')),
  -- The version that the link opens, and the latest one.
  add version int not null default 0,
  add last int not null default 0;

create table share_files (
  share_id text not null references shares on delete cascade,
  version int not null,
  path text not null,
  content bytea not null,
  at timestamptz not null default now(),
  primary key (share_id, version, path)
);
