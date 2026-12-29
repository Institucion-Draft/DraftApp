-- 0187: 3 avatares no-Pokémon nuevos (kind 'festive'): Tocomon, Portgas e Iroh.
--
-- Convención de los no-Pokémon (0181): kind 'festive', storage_path 'default-avatars/festive-avatars/<slug>.png'
-- (el primer segmento es el bucket; el objeto va en la carpeta festive-avatars/), sin shiny, sin tipo, sin generación,
-- activos. Subir los PNG ANTES (o después; la fila sola no rompe nada, pero la imagen no se vería) a:
--     bucket default-avatars  ->  festive-avatars/tocomon.png
--                                 festive-avatars/portgas.png
--                                 festive-avatars/iroh.png
-- Idempotente: on conflict (storage_path) do nothing. Requiere la 0181.
-- Rollback: delete from public.default_avatars where storage_path in
--   ('default-avatars/festive-avatars/tocomon.png', 'default-avatars/festive-avatars/portgas.png', 'default-avatars/festive-avatars/iroh.png');
--   (si algún usuario ya lo tiene como avatar, soltarlo antes).

begin;

insert into public.default_avatars (name, storage_path, storage_path_shiny, pokemon_type, generation, unown_form, kind, is_active)
select v.name, 'default-avatars/festive-avatars/' || v.slug || '.png', null, null, null, null, 'festive', true
from (values ('Tocomon', 'tocomon'), ('Portgas', 'portgas'), ('Iroh', 'iroh')) as v(name, slug)
on conflict (storage_path) do nothing;

commit;
