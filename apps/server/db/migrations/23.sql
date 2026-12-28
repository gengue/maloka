-- What it looks like, chosen by a model when its author chose nothing. An author's own is in the revision's settings.
alter table catalog_items add icon text not null default '';
-- Whether someone who looks after the company's bots and skills has seen what is published. Only for what is the whole company's.
alter table catalog_items add verified boolean not null default false;
update catalog_items i set verified = true where i.group_id is null and not i.private and i.kind <> 'context'
  and exists (select from catalog_revisions r where r.item_id = i.id and r.state = 'published');
