-- Whether a person's assistant has a screen, for programs that are not made for the terminal. An administrator turns it on.
alter table environments add screen boolean not null default false;
