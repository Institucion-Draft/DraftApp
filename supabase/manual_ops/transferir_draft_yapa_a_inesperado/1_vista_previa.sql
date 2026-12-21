-- ============================================================================================================================
-- 1 — VISTA PREVIA (solo lectura): "Draft de Yapa" (origen) -> "Draft inesperado" (destino, 2HG). No escribe nada.
-- Pegar ENTERO en el SQL Editor de Supabase y correr. Es UNA sola consulta (el editor muestra el resultado de la ultima).
-- Columnas: seccion | campo | antes | despues | estado
--   "antes"   = como esta hoy;  "despues" = como quedaria al correr 2_correccion.sql.
--   estado    = OK / FALLA (supuestos: si hay una FALLA la correccion aborta) / CAMBIA / IGUAL / AVISO (algo para mirar).
-- ============================================================================================================================
with p as (
  select '5033b42b-fc22-4c90-b678-844f130a4318'::uuid as o, 'e815e725-919e-4ca2-9f32-4daa98073957'::uuid as d,
         '804dbb96-c97d-4be5-a017-691657d5ece0'::uuid as ws
),
eo as (select e.* from public.draft_events e, p where e.id = p.o),
ed as (select e.* from public.draft_events e, p where e.id = p.d),
-- mapeo de cada asiento del sorteo de Yapa a la inscripcion (equipo) del destino
seatmap as (
  select (e ->> 'seat')::integer as seat, (e ->> 'user_id')::uuid as user_id,
         (select count(*) from public.event_participants ep, p where ep.event_id = p.d and ep.role = 'player' and ep.left_event_at is null
            and (ep.user_id = (e ->> 'user_id')::uuid or ep.member_b_user_id = (e ->> 'user_id')::uuid)) as n_match,
         (select ep.id from public.event_participants ep, p where ep.event_id = p.d and ep.role = 'player' and ep.left_event_at is null
            and (ep.user_id = (e ->> 'user_id')::uuid or ep.member_b_user_id = (e ->> 'user_id')::uuid) limit 1) as team_id,
         (select case when ep.user_id = (e ->> 'user_id')::uuid then 'a' else 'b' end from public.event_participants ep, p
            where ep.event_id = p.d and ep.role = 'player' and ep.left_event_at is null
              and (ep.user_id = (e ->> 'user_id')::uuid or ep.member_b_user_id = (e ->> 'user_id')::uuid) limit 1) as member
  from public.event_seating es, p, jsonb_array_elements(es.seats) e where es.event_id = p.o
),
nm as (select id, coalesce(nullif(display_name, ''), username, id::text) as nombre from public.users),
-- 1. supuestos
sup as (
  select 'A supuestos' as seccion, t.campo, t.antes, t.despues, case when t.ok then 'OK' else 'FALLA' end as estado, t.n as ord
  from p cross join lateral (values
    (1, 'existen origen y destino', (select count(*)::text from public.draft_events x where x.id in (p.o, p.d)), '2', (select count(*) from public.draft_events x where x.id in (p.o, p.d)) = 2),
    (2, 'mismo workspace 804dbb96-...', (select string_agg(distinct x.workspace_id::text, ',') from public.draft_events x where x.id in (p.o, p.d)), p.ws::text,
        (select bool_and(x.workspace_id = p.ws) from public.draft_events x where x.id in (p.o, p.d))),
    (3, 'origen: sin borrar/cancelar, no oficial, no 2HG', (select format('deleted=%s cancelled=%s oficial=%s tipo=%s', deleted_at, cancelled_at, is_official, event_type) from eo), 'sin borrar, no oficial, no 2HG',
        (select deleted_at is null and cancelled_at is null and not is_official and event_type <> 'two_headed_giant' from eo)),
    (4, 'destino: sin borrar/cancelar, oficial, 2HG, starting_life 30', (select format('deleted=%s cancelled=%s oficial=%s tipo=%s vida=%s', deleted_at, cancelled_at, is_official, event_type, starting_life) from ed), 'sin borrar, oficial, 2HG, 30',
        (select deleted_at is null and cancelled_at is null and is_official and event_type = 'two_headed_giant' and starting_life = 30 from ed)),
    (5, 'origen con draft (inicio y fin)', (select format('%s -> %s', draft_started_at, draft_ended_at) from eo), 'no nulos', (select draft_started_at is not null and draft_ended_at is not null from eo)),
    (6, 'destino con draft de relleno (< 10 min)', (select format('%s -> %s (%s)', draft_started_at, draft_ended_at, draft_ended_at - draft_started_at) from ed), 'dura menos de 10 minutos',
        (select draft_started_at is not null and draft_ended_at is not null and draft_ended_at - draft_started_at <= interval '10 minutes' from ed)),
    (7, 'misma temporada (origen / destino)', (select public.season_start_at(draft_started_at)::text from eo), (select public.season_start_at(draft_started_at)::text from ed),
        (select public.season_start_at(o.draft_started_at) is not distinct from public.season_start_at(d.draft_started_at) from eo o, ed d)),
    (8, 'origen: 35 logs / 3 giros / 8 overrides',
        (select format('%s / %s / %s', (select count(*) from public.draft_timer_logs where event_id = p.o), (select count(*) from public.cube_roulette_spins where event_id = p.o), (select count(*) from public.event_cube_overrides where event_id = p.o))), '35 / 3 / 8',
        (select count(*) from public.draft_timer_logs where event_id = p.o) = 35 and (select count(*) from public.cube_roulette_spins where event_id = p.o) = 3 and (select count(*) from public.event_cube_overrides where event_id = p.o) = 8),
    (9, 'destino: 0 logs / 0 giros / 0 overrides',
        (select format('%s / %s / %s', (select count(*) from public.draft_timer_logs where event_id = p.d), (select count(*) from public.cube_roulette_spins where event_id = p.d), (select count(*) from public.event_cube_overrides where event_id = p.d))), '0 / 0 / 0',
        (select count(*) from public.draft_timer_logs where event_id = p.d) = 0 and (select count(*) from public.cube_roulette_spins where event_id = p.d) = 0 and (select count(*) from public.event_cube_overrides where event_id = p.d) = 0),
    (10, 'sorteo del origen: n=4 y asientos 1..4',
        (select format('n=%s asientos=%s', n, jsonb_array_length(seats)) from public.event_seating where event_id = p.o), 'n=4, 4 asientos',
        coalesce((select n = 4 and jsonb_array_length(seats) = 4 and (select count(distinct seat) from seatmap where seat between 1 and 4) = 4 from public.event_seating where event_id = p.o), false)),
    (11, 'cada asiento mapea a UNA inscripcion activa del destino',
        (select string_agg(seat || '=' || n_match, ' ' order by seat) from seatmap), 'todos 1',
        (select count(*) = 4 and bool_and(n_match = 1) from seatmap)),
    (12, 'personas activas del destino = asientos',
        (select sum(1 + (member_b_user_id is not null)::integer)::text from public.event_participants where event_id = p.d and role = 'player' and left_event_at is null), '4',
        (select sum(1 + (member_b_user_id is not null)::integer) = 4 from public.event_participants where event_id = p.d and role = 'player' and left_event_at is null))
  ) t(n, campo, antes, despues, ok)
),
-- 2. draft_events: los 4 campos que cambian, y los que NO se tocan
campos as (
  select 'B draft_events' as seccion, k.campo, k.antes, k.despues,
         case when k.cambia then (case when k.antes is distinct from k.despues then 'CAMBIA' else 'IGUAL' end) else 'IGUAL (no se toca)' end as estado, k.n as ord
  from p cross join lateral (values
    (1, 'DESTINO.draft_started_at',  (select draft_started_at::text from ed), (select draft_started_at::text from eo), true),
    (2, 'DESTINO.draft_ended_at',    (select draft_ended_at::text from ed),   (select draft_ended_at::text from eo), true),
    (3, 'DESTINO duracion del draft', (select (draft_ended_at - draft_started_at)::text from ed), (select (draft_ended_at - draft_started_at)::text from eo), true),
    (4, 'DESTINO.is_timed_draft',    (select is_timed_draft::text from ed),   (select is_timed_draft::text from eo), true),
    (5, 'DESTINO.timer_packs',       (select timer_packs::text from ed),      (select timer_packs::text from eo), true),
    (6, 'DESTINO.starting_life',     (select starting_life::text from ed),    (select starting_life::text from ed), false),
    (7, 'DESTINO.venue_id',          (select venue_id::text from ed),         (select venue_id::text from ed), false),
    (8, 'DESTINO.cube_id',           (select cube_id::text from ed),          (select cube_id::text from ed), false),
    (9, 'DESTINO.scheduled_for',     (select scheduled_for::text from ed),    (select scheduled_for::text from ed), false),
    (10,'DESTINO.event_type / is_official', (select event_type || ' / ' || is_official from ed), (select event_type || ' / ' || is_official from ed), false),
    (11,'DESTINO.status / champion_user_id', (select status || ' / ' || coalesce(champion_user_id::text, '-') from ed), (select status || ' / ' || coalesce(champion_user_id::text, '-') from ed), false),
    (12,'DESTINO.giant_randomization_done', (select giant_randomization_done::text from ed), (select giant_randomization_done::text from ed), false),
    (13,'ORIGEN.deleted_at',         (select deleted_at::text from eo), now()::text, true)
  ) k(n, campo, antes, despues, cambia)
),
-- el toggle de la mesa no se toca (no esta en lo pedido): si esta apagado en el destino la app no muestra el sorteo
toggle as (
  select 'B draft_events', 'DESTINO.random_seating_enabled (no se toca)', (select random_seating_enabled::text from ed), (select random_seating_enabled::text from ed),
         case when (select random_seating_enabled from ed) then 'IGUAL (no se toca)'
              else 'AVISO: esta en false; el sorteo se guarda pero la app no muestra la mesa. Hay que avisarme si lo querés prendido' end, 14
),
-- 3. logs del cronometro
logs as (
  select 'C draft_timer_logs', t.campo, t.antes, t.despues, 'CAMBIA', t.n
  from p cross join lateral (values
    (1, 'filas del DESTINO', (select count(*)::text from public.draft_timer_logs where event_id = p.d), (select count(*)::text from public.draft_timer_logs where event_id = p.o)),
    (2, 'filas del ORIGEN (se quedan en Yapa)', (select count(*)::text from public.draft_timer_logs where event_id = p.o), (select count(*)::text from public.draft_timer_logs where event_id = p.o)),
    (3, 'global_pick min / max (origen)', null::text, (select min(global_pick) || ' / ' || max(global_pick) from public.draft_timer_logs where event_id = p.o)),
    (4, 'suma actual_seconds / estimated_seconds (origen)', null::text, (select sum(actual_seconds) || ' / ' || sum(estimated_seconds) from public.draft_timer_logs where event_id = p.o))
  ) t(n, campo, antes, despues)
),
-- 4. sorteo de lugares, asiento por asiento
seat_before as (
  select (e ->> 'seat')::integer as seat, e ->> 'user_id' as uid, e ->> 'member' as member
  from public.event_seating es, p, jsonb_array_elements(es.seats) e where es.event_id = p.d
),
seats as (
  select 'D event_seating', 'asiento ' || lpad(g.seat::text, 2, '0'),
         (select format('%s (%s)', (select nombre from nm where id = sb.uid::uuid), sb.member) from seat_before sb where sb.seat = g.seat),
         (select format('%s (miembro %s) | equipo %s', (select nombre from nm where id = sm.user_id), sm.member, sm.team_id) from seatmap sm where sm.seat = g.seat),
         'CAMBIA', 10 + g.seat
  from generate_series(1, 24) g(seat)
  where exists (select 1 from seatmap sm where sm.seat = g.seat) or exists (select 1 from seat_before sb where sb.seat = g.seat)
),
seatmeta as (
  select 'D event_seating', 'n / sentido / vigente', (select format('%s / %s / %s', n, direction, is_current) from public.event_seating, p where event_id = p.d),
         (select format('%s / %s / true', n, direction) from public.event_seating, p where event_id = p.o), 'CAMBIA', 1
),
-- companeros de equipo contiguos en la mesa nueva (el sorteo de un 2HG los evita, pero Yapa no sabia de equipos)
adj as (
  select 'D event_seating', 'companeros de equipo en asientos contiguos (mesa nueva)', null::text,
         coalesce((select string_agg(a.seat || '-' || b.seat, ', ' order by a.seat) from seatmap a join seatmap b
                    on a.team_id = b.team_id and a.seat <> b.seat and (b.seat = a.seat + 1 or (a.seat = (select max(seat) from seatmap) and b.seat = 1)) where a.seat < b.seat or a.seat > b.seat), 'ninguno'),
         case when exists (select 1 from seatmap a join seatmap b on a.team_id = b.team_id and a.seat < b.seat
                            and (b.seat = a.seat + 1 or (a.seat = 1 and b.seat = (select max(seat) from seatmap)))) then 'AVISO: hay companeros contiguos (se copia tal cual se sentaron)' else 'OK' end, 40
),
-- 5. ruleta e overrides: se mueven
spins as (
  select 'E cube_roulette_spins (se mueven)', format('%s | %s | %s', s.spun_at, s.roulette_type, s.result_type),
         (select 'evento ' || p.o::text from p), (select 'evento ' || p.d::text from p), 'CAMBIA', 100 + row_number() over (order by s.spun_at, s.id)
  from public.cube_roulette_spins s, p where s.event_id = p.o
),
ovr as (
  select 'F event_cube_overrides (se mueven)', coalesce(c.name, o2.cube_id::text) || ' | habilitado=' || o2.is_enabled,
         (select 'evento ' || p.o::text from p), (select 'evento ' || p.d::text from p), 'CAMBIA', 200 + row_number() over (order by c.name, o2.cube_id)
  from public.event_cube_overrides o2 cross join p left join public.cubes c on c.id = o2.cube_id where o2.event_id = p.o
),
-- 6. lo que NO se toca (conteos antes = despues)
fijo as (
  select 'G no se toca', t.campo, t.v, t.v, 'IGUAL (no se toca)', t.n
  from p cross join lateral (values
    (1, 'inscripciones del DESTINO', (select count(*)::text from public.event_participants where event_id = p.d)),
    (2, 'participant_colors del DESTINO', (select count(*)::text from public.participant_colors pc join public.event_participants e on e.id = pc.participant_id where e.event_id = p.d)),
    (3, 'participant_colors del ORIGEN', (select count(*)::text from public.participant_colors pc join public.event_participants e on e.id = pc.participant_id where e.event_id = p.o)),
    (4, 'event_color_predictions del ORIGEN', (select count(*)::text from public.event_color_predictions where event_id = p.o)),
    (5, 'pairings del DESTINO / ORIGEN', (select (select count(*) from public.pairings where event_id = p.d) || ' / ' || (select count(*) from public.pairings where event_id = p.o))),
    (6, 'event_seating_pending DESTINO / ORIGEN', (select (select count(*) from public.event_seating_pending where event_id = p.d) || ' / ' || (select count(*) from public.event_seating_pending where event_id = p.o)))
  ) t(n, campo, v)
)
select seccion, campo, antes, despues, estado
from (
  select seccion, campo, antes, despues, estado, ord from sup
  union all select seccion, campo, antes, despues, estado, ord from campos
  union all select * from toggle
  union all select * from logs
  union all select * from seatmeta
  union all select * from seats
  union all select * from adj
  union all select * from spins
  union all select * from ovr
  union all select * from fijo
) z
order by seccion, ord;
