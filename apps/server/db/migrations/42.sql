-- Bots are characters now, kept as face:animal:color:what it wears. Each that there is gets one, different from the
-- others while there are enough, in its natural colors, and wears what goes with its work. The colors of before were
-- of other drawings. Pictures of their own stay, and take no character from the others.
with drawn as (
  select r.id, r.item_id from catalog_revisions r join catalog_items i on i.id = r.item_id
  where i.kind = 'bot' and coalesce(r.settings->>'icon', '') not like 'data:%'
), faces as (
  select item_id, 'face:' || (array['colibri', 'tucan', 'guacamaya', 'condor', 'oso', 'titi', 'rana', 'jaguar', 'perezoso', 'chiguiro', 'delfin', 'iguana', 'ballena', 'frailejon'])
    [(row_number() over (order by item_id) * 5) % 14 + 1] || ':natural:auto' as face
  from (select distinct item_id from drawn) items
)
update catalog_revisions r set settings = jsonb_set(r.settings, '{icon}', to_jsonb(f.face))
from drawn d join faces f using (item_id) where r.id = d.id;
