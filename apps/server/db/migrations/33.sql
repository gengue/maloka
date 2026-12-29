-- Which model gave each note its numbers: those of another one cannot be compared.
alter table notes add column meaning_by text not null default 'qwen/qwen3-embedding-8b';
