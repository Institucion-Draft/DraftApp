-- Vista previa del backfill de la 0177 (Pokémon identitario por grupo). SOLO LEE: no escribe nada. Correr ANTES de aplicar la migración.
-- Pegar en el SQL Editor de Supabase; cada bloque es una consulta independiente (ejecutar de a una o seleccionar y correr).
-- No depende de objetos de la 0177, así que se puede correr antes de aplicarla.
--
-- Qué hará el backfill: cada miembro hereda su users.default_avatar_id. Si dos miembros del mismo grupo tienen el mismo, se queda el de menor
-- workspace_members.joined_at (desempate por user_id); al otro se le sortea uno entre los libres (el resultado del sorteo es aleatorio, por eso acá
-- solo se ve QUIÉN se re-sortea). Los miembros sin Pokémon de cuenta también se sortean.

-- 0) CONTEO REAL DEL POOL (Gen 1-2) EN PRODUCCIÓN: confirmar antes de aplicar (se esperan unos 251).
select count(*) as pool_gen1_2,
       count(*) filter (where unown_form = 'a') as forma_unown_a
from public.default_avatars
where is_active and coalesce(generation, 1) <= 2 and (unown_form is null or unown_form = 'a');

-- 1) Resumen general.
with m as (
  select wm.workspace_id, wm.user_id, wm.joined_at, u.default_avatar_id,
         row_number() over (partition by wm.workspace_id, u.default_avatar_id order by wm.joined_at, wm.user_id) as rn
  from public.workspace_members wm
  join public.users u on u.id = wm.user_id
)
select count(*) as miembros,
       count(distinct workspace_id) as grupos,
       count(*) filter (where default_avatar_id is null) as sin_pokemon_de_cuenta,
       count(*) filter (where default_avatar_id is not null and rn = 1) as heredan,
       count(*) filter (where default_avatar_id is not null and rn > 1) as se_resortean_por_colision,
       count(*) filter (where default_avatar_id is null) + count(*) filter (where default_avatar_id is not null and rn > 1) as total_a_sortear
from m;

-- 2) Colisiones por grupo: quién se queda y a quién se re-sortea (los 'RE-SORTEA' son los que cambian de Pokémon).
with m as (
  select wm.workspace_id, wm.user_id, wm.joined_at, u.default_avatar_id,
         row_number() over (partition by wm.workspace_id, u.default_avatar_id order by wm.joined_at, wm.user_id) as rn,
         count(*) over (partition by wm.workspace_id, u.default_avatar_id) as n_igual
  from public.workspace_members wm
  join public.users u on u.id = wm.user_id
  where u.default_avatar_id is not null
)
select w.name as grupo,
       da.name as pokemon,
       u.username,
       m.joined_at,
       case when m.rn = 1 then 'SE QUEDA' else 'RE-SORTEA' end as accion
from m
join public.workspaces w on w.id = m.workspace_id
join public.default_avatars da on da.id = m.default_avatar_id
join public.users u on u.id = m.user_id
where m.n_igual > 1
order by w.name, da.name, m.rn;

-- 3) Por grupo: miembros, cuántos heredan, cuántos se sortean, y si el grupo supera el pool (abriría una segunda vuelta).
with pool as (
  select count(*)::int as n
  from public.default_avatars
  where is_active and coalesce(generation, 1) <= 2 and (unown_form is null or unown_form = 'a')
), m as (
  select wm.workspace_id, u.default_avatar_id,
         row_number() over (partition by wm.workspace_id, u.default_avatar_id order by wm.joined_at, wm.user_id) as rn
  from public.workspace_members wm
  join public.users u on u.id = wm.user_id
)
select w.name as grupo,
       count(*) as miembros,
       count(*) filter (where m.default_avatar_id is not null and m.rn = 1) as heredan,
       count(*) filter (where m.default_avatar_id is null or m.rn > 1) as se_sortean,
       (select n from pool) as pool,
       count(*) > (select n from pool) as supera_el_pool
from m
join public.workspaces w on w.id = m.workspace_id
group by w.id, w.name
order by se_sortean desc, miembros desc;

-- 4) Miembros cuyo Pokémon de cuenta actual NO está en el pool (inactivo, Gen 3 o forma de Unown que no es la 'a'): igual lo heredan.
select w.name as grupo, u.username, da.name as pokemon, da.is_active, da.generation, da.unown_form
from public.workspace_members wm
join public.users u on u.id = wm.user_id
join public.workspaces w on w.id = wm.workspace_id
join public.default_avatars da on da.id = u.default_avatar_id
where not (da.is_active and coalesce(da.generation, 1) <= 2 and (da.unown_form is null or da.unown_form = 'a'))
order by w.name, u.username;
