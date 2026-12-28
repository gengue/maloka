-- Whether a person can still make an account work: their own, or a team space where they do more than read.
create function may_use(person bigint, account bigint) returns boolean language sql stable as $$
  select exists (select from users a, users p where a.id = account and p.id = person and a.disabled_at is null and p.disabled_at is null
    and (a.id = p.id or exists (select from space_members m where m.space_id = a.id and m.user_id = p.id and m.role <> 'viewer')))
$$;

-- What arrived, until it is done, so that a restart does not lose it.
alter table hook_calls add body bytea;
update hook_calls set state = 'failed' where state = 'working';
create index on hook_calls (at) where state = 'working';

create index on installs (item_id);
create index on group_members (user_id, group_id);
