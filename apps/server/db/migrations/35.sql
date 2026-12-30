-- What a skill has besides texts, such as a logo, a font or a template. The same content is kept once, by its SHA-256.
create table attachments (
  hash text primary key,
  content bytea not null,
  size bigint not null,
  used_at timestamptz not null default now() -- when it was last added to something: one that nothing names is deleted a day later
);
alter table catalog_revisions
  -- By path: {"logo.png": {"hash": "…", "size": 1}}
  add attached jsonb not null default '{}';
create index on catalog_revisions (item_id) where attached <> '{}';
