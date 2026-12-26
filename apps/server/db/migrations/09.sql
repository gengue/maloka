-- The part of the address where T3 Code's own apps reach an account's environment. Empty: they cannot.
alter table environments add apps text not null default '';
create unique index on environments (apps) where apps <> '';

-- Teams that the company's own records say. The rest are given by hand.
alter table group_members add recorded boolean not null default false;
alter table users add recorded_at timestamptz not null default 'epoch';
-- Whether a team's members have the item without adding it themselves.
alter table item_people add given boolean not null default false;
