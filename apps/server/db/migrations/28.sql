-- The server someone went to can be removed, and their only files can still be on the one they came from.
alter table moves alter to_server drop not null, drop constraint moves_to_server_fkey,
  add foreign key (to_server) references servers on delete set null;
-- A team space of which nothing is left. Two can have the same name, so where the activity log does not say which one it
-- was, both stay in the list, and their deletion can be asked for again.
alter table users add deleted boolean not null default false;
update users u set deleted = true where u.space and exists (select 1 from audit a where a.at >= u.disabled_at
  and (a.action = 'delete data' and a.target = u.email
    or a.action = 'delete team space' and a.target = u.name and a.at < u.disabled_at + interval '1 hour'
      and not exists (select 1 from users o where o.space and o.name = u.name and o.id <> u.id and o.disabled_at is not null)));
