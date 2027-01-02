-- What a person has behind their chats: the name of a scene, or "photo:" and the hash of their own picture. Empty: nothing.
alter table users add background text not null default '';
-- Apart, because users are read all the time.
create table background_photos (
  user_id bigint primary key references users on delete cascade,
  content bytea not null
);
