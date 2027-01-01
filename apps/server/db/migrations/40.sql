-- A project can be in a folder of one of the person's own computers. Only their page reaches that one.
alter table projects
  add column environment text not null default '', -- T3 Code's name for the computer. Empty: in the company's cloud
  add column folder text not null default '';
