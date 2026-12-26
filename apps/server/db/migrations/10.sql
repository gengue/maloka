-- A mailbox belongs to no team space: whoever writes there talks to their own assistant.
alter table channels
  drop constraint channels_kind_check,
  add constraint channels_kind_check check (kind in ('google', 'clickup', 'email')),
  alter column space_id drop not null,
  add constraint channels_space check (kind = 'email' or space_id is not null);
