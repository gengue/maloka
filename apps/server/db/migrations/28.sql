-- The server someone went to can be removed, and their only files can still be on the one they came from.
alter table moves alter to_server drop not null, drop constraint moves_to_server_fkey,
  add foreign key (to_server) references servers on delete set null;
-- A team space of which nothing is left. Earlier the activity log only had the name of what was deleted, and several can have
-- had the same one. So those are in the list until an owner asks for their deletion again, which changes nothing if it had ended.
alter table users add deleted boolean not null default false;
update users u set deleted = true where u.space and exists (select 1 from audit a where a.at >= u.disabled_at and a.action = 'delete data' and a.target = u.email);
