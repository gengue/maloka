-- T3 Code keeps what each bot was asked and brings the answer back. Here is only which chat a bot has, and how many jobs there were.
alter table bot_jobs drop column first, drop column text, drop column state;
