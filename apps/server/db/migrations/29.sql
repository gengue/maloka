-- Which automations of an account come from one in the catalog, or were shared there. T3 Code runs them and knows nothing of it.
create table automation_copies (
  user_id bigint not null references users on delete cascade,
  task_id text not null,
  item_id bigint not null references catalog_items on delete cascade,
  shared boolean not null, -- it is the one that was shared
  said text not null, -- a hash of what the item said, to know when it says something else
  primary key (user_id, task_id)
);
create index on automation_copies (item_id);
-- Who has an automation is who runs a copy, not who added it.
delete from installs n using catalog_items i where i.id = n.item_id and i.kind = 'routine';
