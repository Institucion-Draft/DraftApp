-- reconstruir_siembra_desempate_SOLO_LECTURA.sql
--
-- SOLO LECTURA (un único SELECT, no escribe nada, no crea objetos). Reconstruye paso a paso resolveTieGroup
-- (app/src/lib/podium.ts, líneas ~921-986) para el grupo de desempate de 1er puesto del evento del workspace
-- 804dbb96-... cuyo nombre contiene "traici" (único editable: el patrón en el CTE prm).
--
-- Qué hace, en el mismo orden que el código:
--   1. Head-to-head: cada jugador suma, contra los OTROS del grupo, 1 punto por cruce ganado (BO2: 3 por ganado, 1 por
--      empate). Se agrupa por esos puntos (mayor primero). Quien queda solo en su grupo de puntos queda ubicado ahí.
--      Los que quedan juntos se vuelven a resolver entre ellos (recursión), con los puntos recalculados SOLO entre ellos.
--   2. Si el head-to-head no separa a NADIE del grupo (todos con los mismos puntos intragrupo = ciclo):
--        a) winrate de partidas individuales (solo BO3, sin walkovers); se separa por tiers de winrate.
--        b) dentro de un tier con 2+: SOLO el primero se elige por calidad de rivales (suma de los puntos totales de
--           los rivales fuera del grupo a los que les ganó); si la calidad empata, decide un hash estable del id
--           (menor primero). El resto del tier se vuelve a resolver entre ellos desde el paso 1.
-- El grupo de partida es el real del evento (event_tiebreak_group_participants del último grupo
-- 'round_robin_first_place'); si no existe, los de mayor puntaje de la tabla que no se fueron.
--
-- Salida: una fila por jugador, ordenada por el orden de siembra reconstruido. Columnas clave:
--   h2h_contra_los_otros ........ resultado contra cada otro del grupo (G ganó, P perdió, E empate, pend. sin jugar)
--   puntos_intragrupo ........... suma de ese head-to-head
--   como_se_separo .............. camino de criterios que ubicó a ese jugador (la última parte es la decisiva)
--   orden_reconstruido .......... posición que da el código (1 = seed 1)
--   seed_en_la_base ............. seed guardado en event_tiebreak_group_participants (null si el grupo no existe)
--   winrate_partidas / calidad_rivales_fuera / hash ... insumos de los pasos de ciclo, calculados sobre el grupo inicial
--
-- Cómo correr: pegar el archivo completo en el SQL Editor de Supabase y ejecutar.

with recursive
prm as (
  select '804dbb96-c97d-4be5-a017-691657d5ece0'::uuid as ws, '%traici%'::text as pat
),
ev as (
  select de.id, de.name, (de.match_format = 'bo2') as bo2
  from public.draft_events de, prm
  where de.workspace_id = prm.ws and de.deleted_at is null and de.name ilike prm.pat
  order by de.scheduled_for desc
  limit 1
),
pl as (
  select ep.id as pid, ep.left_event_at, coalesce(u.display_name, u.username, 'Jugador') as nm
  from public.event_participants ep
  join ev on ev.id = ep.event_id
  left join public.users u on u.id = ep.user_id
  where ep.role = 'player'
),
pr as (
  select p.id, p.participant_a_id as a, p.participant_b_id as b,
         p.official_winner_participant_id as w, coalesce(p.official_draw, false) as dr
  from public.pairings p join ev on ev.id = p.event_id
),
-- Un renglón por (jugador, rival) con los puntos que ese cruce le dio al jugador (pointsAwardedTo).
sd as (
  select s.id, s.pid, s.opp, s.win, s.draw,
    case when s.win then (case when ev.bo2 then 3 else 1 end)
         when s.draw then (case when ev.bo2 then 1 else 0 end)
         else 0 end as pts
  from (
    select pr.id, pr.a as pid, pr.b as opp, (pr.w = pr.a) as win, (pr.w is null and pr.dr) as draw from pr
    union all
    select pr.id, pr.b, pr.a, (pr.w = pr.b), (pr.w is null and pr.dr) from pr
  ) s cross join ev
),
total as (select pl.pid, coalesce((select sum(sd.pts) from sd where sd.pid = pl.pid), 0)::int as tp from pl),
gm as (
  select pr.a, pr.b, m.winner_participant_id as w
  from public.matches m join pr on pr.id = m.pairing_id
  where coalesce(m.is_walkover, false) = false and m.status = 'completed'
    and m.match_type in ('draft', 'final') and m.winner_participant_id is not null
),
gwr as (
  select pl.pid,
    case when (select count(*) from gm where gm.a = pl.pid or gm.b = pl.pid) > 0
      then (select count(*) from gm where gm.w = pl.pid)::float8 / (select count(*) from gm where gm.a = pl.pid or gm.b = pl.pid)
      else 0 end as wr
  from pl
),
grp as (
  select g.id, g.status, g.created_at
  from public.event_tiebreak_groups g join ev on ev.id = g.event_id
  where g.group_origin = 'round_robin_first_place'
  order by g.created_at desc limit 1
),
gp as (select gp.participant_id as pid, gp.seed from public.event_tiebreak_group_participants gp join grp on grp.id = gp.group_id),
tied as (
  select pid, seed from gp
  union all
  select t.pid, null::int from total t join pl on pl.pid = t.pid
  where not exists (select 1 from gp) and pl.left_event_at is null
    and t.tp = (select max(t2.tp) from total t2 join pl p2 on p2.pid = t2.pid where p2.left_event_at is null)
),
-- stableHash de podium.ts: h = (h*31 + charCode) | 0 sobre el texto del id.
hs0(pid, i, v) as (
  select pid, 1, ((ascii(substr(pid::text, 1, 1))::bigint + 2147483648) % 4294967296 + 4294967296) % 4294967296 - 2147483648 from tied
  union all
  select pid, i + 1, (((v * 31 + ascii(substr(pid::text, i + 1, 1))) + 2147483648) % 4294967296 + 4294967296) % 4294967296 - 2147483648
  from hs0 where i < length(pid::text)
),
hs as (select pid, v as hash from hs0 where i = length(pid::text)),
-- Resolución recursiva. Cada fila es un conjunto de jugadores a ordenar, con la posición (0-based) donde empieza.
sets(lvl, off, members, path) as (
  select 0, 0, (select array_agg(pid order by pid) from tied), 'grupo inicial'::text
  union all
  select s.lvl + 1, c.off, c.members, s.path || ' > ' || c.how
  from sets s
  cross join lateral (
    with m as (select unnest(s.members) as pid),
    iw as (
      select m.pid,
        coalesce((select sum(sd.pts) from sd where sd.pid = m.pid and sd.opp = any (s.members)), 0)::int as v
      from m
    ),
    nd as (select count(distinct v) as n from iw),
    -- Caso 1: el head-to-head separa a alguien => se agrupa por puntos intragrupo.
    h2h as (
      select s.off + (select count(*) from iw x where x.v > i.v)::int as off,
             array_agg(i.pid order by i.pid) as members,
             case when count(*) = 1 then 'head-to-head (' || i.v || ' pts intragrupo): ubicado'
                  else 'head-to-head: empatan con ' || i.v || ' pts intragrupo, se resuelven entre ellos' end as how
      from iw i
      where (select n from nd) > 1
      group by i.v
    ),
    -- Caso 2: nadie se separa (ciclo) => winrate de partidas por tiers (BO2: un solo tier).
    cy as (
      select i.pid,
        case when (select bo2 from ev) then 1
             else dense_rank() over (order by (select wr from gwr where gwr.pid = i.pid) desc) end as tier,
        (select wr from gwr where gwr.pid = i.pid) as wr,
        coalesce((select sum(t.tp) from sd join total t on t.pid = sd.opp
                  where sd.pid = i.pid and sd.win and not (sd.opp = any (s.members))), 0) as q,
        (select hash from hs where hs.pid = i.pid) as hash
      from iw i
      where (select n from nd) = 1
    ),
    cyt as (
      select cy.*,
        (select count(*) from cy c2 where c2.tier < cy.tier)::int as tier_off,
        (select count(*) from cy c2 where c2.tier = cy.tier)::int as tier_n,
        row_number() over (partition by tier order by q desc, hash asc) as rn,
        (select count(*) from cy c2 where c2.tier = cy.tier and c2.q = (select max(c3.q) from cy c3 where c3.tier = cy.tier))::int as top_q_n
      from cy
    ),
    cy_out as (
      select s.off + tier_off as off, array[pid] as members,
             case when (select bo2 from ev) then 'ciclo: ' else 'ciclo, tier de winrate de partidas ' || round(wr::numeric, 4) || ': ' end ||
             case when tier_n = 1 then 'único en su tier (decide el winrate de partidas)'
                  when top_q_n = 1 then 'elegido por calidad de rivales (' || q || ')'
                  else 'calidad de rivales empatada (' || q || '): decide el HASH' end as how
      from cyt where rn = 1
      union all
      select s.off + tier_off + 1, array_agg(pid order by pid),
             'resto del tier (ciclo): se resuelven entre ellos'
      from cyt where rn > 1
      group by tier, tier_off
    )
    select off, members, how from h2h
    union all
    select off, members, how from cy_out
  ) c
  where cardinality(s.members) > 1
),
leaf as (
  select members[1] as pid, off + 1 as ord, path from sets where cardinality(members) = 1
),
tp0 as (select pid from tied)
select
  l.ord as orden_reconstruido,
  pl.nm as jugador,
  (select seed from gp where gp.pid = l.pid) as seed_en_la_base,
  (select string_agg(p2.nm || ' ' || case when sd.win then 'G' when sd.draw then 'E'
                                          when exists (select 1 from pr where pr.id = sd.id and (pr.w is not null)) then 'P'
                                          else 'pend.' end, ', ' order by p2.nm)
   from sd join pl p2 on p2.pid = sd.opp
   where sd.pid = l.pid and sd.opp in (select pid from tp0)) as h2h_contra_los_otros,
  (select coalesce(sum(sd.pts), 0) from sd where sd.pid = l.pid and sd.opp in (select pid from tp0))::int as puntos_intragrupo,
  (select tp from total where total.pid = l.pid) as puntos_totales_tabla,
  round((select wr from gwr where gwr.pid = l.pid)::numeric, 4) as winrate_partidas,
  (select coalesce(sum(t.tp), 0) from sd join total t on t.pid = sd.opp
   where sd.pid = l.pid and sd.win and sd.opp not in (select pid from tp0)) as calidad_rivales_fuera,
  (select hash from hs where hs.pid = l.pid) as hash,
  l.path as como_se_separo
from leaf l
join pl on pl.pid = l.pid
order by l.ord;
