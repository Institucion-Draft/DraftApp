-- diagnostico-winrate.sql  (SOLO LECTURA, solo ASCII). Correr como postgres en el SQL Editor, una consulta por vez.
-- Compara los pairings/cruces oficiales reales de gri_chori y Eli contra v_participant_official_results.
-- Alcance: temporada en curso, eventos oficiales, no borrados, no cancelados, no 2HG; sin venganzas.
-- Para otra persona o temporada, cambiar los filtros marcados con <<<.

-- ============ CONSULTA 1: cada cruce, clasificado, y cuantas filas le da la vista ============
with yo as (
  select id as user_id, coalesce(display_name, username) as jugador from public.users
  where username ilike 'gri_chori' or display_name ilike 'gri_chori'          -- <<< jugadores
     or username ilike 'eli' or display_name ilike 'eli'
), ev as (
  select de.id, de.name, de.status, de.competition_format, de.match_format, de.workspace_id
  from public.v_event_season es
  join public.draft_events de on de.id = es.event_id
  join public.v_seasons s on s.season_id = es.season_id
  where now() >= s.starts_at and (s.ends_at is null or now() < s.ends_at)     -- <<< temporada en curso
    and de.is_official and de.deleted_at is null and de.event_type <> 'two_headed_giant' and de.status <> 'cancelled'
), part as (
  select ep.id as participant_id, ep.event_id, yo.user_id, yo.jugador
  from public.event_participants ep join yo on yo.user_id = ep.user_id
  where ep.role = 'player'
), cruces as (
  select part.jugador, part.participant_id, ev.name as evento, ev.status, ev.competition_format as formato,
         ev.match_format as bo, 'pairing:' || coalesce(p.stage, 'regular') as fase, p.id::text as result_id,
         (select count(*) from public.matches m where m.pairing_id = p.id and m.status = 'completed' and m.match_type = 'draft') as partidas_draft,
         (select count(*) from public.matches m where m.pairing_id = p.id and m.status = 'completed' and m.match_type = 'tiebreak') as partidas_tiebreak,
         case
           when exists (select 1 from public.matches m where m.pairing_id = p.id and m.is_walkover and m.match_type in ('draft', 'final')) then 'walkover (no cuenta)'
           when p.official_winner_participant_id is not null then 'con ganador'
           when p.official_draw then 'EMPATE bo2 1-1 (la vista lo descarta)'
           when exists (select 1 from public.matches m where m.pairing_id = p.id and m.status = 'completed' and m.match_type = 'draft') then 'SIN GANADOR con partidas jugadas'
           else 'sin partidas oficiales'
         end as caso
  from public.pairings p
  join ev on ev.id = p.event_id
  join part on part.participant_id in (p.participant_a_id, p.participant_b_id)
  where coalesce(p.stage, '') <> 'revenge'
  union all
  select part.jugador, part.participant_id, ev.name, ev.status, ev.competition_format, ev.match_format,
         'cruce:' || g.group_origin || ':' || bm.bracket_phase, bm.id::text,
         null::bigint,
         (select count(*) from public.matches m where m.pairing_id = bm.pairing_id and m.status = 'completed' and m.match_type = 'tiebreak'
            and coalesce(m.tiebreak_round, 1) = g.round_number),
         case
           when g.status in ('failed', 'superseded') then 'grupo ' || g.status || ' (no cuenta)'
           when exists (select 1 from public.matches m where m.pairing_id = bm.pairing_id and m.is_walkover and m.match_type = 'tiebreak'
                          and coalesce(m.tiebreak_round, 1) = g.round_number) then 'walkover (no cuenta)'
           when bm.winner_participant_id is not null then 'con ganador'
           else 'SIN GANADOR'
         end
  from public.event_tiebreak_bracket_matches bm
  join public.event_tiebreak_groups g on g.id = bm.group_id
  join ev on ev.id = g.event_id
  join part on part.participant_id in (bm.participant_a_id, bm.participant_b_id)
)
select c.jugador, c.evento, c.status, c.formato, c.bo, c.fase, c.caso, c.partidas_draft, c.partidas_tiebreak,
       (select count(*) from public.v_participant_official_results r
         where r.participant_id = c.participant_id and r.result_id = c.result_id) as filas_en_vista
from cruces c
order by c.jugador, c.evento, c.fase;

-- ============ CONSULTA 2: totales por jugador, formato y caso (correr con las mismas CTE de la consulta 1) ============
-- Reemplazar el select final de la consulta 1 por:
--   select jugador, formato, bo, fase, caso, count(*) as cruces, sum(partidas_draft) as draft, sum(partidas_tiebreak) as tiebreak
--   from cruces group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4, 5;

-- ============ CONSULTA 3: lo que hoy muestran las vistas (debe coincidir con el resumen) ============
with yo as (
  select id as user_id, coalesce(display_name, username) as jugador from public.users
  where username ilike 'gri_chori' or display_name ilike 'gri_chori' or username ilike 'eli' or display_name ilike 'eli'
), ev as (
  select de.id from public.v_event_season es
  join public.draft_events de on de.id = es.event_id
  join public.v_seasons s on s.season_id = es.season_id
  where now() >= s.starts_at and (s.ends_at is null or now() < s.ends_at)
    and de.is_official and de.deleted_at is null and de.event_type <> 'two_headed_giant' and de.status <> 'cancelled'
)
select yo.jugador,
  (select count(*) filter (where r.won) from public.v_participant_official_results r join ev on ev.id = r.event_id where r.user_id = yo.user_id) as enf_ganados,
  (select count(*) from public.v_participant_official_results r join ev on ev.id = r.event_id where r.user_id = yo.user_id) as enf_totales,
  (select count(*) filter (where g.won) from public.v_participant_official_games g join ev on ev.id = g.event_id where g.user_id = yo.user_id) as part_ganadas,
  (select count(*) from public.v_participant_official_games g join ev on ev.id = g.event_id where g.user_id = yo.user_id) as part_totales
from yo;

-- ============ CONSULTA 4: eventos de esos jugadores que quedan FUERA de la temporada (sin draft_started_at, etc.) ============
with yo as (
  select id as user_id, coalesce(display_name, username) as jugador from public.users
  where username ilike 'gri_chori' or display_name ilike 'gri_chori' or username ilike 'eli' or display_name ilike 'eli'
)
select yo.jugador, de.name, de.status, de.event_type, de.is_official, de.draft_started_at, ep.role,
       exists (select 1 from public.v_event_season es where es.event_id = de.id and es.season_id is not null) as en_alguna_temporada
from public.event_participants ep
join yo on yo.user_id = ep.user_id
join public.draft_events de on de.id = ep.event_id
where de.deleted_at is null and de.created_at >= timestamptz '2026-09-01'
order by yo.jugador, de.created_at;
