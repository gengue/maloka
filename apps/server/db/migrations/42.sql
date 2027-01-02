-- Bots are characters now, kept as face:animal:color:what it wears. Each that there is gets one, different from the
-- others while there are enough, and wears what goes with its work. Pictures of their own stay.
with faces as (
  select i.id, 'face:' || (array['colibri', 'tucan', 'guacamaya', 'condor', 'oso', 'titi', 'rana', 'jaguar', 'perezoso', 'chiguiro', 'delfin', 'iguana', 'ballena', 'frailejon'])
    [(row_number() over (order by i.id) * 5) % 14 + 1] || ':natural:auto' as face
  from catalog_items i where i.kind = 'bot'
)
update catalog_revisions r set settings = jsonb_set(r.settings, '{icon}', to_jsonb(f.face))
from faces f where r.item_id = f.id and coalesce(r.settings->>'icon', '') not like 'data:%';
