-- Who made each file of a work folder. Files say when they changed and nothing else, so it is found by comparing that with
-- when each chat was working. T3 Code knows it, and is asked again about the chats that went on since.
create table chat_work (
  account_id bigint not null references users on delete cascade,
  chat text not null,
  parent text not null default '', -- the chat that gave it this work
  bot text not null default '',
  read_to timestamptz not null, -- as T3 Code last changed it
  runs jsonb not null, -- when it worked, and on which files if it said so
  primary key (account_id, chat)
);
create table uploads (
  account_id bigint not null references users on delete cascade,
  path text not null,
  by_id bigint not null references users on delete cascade,
  at timestamptz not null, -- as the file has it: if that is another one now, someone changed the file since
  primary key (account_id, path)
);
