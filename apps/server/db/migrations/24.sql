-- How much of the server an assistant may take: normal or power. Nothing means whatever its teams give.
alter table environments add size text check (size in ('normal', 'power'));
alter table groups add power boolean not null default false;
create view power_users as
  select u.id as user_id from users u left join environments e on e.user_id = u.id
  where coalesce(e.size = 'power', exists (select 1 from group_members m join groups g on g.id = m.group_id where m.user_id = u.id and g.power));
