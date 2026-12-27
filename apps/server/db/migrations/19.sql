-- Where an uploaded program's newest version is, for who wants it to update by itself.
alter table tools
  add source text not null default '', -- the address of a zip. Empty: only by hand
  add source_key bytea,                -- sealed
  add source_etag text not null default '',
  add source_hash text not null default '', -- of the last file from there that was put in place
  add checked_at timestamptz not null default 'epoch',
  add trouble text not null default ''; -- why the last look there brought nothing

-- The other environments of a program: each is a connector, with its command and its addresses, that comes and goes with the first.
alter table connectors add part_of bigint references connectors on delete cascade;
