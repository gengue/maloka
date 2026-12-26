-- What it is for, in the words people read, and what it was set up with: those of one family share a sign-in.
alter table connectors add about text not null default '', add family text not null default '';
