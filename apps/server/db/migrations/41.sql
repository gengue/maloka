-- What a person has behind their chats: a scene by its name, or a photo of their own by "photo:" and its hash. Without a row: nothing.
create table backgrounds (
  user_id bigint primary key references users on delete cascade,
  name text not null,
  photo bytea
);
