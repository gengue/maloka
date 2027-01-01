-- What T3 Code does not know of a project of an account. Its name, icon and folder are T3 Code's.
create table projects (
  account_id bigint not null references users on delete cascade,
  id text not null,
  goal text not null default '',
  archived boolean not null default false,
  paused text[] not null default '{}', -- the automations that were on when it was archived
  primary key (account_id, id)
);
-- Repositories that a project works with, besides those of the person's teams.
create table project_repos (
  account_id bigint not null,
  project_id text not null,
  url text not null,
  primary key (account_id, project_id, url),
  foreign key (account_id, project_id) references projects on delete cascade
);
