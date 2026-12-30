-- The bots that someone keeps at the top of their list.
create table pins (
  user_id bigint not null references users on delete cascade,
  item_id bigint not null references catalog_items on delete cascade,
  primary key (user_id, item_id)
);

-- When it was added: a new bot is in the list before its first chat. Of the older ones nobody knows.
alter table installs add at timestamptz not null default 'epoch';
alter table installs alter at set default now();
