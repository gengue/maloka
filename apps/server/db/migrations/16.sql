-- content: looks after what every assistant knows, the bots and the skills. owner: also names administrators and deletes data.
-- OWNER_EMAILS says who the first owners are. Whoever runs one team is said in group_members.editor.
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('member', 'content', 'admin', 'owner'));
