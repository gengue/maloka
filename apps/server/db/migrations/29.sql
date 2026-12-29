-- A person's computers, reached from their others. A computer has a key of its own, so it stays signed in when its session ends.
-- Those with an older app have no key, and end with their session as before.
alter table computers
  add column user_id bigint references users on delete cascade,
  add column key_hash bytea unique,
  add column remote boolean not null default false, -- the person allowed it, on that computer
  add column environment text not null default ''; -- what T3 Code calls itself there
update computers c set user_id = s.user_id from sessions s where s.token_hash = c.session_hash;
alter table computers
  alter column user_id set not null,
  alter column session_hash drop not null,
  drop constraint computers_session_hash_fkey,
  add foreign key (session_hash) references sessions on delete set null;
create index on computers (user_id);

create view live_computers as
  select c.* from computers c join users u on u.id = c.user_id left join sessions s on s.token_hash = c.session_hash
  where u.disabled_at is null and
    case when c.key_hash is null then s.expires_at > now() else coalesce(c.used_at, c.created_at) > now() - interval '30 days' end;

-- Where one session reaches one computer. It is gone when either of them ends.
create table computer_addresses (
  own text primary key, -- the part of APPS_URL
  computer_id bigint not null references computers on delete cascade,
  session_hash bytea not null references sessions on delete cascade,
  unique (computer_id, session_hash)
);
