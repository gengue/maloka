-- How the person sees the product, what they wrote about themselves, and what the company's own system says of them.
alter table users
  add mode text check (mode in ('simple', 'advanced')),
  add about text not null default '',
  add profile text not null default '';

-- everyone: given to all in its place. Otherwise each person adds it.
alter table catalog_items add everyone boolean not null default true;
alter table catalog_items alter everyone set default false;
alter table catalog_items drop constraint catalog_items_kind_check;
alter table catalog_items add check (kind in ('context', 'skill', 'routine', 'bot'));
drop index catalog_items_slug_idx;
create unique index on catalog_items (kind, slug) where kind <> 'context';

alter table catalog_revisions
  add title text not null default '',
  -- Other text files of a skill, by path.
  add files jsonb not null default '{}',
  -- Slugs of the skills it needs.
  add needs text[] not null default '{}',
  -- A routine's schedule, in T3 Code's own form.
  add schedule jsonb not null default 'null';

create table installs (
  user_id bigint not null references users on delete cascade,
  item_id bigint not null references catalog_items on delete cascade,
  primary key (user_id, item_id)
);

-- The company folder. Every environment reads it at /company.
create table company_files (
  path text primary key,
  content bytea not null,
  size bigint not null,
  updated_at timestamptz not null default now()
);
