-- Groups in Google Chat that the company learns from. An administrator turns each one on.
create table listened (
  id bigint generated always as identity primary key,
  place text not null unique, -- Google's name for it: spaces/…
  name text not null,
  active boolean not null default true,
  reader_id bigint not null references users, -- with whose connection it is read
  read_to timestamptz not null,               -- what was written until then is done
  read_at timestamptz not null default 'epoch',
  tried_at timestamptz not null default 'epoch',
  trouble text not null default ''            -- why the last try brought nothing
);
create table readings (
  listened_id bigint not null references listened on delete cascade,
  at timestamptz not null default now(),
  messages int not null,
  usd float8 not null
);
create index on readings (listened_id, at);

alter table notes
  add listened_id bigint references listened, -- the group it comes from. Null: a person or their assistant wrote it
  add source text not null default '',        -- where the message is
  add until date,                             -- the last day that it is of use
  add found_at timestamptz,                   -- when an assistant last got it
  add against bigint references notes on delete set null; -- the note that it contradicts, while nobody has said which is right
create index on notes (listened_id) where listened_id is not null;
