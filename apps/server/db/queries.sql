-- name: SignInAgain :one
update users set name = $2,
  role = case when sqlc.arg(role)::text = 'owner' or sqlc.arg(role)::text = 'admin' and role <> 'owner' then sqlc.arg(role)::text else role end
where email = $1 returning *;

-- name: SignIn :one
insert into users (email, name, role) values ($1, $2, $3)
on conflict (email) do update set name = excluded.name,
  role = case when excluded.role = 'owner' or excluded.role = 'admin' and users.role <> 'owner' then excluded.role else users.role end
returning *;

-- name: NameOwners :exec
update users set role = 'owner' where email = any(sqlc.arg(emails)::text[]) and not space and role <> 'owner';

-- name: CreateSession :exec
insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3);

-- name: SessionUser :one
select sqlc.embed(u), s.expires_at from sessions s join users u on u.id = s.user_id
where s.token_hash = $1 and s.expires_at > now() and u.disabled_at is null;

-- name: DeleteSession :exec
delete from sessions where token_hash = $1;

-- name: ExtendSession :execrows
update sessions set expires_at = $2 where token_hash = $1 and expires_at > now();

-- name: DeleteExpiredSessions :exec
delete from sessions where expires_at < now();

-- name: DeleteUserSessions :exec
with gone as (delete from computers c where c.user_id = $1) delete from sessions s where s.user_id = $1;

-- name: SignOut :exec
-- A computer with the app goes with it.
with gone as (delete from computers c where c.session_hash = $1) delete from sessions s where s.token_hash = $1;

-- name: User :one
select * from users where id = $1;

-- name: SetRole :exec
update users set role = $2 where id = $1;

-- name: SetMode :exec
update users set mode = $2 where id = $1;

-- name: SetAbout :exec
update users set about = $2 where id = $1;

-- name: SetBackground :exec
-- Another one takes the place of a photo, which is not kept. Not for who has left: their data can be gone already.
insert into backgrounds (user_id, name, photo)
select u.id, sqlc.arg(name), sqlc.narg(photo) from users u where u.id = sqlc.arg(id) and u.disabled_at is null for update
on conflict (user_id) do update set name = excluded.name, photo = excluded.photo;

-- name: DeleteBackground :exec
delete from backgrounds where user_id = $1;

-- name: Background :one
select coalesce((select name from backgrounds where user_id = $1), '')::text;

-- name: BackgroundPhoto :one
select photo from backgrounds where user_id = $1 and name = $2 and photo is not null;

-- name: SetProfile :exec
update users set profile = $2 where id = $1;

-- name: LockCompanyFiles :exec
-- What is there and what it takes stay the same until this transaction ends.
select pg_advisory_xact_lock(5);

-- name: CompanyFiles :many
select path, size, updated_at from company_files order by path;

-- name: CompanyFile :one
select content, updated_at from company_files where path = $1;

-- name: SaveCompanyFile :exec
insert into company_files (path, content, size) values ($1, $2, $3)
on conflict (path) do update set content = excluded.content, size = excluded.size, updated_at = now();

-- name: ChangeCompanyFile :execrows
update company_files set content = $2, size = $3, updated_at = now() where path = $1 and updated_at = $4;

-- name: AddCompanyFile :execrows
insert into company_files (path, content, size) values ($1, $2, $3) on conflict do nothing;

-- name: DeleteCompanyFile :exec
delete from company_files where path = $1;

-- name: DisableUser :exec
update users set disabled_at = now() where id = $1 and disabled_at is null;

-- name: EnableUser :exec
update users set disabled_at = null where id = $1;

-- name: SpaceDeleted :exec
-- Nothing is left of it.
update users set disabled_at = coalesce(disabled_at, now()), deleted = true where id = $1 and space;

-- name: LockOwners :exec
select pg_advisory_xact_lock(2);

-- name: OtherActiveOwners :one
select count(*) from users where role = 'owner' and disabled_at is null and id <> $1;

-- name: People :many
-- A deleted team space is not here, unless its deletion stopped halfway.
select u.id, u.email, u.name, u.role, u.space, (u.disabled_at is not null)::bool as disabled, e.image, coalesce(e.screen, false) as screen, coalesce(e.size, '') as size, (u.id in (select user_id from power_users))::bool as power,
  coalesce(e.server_id, 0)::bigint as server_id, coalesce((select m.to_server from moves m where m.user_id = u.id and m.moved_at is null and m.problem is null), 0)::bigint as moving_to,
  coalesce((select m.problem from moves m where m.user_id = u.id and m.started_at > now() - interval '1 day' order by m.id desc limit 1), '')::text as move_problem,
  coalesce(s.usd, 0)::float8 as month_usd,
  coalesce((select array_agg(group_id order by group_id) from group_members where user_id = u.id), '{}')::bigint[] as groups,
  coalesce((select array_agg(group_id order by group_id) from group_members where user_id = u.id and editor), '{}')::bigint[] as editor_of,
  coalesce((select l.at from usage l where l.user_id = u.id order by l.at desc limit 1), 'epoch')::timestamptz as last_at
from users u left join environments e on e.user_id = u.id
  left join (select user_id, sum(usd) as usd from usage where at >= date_trunc('month', now()) group by user_id) s on s.user_id = u.id
where not u.deleted
order by u.space, u.email;

-- name: Environment :one
insert into environments (user_id) values ($1)
on conflict (user_id) do update set user_id = excluded.user_id
returning *;

-- name: EnvironmentNow :one
select * from environments where user_id = $1;

-- name: Holder :one
select sqlc.embed(u), e.generation from environments e join users u on u.id = e.user_id where e.user_id = $1 and u.disabled_at is null;

-- name: RaiseGeneration :exec
update environments set generation = generation + 1, keep_on = false where user_id = $1;

-- name: SetKeepOn :exec
update environments set keep_on = $2 where user_id = $1 and keep_on <> $2;

-- name: SetImage :exec
insert into environments (user_id, image) values ($1, $2) on conflict (user_id) do update set image = excluded.image;

-- name: SetSize :exec
insert into environments (user_id, size) values ($1, $2) on conflict (user_id) do update set size = excluded.size;

-- name: SetGroupPower :exec
update groups set power = $2 where id = $1;

-- name: PowerUserIDs :many
select user_id from power_users;

-- name: SetScreen :exec
update environments set screen = $2 where user_id = $1;

-- name: KeepOnUserIDs :many
select e.user_id from environments e join users u on u.id = e.user_id where e.keep_on and u.disabled_at is null;

-- name: Groups :many
select * from groups order by name;

-- name: CreateGroup :one
insert into groups (name) values ($1) returning *;

-- name: DeleteGroup :execrows
delete from groups where id = $1;

-- What a team had goes on with its people, step by step before DeleteGroup. Its texts, notes and connections go with it.

-- name: LockGroup :exec
-- First of all: nobody adds something to the team, or changes what it has, while it goes.
select g.id from groups g where g.id = $1 for update;

-- name: LockGroupItems :exec
select i.id from catalog_items i where i.group_id = $1 order by i.id for update;

-- name: LeaveItemsToMembers :exec
-- Whoever ran the team looks after them now.
insert into item_people (item_id, user_id, role) select i.id, m.user_id, case when m.editor then 'own' else 'use' end
from catalog_items i join group_members m on m.group_id = i.group_id where i.group_id = $1 and not i.private and i.kind <> 'context' and i.current_revision is not null
on conflict (item_id, user_id, group_id) do update set role = excluded.role where item_people.role = 'use';

-- name: LeaveSharedToMembers :exec
insert into item_people (item_id, user_id, role) select p.item_id, m.user_id, p.role
from item_people p join group_members m on m.group_id = p.group_id where p.group_id = $1
on conflict (item_id, user_id, group_id) do update set role = excluded.role where item_people.role = 'use';

-- name: LeaveInstalls :exec
-- What they had without adding it.
insert into installs (user_id, item_id) select m.user_id, i.id from group_members m join catalog_items i on i.kind <> 'context'
  and (i.group_id = m.group_id and i.everyone or i.id in (select p.item_id from item_people p where p.group_id = m.group_id and p.given))
where m.group_id = $1 on conflict do nothing;

-- name: LeaveItemsToAuthors :exec
-- Whoever deletes the team stands in for those who left the company.
insert into item_people (item_id, user_id, role) select i.id, case when u.disabled_at is null then u.id else sqlc.arg(actor)::bigint end, 'own'
from catalog_items i join catalog_revisions r on r.id = i.current_revision join users u on u.id = r.author_id where i.group_id = sqlc.arg(id)::bigint and not i.private and i.kind <> 'context'
on conflict (item_id, user_id, group_id) do update set role = 'own';

-- name: Undecided :many
-- The last thing each person proposed for a team, if nobody has published it. What they were asked to change counts while the item was never published.
select r.id, i.kind, i.slug, case when u.disabled_at is null then u.id else sqlc.arg(actor)::bigint end::bigint as owner
from catalog_revisions r join catalog_items i on i.id = r.item_id join users u on u.id = r.author_id
where i.group_id = sqlc.arg(id)::bigint and not i.private and i.kind <> 'context' and (r.state = 'proposed' or r.state = 'rejected' and i.current_revision is null)
  and r.id = (select max(l.id) from catalog_revisions l where l.item_id = i.id and l.author_id = r.author_id);

-- name: MoveRevision :exec
update catalog_revisions set item_id = $2, state = 'published', note = '' where id = $1;

-- name: LeaveTeam :exec
with kept as (
  update catalog_items set group_id = null, private = true, everyone = false, verified = false where group_id = $1 and kind <> 'context' and current_revision is not null returning id
)
delete from catalog_revisions r using kept k where r.item_id = k.id and r.state = 'proposed';

-- name: GroupName :one
select name from groups where id = $1;

-- name: RenameGroup :exec
update groups set name = $2 where id = $1;

-- name: SetGroupModels :exec
update groups set models = $2 where id = $1;

-- name: UserGroups :many
select g.*, m.editor, coalesce((select r.url from team_repos r where r.group_id = g.id and r.decisions), '')::text as decisions
from groups g join group_members m on m.group_id = g.id where m.user_id = $1 order by g.name;

-- name: LeadGroup :execrows
-- Only for who is in it: someone else may have just taken them out.
update group_members set editor = $3 where group_id = $1 and user_id = $2;

-- name: CatalogFor :many
-- What the person sees. "mine": given to everyone, added by the person, or needed by something of theirs.
-- With "everything", also what is not for them ("theirs") and is not private, at the end.
-- With "brief", without the texts and files, and with "light" without those of bots and skills, which are the large ones.
-- With "just", only that one. The pins are the person's own, also in a team's space.
with every as (
  select i.*, (sqlc.arg(brief)::bool or sqlc.arg(light)::bool and i.kind in ('bot', 'skill'))::bool as bare, (not i.private and (i.group_id is null or i.group_id in (select m.group_id from group_members m where m.user_id = sqlc.arg(user_id)))
    or i.id in (select p.item_id from item_people p where p.user_id = sqlc.arg(user_id) or p.group_id in (select m.group_id from group_members m where m.user_id = sqlc.arg(user_id))))::bool as theirs
  from catalog_items i
), seen as (
  select * from every where theirs or sqlc.arg(everything)::bool and not private
), chosen as (
  select s.id, s.current_revision from seen s where s.theirs and (s.everyone or s.id in (select n.item_id from installs n where n.user_id = sqlc.arg(user_id))
    or s.id in (select c.item_id from automation_copies c where c.user_id = sqlc.arg(user_id))
    or s.id in (select p.item_id from item_people p join group_members m on m.group_id = p.group_id and m.user_id = sqlc.arg(user_id) where p.given))
), needed as (
  select unnest(r.needs) as slug from chosen c join catalog_revisions r on r.id = c.current_revision
)
select i.id, i.group_id, i.kind, i.slug, i.everyone, i.private, i.verified, i.icon, i.topic, coalesce(r.settings, '{}')::jsonb as settings, coalesce(r.id, 0)::bigint as revision, coalesce(r.title, '')::text as title,
  coalesce(r.description, '')::text as description, (case when i.bare then '' else coalesce(r.body, '') end)::text as body, (case when i.bare then '{}' else coalesce(r.files, '{}') end)::jsonb as files,
  (case when i.bare then '{}' else coalesce(r.attached, '{}') end)::jsonb as attached,
  coalesce(r.needs, '{}')::text[] as needs, coalesce(r.schedule, 'null')::jsonb as schedule,
  coalesce((select coalesce(nullif(u.name, ''), split_part(u.email, '@', 1)) from users u where u.id = r.author_id), '')::text as author, coalesce(r.created_at, 'epoch')::timestamptz as changed_at,
  coalesce((select array_agg(g.name order by g.name) from item_people p join groups g on g.id = p.group_id where p.item_id = i.id), '{}')::text[] as teams,
  (i.id in (select p.item_id from item_people p join group_members m on m.group_id = p.group_id and m.user_id = sqlc.arg(user_id) where p.given))::bool as given,
  ((select count(*) from installs n where n.item_id = i.id) + (select count(distinct c.user_id) from automation_copies c where c.item_id = i.id))::bigint as people,
  (i.id in (select c.id from chosen c) or (i.theirs and i.kind = 'skill' and i.slug in (select d.slug from needed d)))::bool as mine,
  (i.id in (select p.item_id from pins p where p.user_id = sqlc.arg(person)::bigint))::bool as pinned,
  coalesce((select n.at from installs n where n.item_id = i.id and n.user_id = sqlc.arg(user_id)), 'epoch')::timestamptz as added_at
from seen i left join catalog_revisions r on r.id = i.current_revision
where sqlc.arg(just)::bigint in (0, i.id)
order by i.theirs desc, i.group_id nulls first, i.kind, i.slug;

-- name: Item :one
select * from catalog_items where id = $1;

-- name: LockItem :one
-- Nobody changes it, or who has it, until this transaction ends.
select * from catalog_items where id = $1 for update;

-- name: ItemByPlace :one
select * from catalog_items
where kind = sqlc.arg(kind) and ((kind <> 'context' and slug = sqlc.arg(slug)) or (kind = 'context' and coalesce(group_id, 0) = sqlc.arg(group_id)::bigint))
for update;

-- name: CreateItem :one
insert into catalog_items (group_id, kind, slug, everyone, private) values ($1, $2, $3, $4, $5) returning *;

-- name: SetEveryone :exec
update catalog_items set everyone = $2 where id = $1;

-- name: Install :exec
insert into installs (user_id, item_id) values ($1, $2) on conflict do nothing;

-- name: Uninstall :exec
delete from installs where user_id = $1 and item_id = $2;

-- name: Pin :exec
insert into pins (user_id, item_id) values ($1, $2) on conflict do nothing;

-- name: Unpin :exec
delete from pins where user_id = $1 and item_id = $2;

-- name: PublishedSkill :one
select i.* from catalog_items i where i.kind = 'skill' and i.slug = $1 and i.current_revision is not null and not i.private;

-- name: NeededBy :many
-- Published items that stop working without this skill.
select i.slug from catalog_items i join catalog_revisions r on r.id = i.current_revision where sqlc.arg(slug)::text = any(r.needs) order by i.slug;

-- name: Propose :one
insert into catalog_revisions (item_id, title, description, body, files, needs, schedule, author_id, settings, attached, base)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning *;

-- name: AddAttachment :exec
insert into attachments (hash, content, size) values ($1, sqlc.arg(content)::bytea, length(sqlc.arg(content)::bytea)) on conflict (hash) do update set used_at = now();

-- name: UseAttachments :many
-- Those that are there, which stay until this transaction ends.
update attachments set used_at = now() where hash = any(sqlc.arg(hashes)::text[]) returning hash, size;

-- name: Attachment :one
select content from attachments where hash = $1;

-- name: ForgetAttachments :exec
delete from attachments a where a.used_at < now() - interval '1 day'
  and a.hash not in (select e.value->>'hash' from catalog_revisions r, jsonb_each(r.attached) e where r.attached <> '{}');

-- name: AttachmentHashes :many
select hash from attachments order by hash collate "C";

-- name: ProposeCurrent :exec
-- Asks for a private item to be the company's, as it is now. What was asked before gives way: whoever decides must have seen what they publish.
-- Without an author, only if it was asked before.
with old as (delete from catalog_revisions d where d.item_id = sqlc.arg(item) and d.state = 'proposed' returning d.author_id)
insert into catalog_revisions (item_id, title, description, body, files, attached, needs, schedule, settings, author_id)
select c.item_id, c.title, c.description, c.body, c.files, c.attached, c.needs, c.schedule, c.settings, w.author
from catalog_items i join catalog_revisions c on c.id = i.current_revision, (select coalesce(sqlc.narg(author)::bigint, (select max(o.author_id) from old o)) as author) w
where i.id = sqlc.arg(item) and w.author is not null;

-- name: DropProposals :exec
delete from catalog_revisions where item_id = $1 and state = 'proposed';

-- name: SendBackProposals :exec
update catalog_revisions set state = 'rejected', note = $2 where item_id = $1 and state = 'proposed';

-- name: PrivateNeeds :many
-- The skills that a private item has already. Those of a team that is gone are private too.
select unnest(r.needs)::text from catalog_items i join catalog_revisions r on r.id = i.current_revision where i.kind = $1 and i.slug = $2 and i.private;

-- name: Revision :one
select * from catalog_revisions where id = $1;

-- name: Revisions :many
select r.id, r.body, r.created_at, u.name as author
from catalog_revisions r join users u on u.id = r.author_id where r.item_id = $1 order by r.id desc limit 50;

-- name: Proposals :many
-- Those waiting, and those sent back that nobody has answered yet.
select r.id, r.item_id, r.title, r.description, r.body, r.files, r.attached, r.needs, r.schedule, r.settings, r.author_id, r.state, r.note, coalesce(r.base, 0) as base, i.group_id, i.kind, i.slug, i.private as opens, i.verified, i.icon, u.name as author
from catalog_revisions r join catalog_items i on i.id = r.item_id join users u on u.id = r.author_id
where r.state = 'proposed'
  or (r.state = 'rejected' and r.id = (select max(l.id) from catalog_revisions l where l.item_id = r.item_id)) order by r.id;

-- name: ProposalsWaiting :one
-- Those that this person can decide on: all of them if they edit everything, or those of the teams they run that are not private.
select count(*) from catalog_revisions r join catalog_items i on i.id = r.item_id
where r.state = 'proposed' and (sqlc.arg(everything)::bool or not i.private and i.group_id in (select m.group_id from group_members m where m.user_id = sqlc.arg(person) and m.editor));

-- name: SetRevisionState :exec
update catalog_revisions set state = $2, note = $3 where id = $1;

-- name: SetCurrent :exec
update catalog_items set current_revision = $2 where id = $1;

-- name: LockSpending :exec
-- Until the end of the transaction, so that calls at once see each other's cost.
select pg_advisory_xact_lock(3);

-- name: HoldUsage :one
-- Until a call says what it cost, it counts as much as the latest ones of its model did, or as its text costs if that is more.
insert into usage (user_id, model, input_tokens, output_tokens, usd, program_id)
select sqlc.arg(user_id), sqlc.arg(model)::text, 0, 0, greatest(sqlc.arg(least_usd)::float8, coalesce(
  (select avg(u.usd) from (select l.model, l.usd from usage l order by l.id desc limit 1000) u where u.model = sqlc.arg(model)::text), 0.05)),
  sqlc.narg(program_id)
returning id;

-- name: SettleUsage :exec
update usage set input_tokens = $2, output_tokens = $3, usd = sqlc.arg(usd)::float8 where id = $1;

-- name: DropUsage :exec
delete from usage where id = $1;

-- name: LimitsFor :many
select l.kind, l.period, l.usd::float8 as usd,
  -- One sum for each kind: in a single one with "or", those of a person read everyone's.
  coalesce(case l.kind
    when 'company' then (select sum(u.usd) from usage u where u.at >= date_trunc(l.period, now()))
    when 'group' then (select sum(u.usd) from usage u join group_members m on m.user_id = u.user_id where m.group_id = l.ref_id and u.at >= date_trunc(l.period, now()))
    else (select sum(u.usd) from usage u where u.user_id = sqlc.arg(user_id)::bigint and u.at >= date_trunc(l.period, now()))
  end, 0)::float8 as spent
from spend_limits l
where l.kind = 'company'
  or (l.kind = 'group' and l.ref_id in (select m.group_id from group_members m where m.user_id = sqlc.arg(user_id)::bigint))
  or (l.kind = 'user' and l.ref_id = sqlc.arg(user_id)::bigint)
  or (l.kind = 'person' and not exists (
    select 1 from spend_limits o where o.kind = 'user' and o.ref_id = sqlc.arg(user_id)::bigint and o.period = l.period));

-- name: Limits :many
select kind, ref_id, period, usd::float8 as usd from spend_limits order by kind, ref_id, period;

-- name: SetLimit :exec
insert into spend_limits (kind, ref_id, period, usd) values ($1, $2, $3, sqlc.arg(usd)::float8)
on conflict (kind, ref_id, period) do update set usd = excluded.usd;

-- name: ClearLimit :exec
delete from spend_limits where kind = $1 and ref_id = $2 and period = $3;

-- name: UsageByDay :many
select date_trunc('day', at)::timestamptz as day, sum(usd)::float8 as usd
from usage where at >= now() - interval '30 days' group by 1 order by 1;

-- name: UsageByPerson :many
select case when u.space then '' else u.email end::text as email, u.name, sum(s.usd)::float8 as usd
from usage s join users u on u.id = s.user_id
where s.at >= now() - interval '30 days' group by u.id order by 3 desc;

-- name: UsageByGroup :many
select g.name, sum(s.usd)::float8 as usd
from usage s join group_members m on m.user_id = s.user_id join groups g on g.id = m.group_id
where s.at >= now() - interval '30 days' group by g.id order by 2 desc;

-- name: UsageByModel :many
select model, sum(usd)::float8 as usd
from usage where at >= now() - interval '30 days' group by model order by 2 desc;

-- name: AddAudit :exec
insert into audit (actor_id, action, target) values ($1, $2, $3);

-- name: AddItemAudit :exec
-- By the name that people know it by: that of this revision, or of the current one. What only some see keeps its first name.
insert into audit (actor_id, action, target)
select sqlc.arg(actor_id)::bigint, sqlc.arg(action)::text, case when i.kind = 'context' then concat_ws(': ', 'Instructions', g.name) when i.private then i.slug
  else coalesce((select nullif(r.title, '') from catalog_revisions r where r.item_id = i.id order by r.id = coalesce(sqlc.narg(revision), i.current_revision) desc nulls last, r.id desc limit 1), i.slug) end
from catalog_items i left join groups g on g.id = i.group_id where i.id = sqlc.arg(item_id);

-- name: Audit :many
-- The newest first, a page at a time. "about" are the first words of actions, or a whole one with a dot at the end; none means all of them.
select a.id, a.at, coalesce(u.email, '')::text as actor, a.action, a.target
from audit a left join users u on u.id = a.actor_id
where (sqlc.arg(before)::bigint = 0 or a.id < sqlc.arg(before))
  and (cardinality(sqlc.arg(about)::text[]) = 0 or exists (select 1 from unnest(sqlc.arg(about)::text[]) w where starts_with(a.action || '.', w)))
  and strpos(lower(concat_ws(' ', u.email, u.name, a.action, a.target)), lower(sqlc.arg(words)::text)) > 0
order by a.id desc limit 100;

-- name: AddPerson :one
-- Someone who has not signed in yet. Who is already there stays as they are.
with known as (select u.id, u.space from users u where u.email = $1),
made as (insert into users (email) select $1 where not exists (select from known) on conflict (email) do update set email = excluded.email returning users.id, users.space)
select id, space from known union all select id, space from made;

-- name: LeaveGroup :exec
delete from group_members where group_id = $1 and user_id = $2;

-- name: EnterGroup :exec
-- Whoever is in it already and runs it goes on running it.
insert into group_members (group_id, user_id) values ($1, $2) on conflict do nothing;

-- name: TeamMembers :many
select u.email, u.name, m.editor as lead from group_members m join users u on u.id = m.user_id
where m.group_id = $1 and u.disabled_at is null order by m.editor desc, u.name, u.email;

-- name: TeamSpent :one
select coalesce(sum(s.usd), 0)::float8 from usage s join group_members m on m.user_id = s.user_id
where m.group_id = $1 and s.at >= date_trunc('month', now());

-- name: PeopleOnly :many
select id, email from users where id = any(sqlc.arg(ids)::bigint[]) and not space;

-- name: ConnectorsFor :many
-- "ready": nothing is missing for this person to use it.
select c.*, (c.access in ('open', 'company') or exists (
  select 1 from connections n where n.connector_id = c.id
    and n.user_id is not distinct from case when c.access = 'shared' then null else $1::bigint end))::bool as ready, coalesce(t.command, '')::text as command
from connectors c left join tools t on t.connector_id = c.id
where c.owner_id = $1
  or (c.owner_id is null and (c.group_id is null or c.group_id in (select m.group_id from group_members m where m.user_id = $1)))
order by c.title;

-- name: SharedConnectors :many
-- Which of these everyone has who gets something of the company or, with a team, of the team.
select id from connectors where id = any(sqlc.arg(ids)::bigint[]) and owner_id is null and (group_id is null or group_id = sqlc.narg(team)::bigint);

-- name: Connectors :many
select c.*, (select count(*) from connections n where n.connector_id = c.id) as people, coalesce(t.command, '')::text as command, coalesce(t.updated_at, 'epoch')::timestamptz as updated_at,
  coalesce(t.source, '')::text as source, coalesce(t.trouble, '')::text as trouble
from connectors c left join tools t on t.connector_id = c.id where c.owner_id is null order by c.title;

-- name: Connector :one
select * from connectors where id = $1;

-- name: AddConnector :one
insert into connectors (group_id, slug, title, url, access, header, kind, owner_id, env, spec, about, family, hosts, part_of) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, coalesce(sqlc.narg(hosts)::text[], '{}'), sqlc.narg(part_of)) returning id;

-- name: Family :many
-- Those of the company that share a sign-in with this one, itself among them.
select f.* from connectors c join connectors f on f.id = c.id or (c.family <> '' and f.family = c.family and f.owner_id is null and c.owner_id is null)
where c.id = $1 order by f.title;

-- name: SetConnectorSecret :exec
update connectors set secret = $2 where id = $1;

-- name: RemoveConnector :one
delete from connectors where id = $1 and owner_id is not distinct from sqlc.narg(owner_id) returning slug;

-- name: Connection :one
select secret from connections where connector_id = $1 and user_id is not distinct from sqlc.narg(user_id);

-- name: LockConnection :one
select secret from connections where connector_id = $1 and user_id is not distinct from sqlc.narg(user_id) for update;

-- name: ConnectionsOf :many
select user_id, secret from connections where connector_id = $1;

-- name: Connect :exec
insert into connections (connector_id, user_id, secret) values ($1, sqlc.narg(user_id), $2)
on conflict (connector_id, user_id) do update set secret = excluded.secret;

-- name: Disconnect :exec
delete from connections where connector_id = $1 and user_id is not distinct from sqlc.narg(user_id);

-- name: Hooks :many
select h.id, h.title, coalesce((select max(c.at) from hook_calls c where c.hook_id = h.id), 'epoch')::timestamptz as used_at
from hooks h where h.account_id = $1 and h.mail is null order by h.title;

-- name: HookAt :one
-- Whoever made it has to be still allowed there.
select h.*, (select count(*) from hook_calls c where c.hook_id = h.id and c.at > now() - interval '1 hour') as lately
from hooks h where h.address = $1 and may_use(h.author_id, h.account_id);

-- name: AddHook :one
insert into hooks (account_id, author_id, title, text, address, secret) values ($1, $2, $3, $4, $5, $6) returning id;

-- name: SetHookSecret :exec
update hooks set secret = $2 where id = $1;

-- name: RemoveHook :one
delete from hooks where id = $1 and account_id = $2 returning title;

-- name: AddHookCall :execrows
insert into hook_calls (hook_id, delivery, thread_id, body) values ($1, $2, $3, $4)
on conflict (hook_id, delivery) do update set state = 'working', at = now(), body = excluded.body where hook_calls.state = 'failed';

-- name: EndHookCall :exec
update hook_calls set state = $3, body = null where hook_id = $1 and delivery = $2;

-- name: DropHookCalls :exec
-- Those of whoever may not use the account anymore.
update hook_calls c set state = 'failed', body = null from hooks h where h.id = c.hook_id and c.state = 'working' and not may_use(h.author_id, h.account_id);

-- name: HookCallsLeft :many
select sqlc.embed(h), c.delivery, c.thread_id, c.body from hook_calls c join hooks h on h.id = c.hook_id where c.state = 'working' order by c.at;

-- name: MayUse :one
select may_use(sqlc.arg(person), sqlc.arg(account));

-- name: MailHooks :many
-- Those to look for now.
select sqlc.embed(h), (select count(*) from hook_calls c where c.hook_id = h.id and c.at > now() - interval '1 hour') as lately
from hooks h where h.mail is not null and not h.paused and may_use(h.author_id, h.account_id) order by h.account_id, h.id;

-- name: MailHooksOf :many
select h.id, h.title, h.text, coalesce(h.mail, '{}')::jsonb as mail, (not h.paused)::bool as "on", h.trouble, coalesce(c.state, '')::text as state, coalesce(c.thread_id, '')::text as chat, coalesce(c.at, 'epoch')::timestamptz as used_at
from hooks h left join lateral (select * from hook_calls c where c.hook_id = h.id order by c.at desc limit 1) c on true
where h.account_id = $1 and h.mail is not null order by h.title, h.id;

-- name: AddMailHook :one
insert into hooks (account_id, author_id, title, text, mail) values ($1, $2, $3, $4, $5) returning id;

-- name: ChangeMailHook :execrows
-- For other emails, it begins now.
update hooks h set author_id = sqlc.arg(author_id), title = $3, text = $4, mail = sqlc.arg(mail), trouble = '',
  since = case when h.mail <> sqlc.arg(mail) then now() else h.since end,
  read_to = case when h.mail <> sqlc.arg(mail) then now() else h.read_to end
where h.id = $1 and h.account_id = $2 and h.mail is not null;

-- name: PauseMailHook :exec
-- Turned on again, it begins now.
update hooks set author_id = sqlc.arg(author_id), paused = sqlc.arg(paused), trouble = '', since = now(), read_to = now()
where id = $1 and account_id = $2 and mail is not null and paused <> sqlc.arg(paused);

-- name: MailCalls :many
select delivery from hook_calls where hook_id = $1 and delivery = any(sqlc.arg(deliveries)::text[]);

-- name: AddMailCall :execrows
-- Once, also if it failed. Not if it was paused or changed since it was read.
insert into hook_calls (hook_id, delivery, thread_id, body)
select h.id, sqlc.arg(delivery), sqlc.arg(thread_id), sqlc.arg(body) from hooks h
where h.id = $1 and not h.paused and h.since = $2 and h.text = sqlc.arg(text) and h.author_id = sqlc.arg(author_id) for share
on conflict (hook_id, delivery) do nothing;

-- name: MailRead :exec
update hooks set read_to = $3, trouble = $4 where id = $1 and since = $2;

-- name: UsageOf :many
select date_trunc('day', at)::timestamptz as day, sum(usd)::float8 as usd
from usage where user_id = $1 and at >= now() - make_interval(days => sqlc.arg(days)::int) group by 1 order by 1;

-- name: Colleagues :many
select email, name from users where not space and disabled_at is null order by name, email;

-- name: CreateSpace :one
insert into users (email, name, space) values ($1, $2, true) returning *;

-- name: ChangeSpace :exec
-- What is null stays.
update users set name = coalesce(sqlc.narg(name), name), about = coalesce(sqlc.narg(about), about) where id = $1 and space;

-- name: SpaceFor :one
select sqlc.embed(u), m.role from users u join space_members m on m.space_id = u.id
where u.id = $1 and m.user_id = $2 and u.space and u.disabled_at is null;

-- name: SpacesOf :many
select u.id, u.name, m.role from users u join space_members m on m.space_id = u.id
where m.user_id = $1 and u.disabled_at is null order by u.name;

-- name: LockUser :exec
select id from users where id = $1 for update;

-- name: Members :many
select u.id, u.email, u.name, m.role from space_members m join users u on u.id = m.user_id
where m.space_id = $1 and u.disabled_at is null order by u.name, u.email;

-- name: SetMember :exec
insert into space_members (space_id, user_id, role)
select sqlc.arg(space_id), u.id, sqlc.arg(role) from users u where u.id = sqlc.arg(user_id) and not u.space and u.disabled_at is null
on conflict (space_id, user_id) do update set role = excluded.role;

-- name: RemoveMember :exec
delete from space_members where space_id = $1 and user_id = $2;

-- name: PersonByEmail :one
select * from users where email = $1 and not space and disabled_at is null;

-- name: Administrators :many
select * from users where role in ('admin', 'owner') and not space and disabled_at is null;

-- name: Setting :one
select value from settings where key = $1;

-- name: SetSetting :exec
insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value;

-- name: Share :one
insert into shares (id, account_id, author_id, kind, source, title, content, access, people) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
on conflict (account_id, kind, source) do update set author_id = excluded.author_id, title = excluded.title, content = excluded.content,
  access = excluded.access, people = excluded.people, updated_at = now()
returning id;

-- name: Shared :one
select s.*, (u.disabled_at is not null)::bool as gone, u.name as owner from shares s join users u on u.id = s.account_id where s.id = $1;

-- name: SharesOf :many
select s.id, s.kind, s.source, s.title, s.access, s.people, s.version, l.pictured, coalesce(l.at, s.updated_at)::timestamptz as updated_at
from shares s, lateral (select min(f.at) as at, coalesce(bool_or(f.path = '.look.webp'), false)::bool as pictured from share_files f where f.share_id = s.id and f.version = s.version) l
where s.account_id = $1 and (s.kind <> 'app' or s.version > 0) order by updated_at desc;

-- name: SharedWith :many
select s.id, s.kind, s.title, s.updated_at, s.version, u.name as author,
  exists (select 1 from share_files f where f.share_id = s.id and f.version = s.version and f.path = '.look.webp') as pictured from shares s join users u on u.id = s.author_id join users o on o.id = s.account_id
where o.disabled_at is null and (s.kind <> 'app' or s.version > 0) and s.account_id <> sqlc.arg(account_id) and s.author_id <> sqlc.arg(user_id)
  and (s.access in ('company', 'anyone') or s.access = 'people' and (sqlc.arg(email)::text = any(s.people)
    or exists (select 1 from group_members m where m.user_id = sqlc.arg(user_id) and 'team:' || m.group_id = any(s.people))))
order by s.updated_at desc limit 200;

-- name: ChangeShare :one
update shares set access = $3, people = $4 where id = $1 and account_id = $2 returning title;

-- name: Unshare :one
delete from shares where id = $1 and account_id = $2 returning title;

-- name: SharedSize :one
select (coalesce((select sum(length(s.content)) from shares s where s.account_id = $1), 0)
  + coalesce((select sum(length(f.content)) from share_files f join shares s on s.id = f.share_id where s.account_id = $1), 0))::bigint;

-- name: PublishPage :one
insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last)
values ($1, $2, $2, 'page', $3, $4, '', $5, $6, 1, 1)
on conflict (account_id, kind, source) do update set title = case when excluded.title = excluded.source then shares.title else excluded.title end, updated_at = now(), version = shares.last + 1, last = shares.last + 1,
  access = case when shares.access = 'private' then excluded.access else shares.access end,
  people = case when shares.access in ('private', 'people') then array(select distinct unnest(shares.people || excluded.people)) else shares.people end
returning id, access, version;

-- name: AddPageFile :exec
insert into share_files (share_id, version, path, content) values ($1, $2, $3, $4);

-- name: PageFile :one
select content, at from share_files where share_id = $1 and version = $2 and path = $3;

-- name: PageFiles :many
select path, content from share_files where share_id = $1 and version = $2;

-- name: AddLook :exec
-- The picture of a version. No file of a page has a name like that.
insert into share_files (share_id, version, path, content) select id, sqlc.arg(version)::int, '.look.webp', sqlc.arg(content)::bytea from shares where id = $1 on conflict do nothing;

-- name: AddUpload :exec
insert into uploads (account_id, path, by_id, at) values ($1, $2, $3, $4) on conflict (account_id, path) do update set by_id = excluded.by_id, at = excluded.at;

-- name: Uploads :many
select p.path, p.at, u.name, u.email from uploads p join users u on u.id = p.by_id where p.account_id = $1;

-- name: ForgetUploads :exec
delete from uploads where account_id = $1 and path = any(sqlc.arg(paths)::text[]);

-- name: ChatWork :many
select chat, parent, bot, read_to, runs from chat_work where account_id = $1;

-- name: SetChatWork :exec
insert into chat_work (account_id, chat, parent, bot, read_to, runs) values ($1, $2, $3, $4, $5, $6)
on conflict (account_id, chat) do update set parent = excluded.parent, bot = excluded.bot, read_to = excluded.read_to, runs = excluded.runs;

-- name: ForgetWork :exec
with gone as (delete from uploads u where u.account_id = $1), over as (delete from projects p where p.account_id = $1) delete from chat_work w where w.account_id = $1;

-- name: PageVersions :many
select version, min(at)::timestamptz as at from share_files where share_id = $1 group by version order by version desc;

-- name: PrunePage :exec
delete from share_files f using shares s where s.id = $1 and f.share_id = s.id and f.version <= s.last - sqlc.arg(keep)::int and f.version <> s.version;

-- name: OpenPageVersion :execrows
update shares s set version = $3, updated_at = now()
where s.id = $1 and s.account_id = $2 and exists (select 1 from share_files f where f.share_id = s.id and f.version = $3);

-- name: AddChannel :one
insert into channels (kind, title, space_id, item_id, members_only, address, secret) values ($1, $2, $3, $4, $5, $6, $7) returning id;

-- name: Channels :many
select c.id, c.kind, c.title, c.address, c.members_only, coalesce(u.name, '')::text as space, coalesce(r.title, i.slug, '')::text as bot,
  -- Messages are forgotten after 30 days, and their chats are not.
  coalesce(greatest((select max(m.at) from channel_messages m where m.channel_id = c.id), (select max(h.at) from channel_chats h where h.channel_id = c.id)), 'epoch')::timestamptz as last_at,
  coalesce((select m.note from channel_messages m where m.channel_id = c.id and m.state <> 'waiting' order by m.id desc limit 1), '')::text as note
from channels c left join users u on u.id = c.space_id left join catalog_items i on i.id = c.item_id left join catalog_revisions r on r.id = i.current_revision
order by c.title, c.id;

-- name: ChannelAt :one
select c.* from channels c join users u on u.id = c.space_id where c.address = $1 and u.disabled_at is null;

-- name: Channel :one
select * from channels where id = $1;

-- name: Mailboxes :many
select c.* from channels c left join users u on u.id = c.space_id where c.kind = 'email' and u.disabled_at is null;

-- name: ChannelsOf :many
select * from channels where space_id = $1 or $1 = 0;

-- name: RemoveChannel :exec
delete from channels where id = $1;

-- name: AddChannelMessage :execrows
insert into channel_messages (channel_id, delivery, conversation, payload) values ($1, $2, $3, $4) on conflict do nothing;

-- name: NextChannelMessage :one
select * from channel_messages where channel_id = $1 and conversation = $2 and state = 'waiting' order by id limit 1;

-- name: WaitingConversations :many
select distinct channel_id, conversation from channel_messages where state = 'waiting';

-- name: FinishChannelMessage :exec
update channel_messages set state = $2, note = $3, payload = '{}' where id = $1;

-- name: ForgetChannelMessages :exec
delete from channel_messages where state <> 'waiting' and at < now() - interval '30 days';

-- name: ChannelChat :one
select * from channel_chats where channel_id = $1 and conversation = $2;

-- name: SetChannelChat :exec
-- "at" is until when the assistant knows what was written around it.
insert into channel_chats (channel_id, conversation, account_id, thread_id, at) values ($1, $2, $3, $4, $5)
on conflict (channel_id, conversation) do update set account_id = excluded.account_id, thread_id = excluded.thread_id, at = excluded.at;

-- name: EndChannelChat :exec
delete from channel_chats where channel_id = $1 and conversation = $2;

-- name: SetChannelSecret :exec
update channels set secret = $2 where id = $1;

-- name: SetChannelPerson :exec
insert into channel_people (channel_id, user_id, place) values ($1, $2, $3) on conflict (channel_id, user_id) do update set place = excluded.place;

-- name: ChannelPerson :one
select p.place, sqlc.embed(c) from channel_people p join channels c on c.id = p.channel_id where p.user_id = $1 order by c.id desc limit 1;

-- name: GoogleChannel :one
select title from channels where kind = 'google' order by id limit 1;

-- name: Notice :one
select exists (select 1 from notices where account_id = $1 and user_id = $2);

-- name: AddNotice :exec
insert into notices (account_id, user_id) values ($1, $2) on conflict do nothing;

-- name: RemoveNotice :exec
delete from notices where account_id = $1 and user_id = $2;

-- name: Notices :many
-- In a team space, only of those who are still in it.
select sqlc.embed(u), n.since from notices n join users u on u.id = n.user_id
where n.account_id = $1 and u.disabled_at is null
  and (n.user_id = n.account_id or exists (select 1 from space_members m where m.space_id = n.account_id and m.user_id = n.user_id));

-- name: SetTold :exec
update environments set told = $2 where user_id = $1;

-- name: AddKey :exec
insert into api_keys (account_id, author_id, name, token_hash) values ($1, $2, $3, $4);

-- name: Keys :many
select k.id, k.name, k.used_at, u.name as author from api_keys k join users u on u.id = k.author_id where k.account_id = $1 order by k.id;

-- name: RemoveKey :one
delete from api_keys where id = $1 and account_id = $2 returning name;

-- name: KeyUsed :one
-- Whoever made the key has to be still allowed there.
-- That it was used is written once a minute at most: otherwise all calls with one key wait for each other.
-- A call that comes while the key is being removed may still pass. Once that is done, none does.
with k as (
  select a.id, a.account_id, a.author_id from api_keys a where a.token_hash = $1 and may_use(a.author_id, a.account_id)
), used as (
  update api_keys t set used_at = now() from k where t.id = k.id and (t.used_at is null or t.used_at < now() - interval '1 minute')
)
select k.account_id, k.author_id from k;

-- name: AddFeedback :one
insert into feedback (user_id, text, context, state) values ($1, $2, $3, $4) returning id;

-- name: AddFeedbackImage :exec
insert into feedback_images (feedback_id, n, type, content) values ($1, $2, $3, $4);

-- name: FeedbackLately :one
select count(*) from feedback where user_id = $1 and at > now() - interval '1 hour';

-- name: Feedback :many
select f.id, f.text, f.at, f.context, f.state, f.url, f.problem, u.name, u.email,
  (select count(*) from feedback_images i where i.feedback_id = f.id)::int as images
from feedback f join users u on u.id = f.user_id where f.done_at is null order by f.id;

-- name: FeedbackImage :one
select type, content from feedback_images where feedback_id = $1 and n = $2;

-- name: FeedbackImages :many
select n, type, content from feedback_images where feedback_id = $1 order by n;

-- name: FeedbackWaiting :one
select count(*) from feedback where done_at is null;

-- name: FeedbackToSend :one
select f.id, f.text, f.at, f.context, f.tries, u.name from feedback f join users u on u.id = f.user_id
where f.state = 'waiting' and f.done_at is null and f.next_at <= now() order by f.next_at, f.id limit 1;

-- name: FeedbackSent :exec
update feedback set state = 'sent', url = $2, problem = '' where id = $1;

-- name: FeedbackNotSent :exec
update feedback set state = $2, problem = $3, tries = tries + 1, next_at = $4 where id = $1 and state = 'waiting';

-- name: SendFeedback :execrows
update feedback set state = 'waiting', tries = 0, problem = '', next_at = now() where id = $1 and done_at is null and state in ('kept', 'failed', 'waiting');

-- name: KeepFeedback :exec
-- No app gets it anymore.
update feedback set state = 'kept', problem = '' where state = 'waiting';

-- name: DropFeedback :exec
delete from feedback where done_at < now() - interval '90 days';

-- name: DeleteFeedbackOf :exec
delete from feedback where user_id = $1;

-- name: FinishFeedback :execrows
update feedback set done_at = now() where id = $1 and done_at is null;

-- name: ItemRole :one
-- The strongest role of a person in an item: own, edit, use, or nothing.
select coalesce((select role from (
  select 'own' as role, 3 as rank from users u where u.id = sqlc.arg(person) and (u.role in ('admin', 'owner')
    or u.role = 'content' and exists (select from catalog_items i where i.id = sqlc.arg(item) and not i.private))
  union all
  select p.role, case p.role when 'own' then 3 when 'edit' then 2 else 1 end from item_people p where p.item_id = sqlc.arg(item)
    and (p.user_id = sqlc.arg(person) or p.group_id in (select m.group_id from group_members m where m.user_id = sqlc.arg(person)))
  union all
  select case when m.editor then 'edit' else 'use' end, case when m.editor then 2 else 1 end
    from catalog_items i join group_members m on m.group_id = i.group_id and m.user_id = sqlc.arg(person) where i.id = sqlc.arg(item) and not i.private
  union all
  select 'use', 1 from catalog_items i where i.id = sqlc.arg(item) and i.group_id is null and not i.private
) roles order by rank desc limit 1), '')::text;

-- name: ItemPeople :many
-- "given": a team's members have it without adding it.
select coalesce(u.email, '')::text as email, coalesce(u.name, g.name)::text as name, coalesce(p.group_id, 0)::bigint as group_id, p.role, p.given
from item_people p left join users u on u.id = p.user_id left join groups g on g.id = p.group_id
where p.item_id = $1 order by p.group_id nulls first, u.email;

-- name: ClearItemPeople :exec
delete from item_people where item_id = $1;

-- name: AddItemPerson :exec
insert into item_people (item_id, user_id, group_id, role, given) values ($1, $2, $3, $4, $5) on conflict do nothing;

-- name: MakePrivate :exec
update catalog_items set private = true, verified = false, everyone = false where id = $1;

-- name: DropOlder :exec
-- What nobody reviewed stays private: whoever looks after the company's items reads their history.
delete from catalog_revisions where item_id = $1 and id <> $2;

-- name: OnlyUse :exec
-- What becomes the company's through a review changes through reviews.
update item_people set role = 'use' where item_id = $1;

-- name: OpenToAll :exec
update catalog_items set private = false, group_id = null where id = $1;

-- name: SetVerified :exec
update catalog_items set verified = $2 where id = $1;

-- name: NeedsVerified :many
-- The company's skills in use among these, kept as they are until this transaction ends.
select i.slug, i.verified from catalog_items i where i.kind = 'skill' and i.slug = any(sqlc.arg(needs)::text[]) and i.group_id is null and not i.private and i.current_revision is not null for share;

-- name: VerifiedWith :many
-- Verified items that need this skill.
select i.slug from catalog_items i join catalog_revisions r on r.id = i.current_revision where i.verified and sqlc.arg(slug)::text = any(r.needs) order by i.slug;

-- name: LetAuthorEdit :exec
-- Of what is published now, so that they can go on without a review.
insert into item_people (item_id, user_id, role) select i.id, r.author_id, 'edit' from catalog_items i join catalog_revisions r on r.id = i.current_revision where i.id = $1
on conflict (item_id, user_id, group_id) do update set role = 'edit' where item_people.role = 'use';

-- name: OnlyTheirs :one
-- Whether nobody ever published it and only this person wrote it.
select not exists (select from catalog_revisions r where r.item_id = $1 and (r.state = 'published' or r.author_id <> $2));

-- name: SetIcon :exec
update catalog_items set icon = $2, topic = $3 where id = $1;

-- name: WithoutIcon :many
-- The skills and automations in use for which no icon or no topic was chosen yet.
select i.id, r.title, r.description, r.author_id from catalog_items i join catalog_revisions r on r.id = i.current_revision
where (i.topic = '' or i.icon = '' and coalesce(r.settings->>'icon', '') = '') and i.kind in ('skill', 'routine') order by i.id;

-- name: LoseItem :exec
-- Whoever may no longer see it no longer has it.
delete from installs n where n.item_id = $1 and exists (select from catalog_items i where i.id = n.item_id and i.private)
  and not exists (select from item_people p where p.item_id = n.item_id
    and (p.user_id = n.user_id or p.group_id in (select m.group_id from group_members m where m.user_id = n.user_id)));

-- name: DeleteItem :exec
delete from catalog_items where id = $1 and private;

-- name: Main :one
select main from environments where user_id = $1;

-- name: SetMain :exec
insert into environments (user_id, main) values ($1, $2) on conflict (user_id) do update set main = excluded.main;

-- name: AddJob :exec
insert into bot_jobs (account_id, item_id, revision, main, chat) values ($1, $2, $3, $4, $5);

-- name: LastJob :one
select * from bot_jobs where account_id = $1 and item_id = $2 and main = $3 order by id desc limit 1;

-- name: BotsAsked :many
select distinct on (j.chat) j.chat, i.slug from bot_jobs j join catalog_items i on i.id = j.item_id where j.account_id = $1 order by j.chat, j.id desc;

-- name: JobsLately :one
select count(*) from bot_jobs where account_id = $1 and at > now() - interval '10 minutes';

-- name: AppsOf :one
select apps from environments where user_id = $1;

-- name: SetApps :exec
insert into environments (user_id, apps) values ($1, $2) on conflict (user_id) do update set apps = excluded.apps;

-- name: AccountByApps :one
select u.* from users u join environments e on e.user_id = u.id where e.apps = $1 and e.apps <> '' and u.disabled_at is null;

-- name: Teams :many
-- For everyone who shares something: only names and sizes.
select g.id, g.name, count(u.id) as people from groups g
left join group_members m on m.group_id = g.id left join users u on u.id = m.user_id and u.disabled_at is null
group by g.id order by g.name;

-- name: DueForRecords :execrows
-- Whether it is time to read the company's records again. Only one request gets a yes.
update users set recorded_at = now() where id = $1 and recorded_at < now() - interval '12 hours';

-- name: AddComputer :exec
insert into computers (user_id, session_hash, name, pass_hash, key_hash) values ($1, $2, $3, $4, sqlc.narg(key_hash));

-- name: Computers :many
-- With what the session that asks knows them by.
select c.id, c.name, c.created_at, c.used_at, coalesce(c.session_hash = sqlc.arg(session), false)::bool as this,
  (c.key_hash is not null)::bool as ready, c.remote, c.environment, coalesce(a.own, '') as address
from live_computers c left join computer_addresses a on a.computer_id = c.id and a.session_hash = sqlc.arg(session)
where c.user_id = sqlc.arg(user_id) order by c.id;

-- name: Computer :one
select * from live_computers where id = $1 and user_id = $2;

-- name: ComputerOf :one
select * from live_computers where session_hash = $1;

-- name: ComputerWithKey :one
-- Asking counts as using it.
update computers set used_at = now() where id = (select l.id from live_computers l where l.key_hash = $1) returning *;

-- name: ComputerUsed :one
-- Written once a minute at most, like a key.
with c as (
  select l.id, l.user_id from live_computers l where l.pass_hash = $1
), used as (
  update computers t set used_at = now() from c where t.id = c.id and (t.used_at is null or t.used_at < now() - interval '1 minute')
)
select c.user_id from c;

-- name: LockComputer :one
-- Its session as it is now. Nothing if it was signed out meanwhile.
select session_hash from computers where id = $1 for update;

-- name: SetComputerSession :exec
update computers set session_hash = $2 where id = $1;

-- name: SetComputerEnvironment :exec
update computers set environment = $2 where id = $1;

-- name: RenameComputer :exec
update computers set name = $2 where id = $1;

-- name: AllowComputer :exec
update computers set remote = true where id = $1;

-- name: CloseComputer :exec
-- Those that reached it need a new address if it is opened again.
with gone as (delete from computer_addresses a where a.computer_id = $1) update computers p set remote = false where p.id = $1;

-- name: DeleteComputer :exec
with gone as (delete from sessions s where s.token_hash = (select c.session_hash from computers c where c.id = $1)) delete from computers p where p.id = $1;

-- name: DeleteOldComputers :exec
delete from computers c where not exists (select from live_computers l where l.id = c.id);

-- name: ComputerAddress :one
insert into computer_addresses (own, computer_id, session_hash) values ($1, $2, $3)
on conflict (computer_id, session_hash) do update set own = computer_addresses.own returning own;

-- name: ComputerAt :one
-- Everything is asked again each time: the session, the person, the computer and the company.
select c.id from computer_addresses a join live_computers c on c.id = a.computer_id join sessions s on s.token_hash = a.session_hash
where a.own = $1 and c.remote and s.user_id = c.user_id and s.expires_at > now()
  and not exists (select from settings where key = 'own-computers' and value = 'false');

-- name: PublishApp :one
-- Its link opens the new version only once that one has started.
insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last)
values ($1, $2, $2, 'app', $3, $4, '', 'private', '{}', 0, 1)
on conflict (account_id, kind, source) do update set last = shares.last + 1
returning id, last;

-- name: ShareProgram :one
-- With the version that works, not before: the earlier one may not be for the people added now.
update shares set title = case when sqlc.arg(title)::text = source then title else sqlc.arg(title) end,
  access = case when access = 'private' then sqlc.arg(access)::text else access end,
  people = case when access in ('private', 'people') then array(select distinct unnest(people || sqlc.arg(people)::text[])) else people end
where id = sqlc.arg(id) returning access;

-- name: LockPrograms :exec
lock table programs in share row exclusive mode;

-- name: LockAlwaysOn :exec
-- Before anything else in what changes which apps are always on. Several at once would all count the same free place as theirs.
select pg_advisory_xact_lock(4);

-- name: AddProgram :exec
insert into programs (id, share_id) select n, sqlc.arg(share_id)::text from generate_series(1, sqlc.arg(last)::bigint) n
where n not in (select id from programs) and not exists (select 1 from programs where share_id = sqlc.arg(share_id)) order by n limit 1;

-- name: Program :one
select sqlc.embed(p), s.title, s.version, s.access, s.account_id, u.email as owner_email, u.name as owner, u.role as owner_role, (u.disabled_at is not null)::bool as gone
from programs p join shares s on s.id = p.share_id join users u on u.id = s.account_id
where p.id = sqlc.narg(id) or p.share_id = sqlc.narg(share_id);

-- name: Programs :many
select sqlc.embed(p), s.title, s.version, s.access, s.account_id, u.email as owner_email, u.name as owner, u.role as owner_role, (u.disabled_at is not null)::bool as gone
from programs p join shares s on s.id = p.share_id join users u on u.id = s.account_id order by s.title, p.id;

-- name: ProgramNamed :one
select p.id from programs p join shares s on s.id = p.share_id where s.account_id = $1 and s.source = $2;

-- name: ProgramsOf :many
select p.* from programs p join shares s on s.id = p.share_id where s.account_id = $1;

-- name: SetManifest :exec
update programs set manifest = $2, note = '' where id = $1;

-- name: AllowProgram :exec
update programs set allowed = $2, note = case when "off" then note else '' end where id = $1;

-- name: NoPlaceAlwaysOn :exec
update programs set allowed = $2, note = 'Too many apps are always on, so this one is not.' where id = $1;

-- name: SetProgramOff :exec
update programs set "off" = $2, note = $3 where id = $1;

-- name: ProgramSpent :one
select coalesce(sum(usd), 0)::float8 from usage where program_id = $1 and at >= date_trunc('day', now());

-- name: GiveProgram :exec
-- The new owner decides again what it may reach.
with given as (update programs set allowed = '{}' where programs.id = sqlc.arg(id) returning share_id)
update shares s set account_id = sqlc.arg(account_id), author_id = sqlc.arg(account_id),
  source = case when exists (select 1 from shares o where o.account_id = sqlc.arg(account_id) and o.kind = 'app' and o.source = s.source and o.id <> s.id) then s.source || '-' || left(s.id, 6) else s.source end
from given where s.id = given.share_id;

-- name: SetConnectorHosts :exec
update connectors set hosts = $2 where id = $1;

-- name: SetTool :exec
insert into tools (connector_id, command, settings, description, body, files) values ($1, $2, $3, $4, $5, $6)
on conflict (connector_id) do update set settings = excluded.settings, description = excluded.description, body = excluded.body, files = excluded.files, updated_at = now();

-- name: Tool :one
select * from tools where connector_id = $1;

-- name: ToolsHere :many
-- Those that run on this server's processor.
select sqlc.embed(t), b.hash from tools t join connectors c on c.id = t.connector_id join tool_builds b on b.connector_id = coalesce(c.part_of, c.id) where b.arch in ('', sqlc.arg(arch)::text);

-- name: ClearToolBuilds :exec
delete from tool_builds where connector_id = $1;

-- name: AddToolBuild :exec
insert into tool_builds (connector_id, arch, hash, content) values ($1, $2, $3, $4);

-- name: ToolBuild :one
select content from tool_builds where hash = $1 limit 1;

-- name: ToolHashes :many
select hash from tool_builds;

-- name: SetToolSource :exec
update tools set source = $2, source_key = $3, source_etag = $4, source_hash = $5, checked_at = now(), trouble = '' where connector_id = $1;

-- name: SetToolTrouble :exec
update tools set checked_at = now(), trouble = $2 where connector_id = $1;

-- name: ToolsToCheck :many
select connector_id from tools where source <> '' and checked_at < now() - interval '1 hour' order by checked_at;

-- name: ToolParts :many
-- A program and its other environments, itself first.
select sqlc.embed(c), sqlc.embed(t) from connectors c join tools t on t.connector_id = c.id
where c.id = $1 or c.part_of = $1 order by c.part_of nulls first, c.id;

-- name: NotesFor :many
-- What an account may see: the company's, and those of the teams it is in now.
select n.id, n.group_id, n.text, n.meaning, n.meaning_by, n.author_id, n.said_at, n.kept_at, coalesce(l.name, nullif(u.name, ''), u.email)::text as author, u.role, n.listened_id, n.source, n.against,
  coalesce((select string_agg(b.text, E'\n' order by b.id) from notes b where b.replaced_by = n.id), '')::text as before
from notes n join users u on u.id = n.author_id left join listened l on l.id = n.listened_id
where n.ended_at is null and (n.group_id is null or n.group_id in (select m.group_id from group_members m where m.user_id = $1))
order by n.said_at desc, n.id desc;

-- name: NoteFor :one
-- Also one that was deleted, so that it can come back.
select n.* from notes n
where n.id = $1 and (n.group_id is null or n.group_id in (select m.group_id from group_members m where m.user_id = $2));

-- name: NotesLately :one
select count(*) from notes where author_id = $1 and listened_id is null and created_at > now() - interval '1 hour';

-- name: AddNote :one
insert into notes (group_id, text, author_id, by_assistant) values ($1, $2, $3, $4) returning id;

-- name: AddHeardNote :one
insert into notes (text, author_id, listened_id, source, until, said_at) values ($1, $2, $3, $4, $5, $6) returning id;

-- name: SetMeaning :exec
update notes set meaning = $2, meaning_by = $3 where id = $1;

-- name: EndNotes :execrows
update notes set ended_at = now(), replaced_by = sqlc.narg(replaced_by) where id = any(sqlc.arg(ids)::bigint[]) and ended_at is null;

-- name: ReviveNote :execrows
update notes set ended_at = null, until = null where id = $1 and ended_at is not null and replaced_by is null;

-- name: ReviveReplaced :execrows
update notes set ended_at = null, replaced_by = null, until = null where replaced_by = $1;

-- name: ForgetNotes :exec
delete from notes where ended_at < now() - interval '30 days';

-- name: KeepRival :exec
-- Of two that contradict each other, who takes one away chooses the other.
update notes set kept_at = now() where ended_at is null and (against = sqlc.arg(gone)::bigint or id = (select o.against from notes o where o.id = sqlc.arg(gone)));

-- name: Contradicts :exec
update notes set against = $2 where id = $1;

-- name: EndPastNotes :exec
update notes set ended_at = now() where until < sqlc.arg(today)::date and ended_at is null;

-- name: NotesFound :exec
update notes set found_at = now() where id = any(sqlc.arg(ids)::bigint[]);

-- name: Listened :many
select l.*, coalesce(nullif(u.name, ''), u.email)::text as reader,
  (select count(*) from notes n where n.listened_id = l.id and n.ended_at is null) as notes,
  coalesce((select sum(r.messages) from readings r where r.listened_id = l.id and r.at > now() - interval '30 days'), 0)::bigint as messages,
  coalesce((select sum(r.usd) from readings r where r.listened_id = l.id and r.at > now() - interval '30 days'), 0)::float8 as usd
from listened l join users u on u.id = l.reader_id order by lower(l.name);

-- name: Listen :exec
-- One that was off for long starts again with what is recent.
insert into listened (place, name, reader_id, read_to) values ($1, $2, $3, sqlc.arg(since))
on conflict (place) do update set name = excluded.name, reader_id = excluded.reader_id, active = true, trouble = '', tried_at = 'epoch', read_at = 'epoch',
  read_to = greatest(listened.read_to, excluded.read_to);

-- name: StopListening :execrows
update listened set active = false where place = $1;

-- name: ListenedNow :one
select active from listened where id = $1 for share;

-- name: ReadTo :exec
update listened set read_to = $2 where id = $1;

-- name: TriedListening :exec
update listened set tried_at = now(), trouble = $2, read_at = case when $2 = '' then now() else read_at end where id = $1;

-- name: AddReading :exec
insert into readings (listened_id, messages, usd) values ($1, $2, $3);

-- name: LooseNotes :many
-- The company's that nobody wrote by hand. Without those of an open contradiction: which one goes is for a person to say.
select n.id, n.text, greatest(n.said_at, n.kept_at)::timestamptz as said_at, n.found_at from notes n
where n.ended_at is null and n.group_id is null and (n.listened_id is not null or n.by_assistant)
  and not exists (select 1 from notes o where o.ended_at is null and (o.id = n.against or o.against = n.id)) order by n.id;

-- name: EndHeardNotes :exec
update notes set ended_at = now() where listened_id = $1 and ended_at is null;

-- name: RemovedNotes :many
-- Of the same, those that were taken away and did not give way to another.
select n.id, n.text, n.ended_at, coalesce(l.name, nullif(u.name, ''), u.email)::text as name
from notes n join users u on u.id = n.author_id left join listened l on l.id = n.listened_id
where n.ended_at is not null and n.replaced_by is null and n.group_id is null and (n.listened_id is not null or n.by_assistant) order by n.ended_at desc, n.id desc limit 200;

-- name: LockNotes :exec
-- Until the transaction ends. In its own statement, so that what is read next is what the one before left.
select pg_advisory_xact_lock(18, coalesce(sqlc.narg(group_id)::bigint, 0)::int);

-- name: HoldMarket :exec
-- Whether people publish without a review stays as it is until the transaction ends.
select pg_advisory_xact_lock_shared(19);

-- name: LockMarket :exec
select pg_advisory_xact_lock(19);

-- name: InTeam :one
select (sqlc.narg(group_id)::bigint is null or exists (
  select 1 from group_members m where m.group_id = sqlc.narg(group_id) and m.user_id = sqlc.arg(user_id)))::bool;

-- name: ConnectorSecret :one
-- It stays as it is until the end of the transaction.
select secret from connectors where id = $1 for share;

-- name: SetFamily :exec
-- Of a program and its other environments.
update connectors set family = $2 where id = $1 or part_of = $1;

-- name: DisconnectAll :exec
delete from connections where connector_id = $1;

-- name: Servers :many
-- Who is on their way counts where they go.
with placed as (select e.user_id, coalesce(m.to_server, e.server_id) as server_id from environments e
  left join moves m on m.user_id = e.user_id and m.moved_at is null and m.problem is null where e.server_id is not null)
select s.*, (select count(*) from placed p where p.server_id = s.id) as people,
  (select count(*) from placed p join power_users u on u.user_id = p.user_id where p.server_id = s.id) as powerful
from servers s order by s.id;

-- name: CreateServer :one
insert into servers (name, group_id) values ($1, $2) returning id;

-- name: ChangeServer :execrows
update servers set name = $2, group_id = $3, paused = $4 where id = $1;

-- name: DeleteServer :execrows
delete from servers where id = $1 and id <> 1;

-- name: GiveServerCode :execrows
update servers set code = $2, code_until = now() + interval '10 minutes' where id = $1 and id <> 1;

-- name: RedeemServerCode :one
update servers set token = $2, code = null, code_until = null where code = $1 and code_until > now() returning id;

-- name: ServerByToken :one
select id from servers where token = $1;

-- name: Placed :many
select user_id, server_id::bigint as server_id from environments where server_id is not null;

-- name: PlaceEnvironment :one
insert into environments (user_id, server_id) values ($1, $2)
on conflict (user_id) do update set server_id = coalesce(environments.server_id, excluded.server_id)
returning server_id::bigint;

-- name: StartMove :one
insert into moves (user_id, from_server, to_server) values ($1, $2, $3) returning id;

-- name: EndMove :execrows
-- What was kept where they go now is gone. If that server was removed meanwhile, they did not go.
with done as (update moves set moved_at = case when sqlc.arg(keep)::bool then 'infinity' else now() end where moves.id = sqlc.arg(id) and problem is null and to_server is not null returning user_id, to_server),
  back as (update moves m set tidy = true from done where m.user_id = done.user_id and m.from_server = done.to_server and m.moved_at is not null)
update environments set server_id = done.to_server from done where environments.user_id = done.user_id;

-- name: FailMove :exec
update moves set problem = $2 where id = $1;

-- name: CutMoves :exec
update moves set problem = 'Maloka was restarted. Try again.' where moved_at is null and problem is null;

-- name: MovesToTidy :many
select * from moves where not tidy and (problem is not null or moved_at < now() - interval '7 days') order by id;

-- name: KeepsFiles :one
select exists (select 1 from moves where user_id = $1 and from_server = $2 and moved_at = 'infinity' and not tidy);

-- name: KeepOldFiles :exec
-- They are not in any copy, so they stay until the account is deleted: those of every server where someone was.
update moves set moved_at = 'infinity' where user_id = $1 and moved_at is not null and not tidy;

-- name: TidyMove :exec
-- Not one that was kept for good since it was read.
update moves set tidy = true where id = $1 and moved_at is distinct from 'infinity';

-- name: PeopleOn :many
select user_id from environments where server_id = $1 order by user_id;

-- name: PauseServer :exec
update servers set paused = true where id = $1;

-- name: ForgetOldFiles :exec
update moves set moved_at = 'epoch' where user_id = $1 and moved_at is not null and not tidy;

-- name: AutomationCopies :many
-- "newer": the item says something else since, and not because this one was shared and still waits for a review. When it runs is each person's own.
select c.task_id as task, c.item_id as item, c.shared, (coalesce(c.said <> md5(r.body || E'\n' || array_to_string(r.needs, ' ')), false) and not (c.shared and exists (
    select from catalog_revisions w where w.item_id = i.id and w.state = 'proposed' and c.said = md5(w.body || E'\n' || array_to_string(w.needs, ' ')))))::bool as newer
from automation_copies c join catalog_items i on i.id = c.item_id left join catalog_revisions r on r.id = i.current_revision where c.user_id = $1;

-- name: CopyAutomation :execrows
insert into automation_copies (user_id, task_id, item_id, shared, said)
select sqlc.arg(account)::bigint, sqlc.arg(task)::text, r.item_id, sqlc.arg(shared)::boolean, md5(r.body || E'\n' || array_to_string(r.needs, ' '))
from catalog_revisions r where r.id = sqlc.arg(revision) and r.item_id = sqlc.arg(item)
on conflict (user_id, task_id) do update set shared = excluded.shared or automation_copies.shared and automation_copies.item_id = excluded.item_id,
  item_id = excluded.item_id, said = excluded.said;

-- name: CopiedTasks :many
select task_id from automation_copies where user_id = $1;

-- name: ForgetAutomations :exec
delete from automation_copies where user_id = $1 and task_id = any(sqlc.arg(tasks)::text[]);

-- name: LockTeamFiles :exec
-- Until the transaction ends, so that two who save at once do not go over the space together.
select pg_advisory_xact_lock(34, sqlc.arg(group_id)::bigint::int);

-- name: TeamFiles :many
select f.id, f.path, f.size, f.created_at, f.by_assistant, coalesce(nullif(u.name, ''), u.email)::text as author,
  coalesce((select b.id from team_files b where b.replaced_by = f.id order by b.id desc limit 1), 0)::bigint as before
from team_files f join users u on u.id = f.author_id where f.group_id = $1 and f.ended_at is null order by f.path;

-- name: TeamFilesFor :many
-- Those of all teams that a person is in.
select f.id, f.group_id, f.path from team_files f join group_members m on m.group_id = f.group_id
where m.user_id = $1 and f.ended_at is null order by f.id;

-- name: TeamFile :one
select id, content from team_files where group_id = $1 and path = $2 and ended_at is null;

-- name: TeamFileContent :one
select content from team_files where id = $1;

-- name: EndedTeamFile :one
select id, path, size, replaced_by from team_files where id = $1 and group_id = $2 and ended_at is not null;

-- name: AddTeamFile :one
insert into team_files (group_id, path, content, size, author_id, by_assistant) values ($1, $2, $3, $4, $5, $6) returning id;

-- name: EndTeamFile :execrows
update team_files set ended_at = now(), replaced_by = null where id = $1 and group_id = $2 and ended_at is null;

-- name: TeamFileGaveWay :exec
update team_files set replaced_by = sqlc.arg(by)::bigint where id = $1;

-- name: BringTeamFileBack :exec
update team_files set ended_at = null, replaced_by = null where id = $1;

-- name: ForgetTeamFiles :exec
-- Earlier versions of a file but the last, and what ended long ago. That it ended when we saw it is looked at again after
-- waiting for someone who has the row: one brought back meanwhile stays, also if it was deleted again.
delete from team_files t using (
  select id, ended_at, row_number() over (partition by group_id, path order by ended_at desc, id desc) as nth
    from team_files where ended_at is not null) f
where t.id = f.id and t.ended_at = f.ended_at and (f.nth > 1 or f.ended_at < now() - interval '30 days');

-- name: LiveTeamFiles :many
select id from team_files where ended_at is null;

-- name: TeamIDs :many
select user_id from group_members where group_id = $1;

-- name: TeamRepos :many
select * from team_repos where group_id = $1 order by url;

-- name: ReposFor :many
select r.url, r.decisions, g.name as team from team_repos r join groups g on g.id = r.group_id join group_members m on m.group_id = g.id
where m.user_id = $1
union all
select r.url, false, '' from project_repos r join projects p on p.account_id = r.account_id and p.id = r.project_id
where r.account_id = $1 and not p.archived
order by team desc, url;

-- name: AddTeamRepo :execrows
insert into team_repos (group_id, url) values ($1, $2) on conflict do nothing;

-- name: RemoveTeamRepo :one
delete from team_repos where id = $1 and group_id = $2 returning url;

-- name: NoTeamDecisions :exec
update team_repos set decisions = false where group_id = $1 and decisions;

-- name: TeamDecisions :one
update team_repos set decisions = true where id = $1 and group_id = $2 returning url;

-- name: Projects :many
select p.*, coalesce((select array_agg(r.url order by r.url) from project_repos r where r.account_id = p.account_id and r.project_id = p.id), '{}')::text[] as repos
from projects p where p.account_id = $1;

-- name: Project :one
-- T3 Code may have one that we know nothing of yet.
select coalesce(p.goal, '')::text as goal, coalesce(p.paused, '{}')::text[] as paused,
  coalesce((select array_agg(r.url order by r.url) from project_repos r where r.account_id = p.account_id and r.project_id = p.id), '{}')::text[] as repos
from (select 1) one left join projects p on p.account_id = $1 and p.id = $2;

-- name: SaveProject :exec
insert into projects (account_id, id, goal) values ($1, $2, $3) on conflict (account_id, id) do update set goal = excluded.goal;

-- name: SaveComputerProject :execrows
-- One in the cloud stays there.
insert into projects (account_id, id, goal, environment, folder) values ($1, $2, $3, $4, $5)
on conflict (account_id, id) do update set goal = excluded.goal, folder = excluded.folder where projects.environment = excluded.environment;

-- name: ForgetComputerProject :exec
delete from projects where account_id = $1 and id = $2 and environment <> '';

-- name: GoalsOnComputer :many
select folder, goal from projects where account_id = $1 and environment = $2 and environment <> '' and goal <> '' order by folder;

-- name: SetArchived :exec
insert into projects (account_id, id, archived, paused) values ($1, $2, $3, $4)
on conflict (account_id, id) do update set archived = excluded.archived, paused = excluded.paused;

-- name: DropProjectRepos :exec
delete from project_repos where account_id = $1 and project_id = $2;

-- name: AddProjectRepos :exec
insert into project_repos (account_id, project_id, url) select $1, $2, unnest(sqlc.arg(urls)::text[]) on conflict do nothing;

-- name: ForgetProject :exec
delete from projects where account_id = $1 and id = $2;
