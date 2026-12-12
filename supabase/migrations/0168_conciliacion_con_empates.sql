-- 0168_conciliacion_con_empates.sql
-- ESTADO: PROPUESTA, NO APLICADA. Aplicar a mano (rol postgres) DESPUÉS de la 0167.
-- v_participant_official_results ahora trae los empates BO2 (0167); analytics ya los publicaba como resultado = 'empate'.
-- La conciliación compara enfrentamientos JUGADOS de los dos lados: el lado publicado pasa a contar 'victoria' y 'empate'.
-- No cambia datos publicados, columnas ni refresh_analytics(); create or replace conserva dueño y privilegios.
-- Incluye la regla de publicación de walkovers de 0155/0155b (si el parche 0155b no estaba aplicado, queda aplicado).
-- DESPUÉS:  select analytics_private.refresh_analytics();
--           select * from analytics_private.control_conciliacion;                      -- jugadores_con_diferencia = 0
--           select * from analytics_control.verificacion where chequeo like 'conciliacion:%';   -- ok = true
-- ROLLBACK -- NO CORRER salvo marcha atrás deliberada (junto con la de la 0167): volver a correr el bloque de la vista
--   de docs-analytics/0155b_parche_conciliacion.sql.

begin;
set local lock_timeout = '5s';

create or replace view analytics_private.v_conciliacion_calc with (security_invoker = false) as
with app_enf as (
  select pp.pos, count(*) as n
  from public.v_participant_official_results r
  join analytics_private.v_eventos_validos ev on ev.event_id = r.event_id
  join analytics_private.player_alias pa on pa.user_id = r.user_id
  join analytics_private.player_pos pp on pp.alias_n = pa.alias_n
  left join public.pairings pq on r.source = 'pairing' and pq.id::text = r.result_id
  left join public.event_tiebreak_bracket_matches bb on r.source = 'bracket' and bb.id::text = r.result_id
  where not exists (select 1 from analytics_private.player_optout o
                    join public.event_participants ex on ex.user_id = o.user_id
                    where ex.id in (coalesce(pq.participant_a_id, bb.participant_a_id), coalesce(pq.participant_b_id, bb.participant_b_id)))
  group by pp.pos
), cur_enf as (
  select s.pos, count(*) as n from (
    select e.evento_id, e.jugador_a as pos from analytics.enfrentamientos e where e.resultado in ('victoria', 'empate')
    union all
    select e.evento_id, e.jugador_b from analytics.enfrentamientos e where e.resultado in ('victoria', 'empate')
  ) s
  join analytics.participaciones p on p.evento_id = s.evento_id and p.jugador_id = s.pos and p.rol = 'player'
  group by s.pos
), app_par as (
  select pp.pos, count(*) as n
  from public.v_participant_official_games g
  join analytics_private.v_eventos_validos ev on ev.event_id = g.event_id
  join analytics_private.player_alias pa on pa.user_id = g.user_id
  join analytics_private.player_pos pp on pp.alias_n = pa.alias_n
  join public.matches mm on mm.id::text = g.result_id
  join public.pairings pq on pq.id = mm.pairing_id
  where not exists (select 1 from analytics_private.player_optout o
                    join public.event_participants ex on ex.user_id = o.user_id
                    where ex.id in (pq.participant_a_id, pq.participant_b_id))
  -- >>> PUBLICACIÓN: regla de contrato.md §1, reutilizada de las vistas base (no se duplica a mano). Una partida real de un cruce decidido por
  --     walkover NO se publica porque su cruce no se publica; la vista oficial de la app sí la cuenta, así que se excluye de ESTE lado.
  --     Solo se excluye por walkover: una partida publicable que falte, o cuyo cruce falte por cualquier otro motivo, sigue marcando diferencia.
  and not exists (select 1 from analytics_private.v_partidas_base b
                  join analytics_private.v_enfrentamientos_base cz on cz.enf_key = b.enf_key
                  where b.match_id = mm.id and cz.es_walkover)
  -- <<< PUBLICACIÓN
  group by pp.pos
), cur_par as (
  select s.pos, count(*) as n from (
    select e.evento_id, g.jugador_a as pos from analytics.partidas g join analytics.enfrentamientos e on e.id = g.enfrentamiento_id
    union all
    select e.evento_id, g.jugador_b from analytics.partidas g join analytics.enfrentamientos e on e.id = g.enfrentamiento_id
  ) s
  join analytics.participaciones p on p.evento_id = s.evento_id and p.jugador_id = s.pos and p.rol = 'player'
  group by s.pos
), por_jugador as (
  select 'enfrentamientos'::text as metrica, coalesce(a.pos, c.pos) as pos,
         coalesce(a.n, 0) as valor_app, coalesce(c.n, 0) as valor_curado
  from app_enf a full join cur_enf c on c.pos = a.pos
  union all
  select 'partidas', coalesce(a.pos, c.pos), coalesce(a.n, 0), coalesce(c.n, 0)
  from app_par a full join cur_par c on c.pos = a.pos
)
select p.metrica,
       sum(p.valor_app)::bigint as total_app,
       sum(p.valor_curado)::bigint as total_curado,
       (count(*) filter (where p.valor_app <> p.valor_curado))::bigint as jugadores_con_diferencia
from por_jugador p
group by p.metrica;

commit;
