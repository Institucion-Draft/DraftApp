-- 0167_empates_bo2_en_estadisticas.sql
-- ESTADO: PROPUESTA, NO APLICADA. Aplicar a mano desde el SQL Editor (rol postgres).
-- COPIAR (PowerShell, el -Encoding UTF8 es obligatorio):
--      Get-Content -Raw -Encoding UTF8 <ruta>\0167_empates_bo2_en_estadisticas.sql | Set-Clipboard
--
-- REGLA (una sola, para resumen, tabla de temporada, ranking/perfil y analytics)
--   1. Un empate BO2 1-1 (pairings.official_draw) es un enfrentamiento JUGADO y NO GANADO (denominador, no numerador).
--   2. Un cruce con walkover NO es enfrentamiento; las partidas realmente jugadas antes SÍ cuentan como partidas
--      (solo se descartan las filas is_walkover).
--   3. Un cruce sin ganador y sin empate (incompleto) no cuenta.
--
-- VISTAS (mismas columnas; create or replace)
--   v_participant_official_results  agrega los empates con won = false. De acá leen v_player_color_stats,
--                                   v_player_color_combo_stats, season_recap y la conciliación de analytics (ver 0168).
--   v_player_workspace_stats        pairings_lost incluye los empates ("no ganados"); pairings_pending ya no los incluye.
--   v_season_player_stats           lo mismo, y ADEMÁS deja de contar walkovers (antes la tabla de temporada SÍ contaba
--                                   los cruces y las partidas walkover), venganzas como enfrentamiento pendiente y
--                                   walkovers/venganzas en total_matches y duración.
--   v_participant_official_games NO cambia: ya descartaba solo las partidas walkover, no el cruce entero.
--   v_head_to_head_stats y v_player_streaks NO cambian.
--
-- ANTES DE APLICAR (solo lectura): GUARDAR la salida (es el rollback) y revisar que no haya cambios propios en producción:
--      select c.relname, c.reloptions, pg_get_viewdef(c.oid, true) from pg_class c
--      where c.oid in ('public.v_participant_official_results'::regclass, 'public.v_player_workspace_stats'::regclass,
--                      'public.v_season_player_stats'::regclass);
--
-- DESPUÉS DE APLICAR: aplicar la 0168 (conciliación) y recién entonces select analytics_private.refresh_analytics();
--
-- ROLLBACK -- NO CORRER salvo marcha atrás deliberada: volver a crear las tres vistas con las definiciones guardadas
--   en "ANTES DE APLICAR" (o las de 0153 y, para la temporada, 0117 + el filtro de grupos de 0141).

begin;
set local lock_timeout = '5s';

-- create or replace view reinicia las opciones (security_invoker): se guardan y se reponen.
create temporary table _0167_opts on commit drop as
select c.relname::text as relname, c.reloptions
from pg_class c
where c.oid in ('public.v_participant_official_results'::regclass, 'public.v_player_workspace_stats'::regclass,
                'public.v_season_player_stats'::regclass);

create or replace view public.v_participant_official_results
with (security_invoker = true) as
select ep.id as participant_id, ep.user_id, de.workspace_id, de.id as event_id,
       'pairing'::text as source, p.id::text as result_id,
       coalesce(p.official_winner_participant_id = ep.id, false) as won
from public.pairings p
join public.draft_events de on de.id = p.event_id
  and de.is_official = true and de.deleted_at is null and de.event_type <> 'two_headed_giant'
join public.event_participants ep on ep.role = 'player'
  and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
where (p.official_winner_participant_id is not null or p.official_draw is true)   -- 0167: el empate BO2 es jugado y no ganado
  and coalesce(p.stage::text, '') <> 'revenge'
  and not exists (select 1 from public.matches wm
    where wm.pairing_id = p.id and wm.is_walkover = true
      and wm.match_type = any (array['draft'::text, 'final'::text]))
union all
select ep.id, ep.user_id, de.workspace_id, de.id,
       'bracket'::text, bm.id::text,
       (bm.winner_participant_id = ep.id)
from public.event_tiebreak_bracket_matches bm
join public.event_tiebreak_groups etg on etg.id = bm.group_id
  and etg.status <> all (array['failed'::text, 'superseded'::text])
join public.draft_events de on de.id = etg.event_id
  and de.is_official = true and de.deleted_at is null and de.event_type <> 'two_headed_giant'
join public.event_participants ep on ep.role = 'player'
  and (bm.participant_a_id = ep.id or bm.participant_b_id = ep.id)
where bm.winner_participant_id is not null
  and not exists (select 1 from public.matches wmb
    where wmb.pairing_id = bm.pairing_id and wmb.match_type = 'tiebreak'
      and wmb.is_walkover = true and coalesce(wmb.tiebreak_round, 1) = etg.round_number);

create or replace view public.v_player_workspace_stats as
 WITH bracket_pairings AS (
         SELECT ep_1.user_id, de_1.workspace_id,
            count(DISTINCT bm.id) FILTER (WHERE bm.winner_participant_id = ep_1.id) AS won,
            count(DISTINCT bm.id) FILTER (WHERE bm.winner_participant_id IS NOT NULL AND bm.winner_participant_id <> ep_1.id) AS lost
           FROM event_tiebreak_bracket_matches bm
             JOIN event_tiebreak_groups etg ON etg.id = bm.group_id AND (etg.status <> ALL (ARRAY['failed'::text, 'superseded'::text]))
             JOIN draft_events de_1 ON de_1.id = etg.event_id AND de_1.deleted_at IS NULL AND de_1.is_official = true AND de_1.event_type <> 'two_headed_giant'::text
             JOIN event_participants ep_1 ON (bm.participant_a_id = ep_1.id OR bm.participant_b_id = ep_1.id) AND ep_1.role = 'player'::text
          WHERE NOT EXISTS ( SELECT 1 FROM matches wmb
                  WHERE wmb.pairing_id = bm.pairing_id AND wmb.match_type = 'tiebreak'::text AND wmb.is_walkover = true AND COALESCE(wmb.tiebreak_round, 1) = etg.round_number)
          GROUP BY ep_1.user_id, de_1.workspace_id
        )
 SELECT ep.user_id, de.workspace_id,
    count(DISTINCT p.id) FILTER (WHERE p.official_winner_participant_id = ep.id AND wk.pairing_id IS NULL AND COALESCE(p.stage::text, '') <> 'revenge') + COALESCE(max(bp.won), 0::bigint) AS pairings_won,
    count(DISTINCT p.id) FILTER (WHERE (p.official_winner_participant_id <> ep.id OR p.official_draw IS TRUE) AND wk.pairing_id IS NULL AND COALESCE(p.stage::text, '') <> 'revenge') + COALESCE(max(bp.lost), 0::bigint) AS pairings_lost,
    count(DISTINCT p.id) FILTER (WHERE p.official_winner_participant_id IS NULL AND p.official_draw IS NOT TRUE AND (p.participant_a_id = ep.id OR p.participant_b_id = ep.id) AND COALESCE(p.stage::text, '') <> 'revenge') AS pairings_pending,
    count(m.id) FILTER (WHERE m.winner_participant_id = ep.id AND m.is_walkover IS NOT TRUE AND (m.match_type = ANY (ARRAY['draft'::text, 'tiebreak'::text, 'final'::text]))) AS draft_matches_won,
    count(m.id) FILTER (WHERE m.winner_participant_id IS NOT NULL AND m.winner_participant_id <> ep.id AND m.is_walkover IS NOT TRUE AND (m.match_type = ANY (ARRAY['draft'::text, 'tiebreak'::text, 'final'::text])) AND (p.participant_a_id = ep.id OR p.participant_b_id = ep.id)) AS draft_matches_lost,
    count(m.id) FILTER (WHERE m.winner_participant_id = ep.id AND m.match_type = 'revenge'::text) AS revenge_matches_won,
    count(m.id) FILTER (WHERE m.winner_participant_id IS NOT NULL AND m.winner_participant_id <> ep.id AND m.match_type = 'revenge'::text AND (p.participant_a_id = ep.id OR p.participant_b_id = ep.id)) AS revenge_matches_lost,
    count(m.id) FILTER (WHERE m.winner_participant_id = ep.id AND m.status = 'completed'::text AND m.is_walkover IS NOT TRUE AND m.match_type IS DISTINCT FROM 'revenge'::text) AS total_matches_won,
    count(m.id) FILTER (WHERE m.winner_participant_id IS NOT NULL AND m.winner_participant_id <> ep.id AND m.status = 'completed'::text AND m.is_walkover IS NOT TRUE AND m.match_type IS DISTINCT FROM 'revenge'::text AND (p.participant_a_id = ep.id OR p.participant_b_id = ep.id)) AS total_matches_lost,
    count(DISTINCT p.id) FILTER (WHERE p.super_cup_winner_participant_id = ep.id) AS super_cups_won,
    count(DISTINCT de.id) FILTER (WHERE de.champion_user_id = ep.user_id) AS championships,
    count(DISTINCT de.id) FILTER (WHERE ep.role = 'player'::text) AS events_as_player,
    count(DISTINCT de.id) FILTER (WHERE ep.role = 'ghost'::text) AS events_as_ghost,
    count(DISTINCT de.id) FILTER (WHERE ep.role = 'player'::text AND (de.status = ANY (ARRAY['completed'::text, 'concluded'::text]))) AS completed_events_as_player,
    avg(EXTRACT(epoch FROM m.ended_at - m.started_at) / 60::numeric) FILTER (WHERE m.status = 'completed'::text AND m.is_walkover IS NOT TRUE AND (p.participant_a_id = ep.id OR p.participant_b_id = ep.id)) AS avg_match_duration_minutes
   FROM event_participants ep
     JOIN draft_events de ON de.id = ep.event_id AND de.deleted_at IS NULL AND de.is_official = true AND de.event_type <> 'two_headed_giant'::text
     LEFT JOIN pairings p ON p.event_id = de.id AND (p.participant_a_id = ep.id OR p.participant_b_id = ep.id)
     LEFT JOIN ( SELECT DISTINCT pairing_id FROM matches
                  WHERE is_walkover = true AND (match_type = ANY (ARRAY['draft'::text, 'final'::text]))) wk ON wk.pairing_id = p.id
     LEFT JOIN matches m ON m.pairing_id = p.id
     LEFT JOIN bracket_pairings bp ON bp.user_id = ep.user_id AND bp.workspace_id = de.workspace_id
  GROUP BY ep.user_id, de.workspace_id;

create or replace view public.v_season_player_stats as
with bracket_pairings as (
  -- Enfrentamientos (bo3-level) del bracket real de Top4, ganados y perdidos, por jugador y
  -- temporada. Mismo criterio que bracket_pairings de v_player_workspace_stats (0107/0109).
  select
    ep.user_id,
    es.season_id,
    count(distinct bm.id) filter (where bm.winner_participant_id = ep.id) as won,
    count(distinct bm.id) filter (
      where bm.winner_participant_id is not null and bm.winner_participant_id <> ep.id
    ) as lost
  from public.event_tiebreak_bracket_matches bm
  join public.event_tiebreak_groups etg on etg.id = bm.group_id
   and etg.status <> all (array['failed'::text, 'superseded'::text])
  join public.draft_events de
    on de.id = etg.event_id
   and de.deleted_at is null
   and de.event_type <> 'two_headed_giant'
   and de.is_official = true
  join public.v_event_season es on es.event_id = de.id and es.season_id is not null
  join public.event_participants ep
    on (bm.participant_a_id = ep.id or bm.participant_b_id = ep.id)
   and ep.role = 'player'
  where not exists (select 1 from public.matches wmb
    where wmb.pairing_id = bm.pairing_id and wmb.match_type = 'tiebreak'
      and wmb.is_walkover = true and coalesce(wmb.tiebreak_round, 1) = etg.round_number)
  group by ep.user_id, es.season_id
)
select
  es.season_id,
  ep.user_id,
  de.workspace_id,
  count(distinct p.id) filter (where p.official_winner_participant_id = ep.id and wk.pairing_id is null
    and coalesce(p.stage::text, '') <> 'revenge')
    + coalesce(max(bp.won), 0) as pairings_won,
  count(distinct p.id) filter (
    where (p.official_winner_participant_id <> ep.id or p.official_draw is true) and wk.pairing_id is null
      and coalesce(p.stage::text, '') <> 'revenge'
  ) + coalesce(max(bp.lost), 0) as pairings_lost,
  count(distinct p.id) filter (where p.official_winner_participant_id is null and p.official_draw is not true
    and coalesce(p.stage::text, '') <> 'revenge' and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)) as pairings_pending,
  count(m.id) filter (where m.winner_participant_id = ep.id and m.is_walkover is not true and m.match_type in ('draft', 'tiebreak', 'final')) as draft_matches_won,
  count(m.id) filter (
    where m.winner_participant_id is not null
      and m.winner_participant_id <> ep.id
      and m.match_type in ('draft', 'tiebreak', 'final')
      and m.is_walkover is not true
      and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
  ) as draft_matches_lost,
  count(m.id) filter (where m.winner_participant_id = ep.id and m.match_type = 'revenge') as revenge_matches_won,
  count(m.id) filter (where m.winner_participant_id is not null and m.winner_participant_id <> ep.id and m.match_type = 'revenge' and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)) as revenge_matches_lost,
  count(m.id) filter (where m.winner_participant_id = ep.id and m.status = 'completed' and m.is_walkover is not true and m.match_type is distinct from 'revenge') as total_matches_won,
  count(m.id) filter (
    where m.winner_participant_id is not null
      and m.winner_participant_id <> ep.id
      and m.status = 'completed'
      and m.is_walkover is not true
      and m.match_type is distinct from 'revenge'
      and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
  ) as total_matches_lost,
  count(distinct p.id) filter (where p.super_cup_winner_participant_id = ep.id) as super_cups_won,
  count(distinct de.id) filter (where de.champion_user_id = ep.user_id) as championships,
  count(distinct de.id) filter (where ep.role = 'player') as events_as_player,
  count(distinct de.id) filter (where ep.role = 'ghost') as events_as_ghost,
  count(distinct de.id) filter (where ep.role = 'player' and de.status in ('completed', 'concluded')) as completed_events_as_player,
  avg(extract(epoch from (m.ended_at - m.started_at)) / 60) filter (
    where m.status = 'completed'
    and m.is_walkover is not true
    and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
  ) as avg_match_duration_minutes
from public.event_participants ep
join public.draft_events de
  on de.id = ep.event_id
 and de.deleted_at is null
 and de.event_type <> 'two_headed_giant'
 and de.is_official = true
join public.v_event_season es on es.event_id = de.id and es.season_id is not null
left join public.pairings p on p.event_id = de.id and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
left join (
  select distinct pairing_id from public.matches
  where is_walkover = true and match_type = any (array['draft'::text, 'final'::text])
) wk on wk.pairing_id = p.id
left join public.matches m on m.pairing_id = p.id
left join bracket_pairings bp on bp.user_id = ep.user_id and bp.season_id = es.season_id
group by es.season_id, ep.user_id, de.workspace_id;

do $opts$
declare r record;
begin
  for r in select relname, unnest(reloptions) as opt from _0167_opts where reloptions is not null loop
    execute format('alter view public.%I set (%s)', r.relname, r.opt);
  end loop;
end;
$opts$;

commit;
