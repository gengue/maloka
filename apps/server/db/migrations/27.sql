-- A note counts from when it was said, not from when it was read, and what somebody chose or wrote is told apart from what came by itself.
alter table notes
  add said_at timestamptz not null default now(), -- when the message was written, or the note saved
  add kept_at timestamptz,                        -- when somebody chose it over one that contradicted it
  add by_assistant boolean not null default false; -- an assistant saved it. Of those from before nobody knows, so they count as written by a person
update notes set said_at = created_at;
-- The choices already made, the last one of each. A rival that was gone because its time was over is no choice.
update notes n set kept_at = (
  select max(o.ended_at) from notes o
  where o.replaced_by is null and (o.until is null or o.ended_at::date <= o.until) and (n.against = o.id or o.against = n.id)
) where n.ended_at is null;
