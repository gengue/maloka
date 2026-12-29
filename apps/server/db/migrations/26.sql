-- Feedback with where it was written, pictures, and an app that passes it on to the company's issue tracker.
alter table feedback
  add column context jsonb not null default '{}',
  add column state text not null default 'kept' check (state in ('kept', 'waiting', 'sent', 'failed')),
  add column tries int not null default 0,
  add column next_at timestamptz not null default now(),
  add column url text not null default '', -- of the issue
  add column problem text not null default ''; -- why the last try failed
create index on feedback (next_at) where state = 'waiting';
create table feedback_images (
  feedback_id bigint not null references feedback on delete cascade,
  n int not null,
  type text not null,
  content bytea not null,
  primary key (feedback_id, n)
);
