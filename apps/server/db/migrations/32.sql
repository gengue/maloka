-- Work that starts when an email arrives. It is a hook that nobody calls: the server looks in the account's own Gmail.
alter table hooks
  alter address drop not null,
  alter secret drop not null,
  -- Which emails: {"from": "addresses and domains", "subject": "words"}. Null: other systems call it.
  add mail jsonb,
  add paused boolean not null default false,
  -- Turned on, or changed to other emails. What arrived before is never worked on.
  add since timestamptz not null default now(),
  -- What arrived before is written down already.
  add read_to timestamptz not null default now(),
  -- Why it does not work now, for the person.
  add trouble text not null default '',
  add check ((mail is null) = (address is not null) and (mail is null) = (secret is not null));
