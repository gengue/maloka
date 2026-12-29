-- The server someone went to can be removed, and their only files can still be on the one they came from.
alter table moves alter to_server drop not null, drop constraint moves_to_server_fkey,
  add foreign key (to_server) references servers on delete set null;
-- A team space of which nothing is left. The activity log has the name of what was deleted. That can have been another one,
-- which still has the name or was let in again and got a new one. Then it stays in the list, to ask for its deletion again.
alter table users add deleted boolean not null default false;
update users u set deleted = true where u.space and exists (select 1 from audit a where a.at >= u.disabled_at
  and (a.action = 'delete data' and a.target = u.email
    or a.action = 'delete team space' and a.target = u.name and a.at < u.disabled_at + interval '1 hour'
      and not exists (select 1 from users o where o.space and o.id <> u.id
        and (o.name = u.name or exists (select 1 from audit l where l.action = 'let in' and l.target = o.email)))));
