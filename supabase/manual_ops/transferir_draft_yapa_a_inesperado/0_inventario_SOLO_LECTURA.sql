-- INVENTARIO (solo lectura) -- "Draft de Yapa" (origen) -> "Draft inesperado" (destino, 2HG).
-- Pegar ENTERO en el SQL Editor de Supabase y correr. Es UNA sola consulta (el editor muestra solo el resultado de la ultima):
-- no escribe nada. Pasame el resultado completo (o exportalo a CSV) antes de que escriba la correccion.
--
-- Columnas:  seccion | campo | origen | destino | estado
--   estado: 'IGUAL', 'DIFIERE', 'SOLO ORIGEN', 'SOLO DESTINO', 'AMBIGUO', 'AVISO' (hay algo para decidir) o '' (informativo).
with p as (
  select '5033b42b-fc22-4c90-b678-844f130a4318'::uuid as o,
         'e815e725-919e-4ca2-9f32-4daa98073957'::uuid as d
),
-- 1. draft_events, campo por campo (todas las columnas reales de la fila)
ev as (
  select '1 draft_events' as seccion, k.key as campo, k.vo as origen, k.vd as destino,
         case when k.key in ('draft_started_at','draft_ended_at','is_timed_draft','timer_packs','timer_alpha','timer_beta','timer_gamma',
                             'timer_delta','timer_rho','timer_tmin','timer_tmax','timer_color','random_seating_enabled','cube_id')
              then case when k.vo is distinct from k.vd and k.vd is not null and k.vd <> '' and k.vd <> 'false' and k.vd <> 'null'
                        then 'AVISO: el destino ya tiene dato y se pisaria' when k.vo is distinct from k.vd then 'DIFIERE (se copiaria)' else 'IGUAL' end
              when k.key in ('venue_id','scheduled_for','starting_life','turn_tracking_enabled','notes')
              then case when k.vo is distinct from k.vd then 'AVISO: DIFIERE, ¿se copia? (no es draft estricto)' else 'IGUAL' end
              else case when k.vo is distinct from k.vd then 'DIFIERE (no se toca)' else 'IGUAL' end end as estado,
         k.ord
  from p
  join lateral (
    select coalesce(a.key, b.key) as key, a.value as vo, b.value as vd,
           (select ordinal_position from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'draft_events'
              and c.column_name = coalesce(a.key, b.key)) as ord
    from jsonb_each_text((select to_jsonb(x) from public.draft_events x where x.id = p.o)) a
    full join jsonb_each_text((select to_jsonb(x) from public.draft_events x where x.id = p.d)) b on b.key = a.key
  ) k on true
),
-- 2. cantidades por tabla ligada al evento
cnt as (
  select '2 tablas del evento' as seccion, t.tabla as campo, t.co::text as origen, t.cd::text as destino,
         case when t.co = 0 and t.cd = 0 then '' when t.co > 0 and t.cd > 0 then 'AVISO: hay filas en ambos (se pisarian o duplicarian)'
              when t.co > 0 then 'SOLO ORIGEN (se copiaria)' else 'SOLO DESTINO' end as estado, 100 + t.n as ord
  from p
  cross join lateral (values
    (1, 'draft_timer_logs',           (select count(*) from public.draft_timer_logs where event_id = p.o),           (select count(*) from public.draft_timer_logs where event_id = p.d)),
    (2, 'event_seating (vigente)',    (select count(*) from public.event_seating where event_id = p.o),              (select count(*) from public.event_seating where event_id = p.d)),
    (3, 'event_seating_pending',      (select count(*) from public.event_seating_pending where event_id = p.o),      (select count(*) from public.event_seating_pending where event_id = p.d)),
    (4, 'cube_roulette_spins',        (select count(*) from public.cube_roulette_spins where event_id = p.o),        (select count(*) from public.cube_roulette_spins where event_id = p.d)),
    (5, 'event_cube_overrides',       (select count(*) from public.event_cube_overrides where event_id = p.o),       (select count(*) from public.event_cube_overrides where event_id = p.d)),
    (6, 'dice_rolls',                 (select count(*) from public.dice_rolls where event_id = p.o),                 (select count(*) from public.dice_rolls where event_id = p.d)),
    (7, 'event_color_predictions',    (select count(*) from public.event_color_predictions where event_id = p.o),    (select count(*) from public.event_color_predictions where event_id = p.d)),
    (8, 'participant_colors',         (select count(*) from public.participant_colors pc join public.event_participants e on e.id = pc.participant_id where e.event_id = p.o),
                                      (select count(*) from public.participant_colors pc join public.event_participants e on e.id = pc.participant_id where e.event_id = p.d)),
    (9, 'event_diary_entries (no se copia)', (select count(*) from public.event_diary_entries where event_id = p.o),   (select count(*) from public.event_diary_entries where event_id = p.d)),
    (10,'event_media (no se copia)',  (select count(*) from public.event_media where event_id = p.o),                (select count(*) from public.event_media where event_id = p.d)),
    (11,'pairings (no se copia)',     (select count(*) from public.pairings where event_id = p.o),                   (select count(*) from public.pairings where event_id = p.d)),
    (12,'tg_pairings 2HG (no se copia)', (select count(*) from public.tg_pairings where event_id = p.o),             (select count(*) from public.tg_pairings where event_id = p.d))
  ) t(n, tabla, co, cd)
),
-- 3. participantes mapeados por user_id (en el destino 2HG cada fila es un EQUIPO: miembro A + member_b_user_id)
us as (
  select user_id from public.event_participants, p where event_id = p.o and user_id is not null
  union select user_id from public.event_participants, p where event_id = p.d and user_id is not null
  union select member_b_user_id from public.event_participants, p where event_id = p.d and member_b_user_id is not null
),
part as (
  select '3 participantes por user_id' as seccion,
         coalesce(nullif(u.display_name, ''), u.username, u.id::text) || ' (' || us.user_id || ')' as campo,
         (select string_agg(format('part %s | %s%s | shiny=%s | colores=[%s]', e.id, e.role, case when e.left_event_at is not null then ' | SE FUE' else '' end, e.is_shiny,
                    coalesce((select string_agg(pc.color || coalesce('/' || pc.member, ''), ',') from public.participant_colors pc where pc.participant_id = e.id), '')), ' ; ')
            from public.event_participants e where e.event_id = p.o and e.user_id = us.user_id) as origen,
         (select string_agg(format('part %s | %s | %s%s | shiny=%s | colores=[%s]', e.id, e.role,
                    case when e.user_id = us.user_id then 'miembro A' else 'miembro B' end,
                    case when e.left_event_at is not null then ' | SE FUE' else '' end,
                    case when e.user_id = us.user_id then e.is_shiny else e.member_b_is_shiny end,
                    coalesce((select string_agg(pc.color || coalesce('/' || pc.member, ''), ',') from public.participant_colors pc where pc.participant_id = e.id), '')), ' ; ')
            from public.event_participants e where e.event_id = p.d and (e.user_id = us.user_id or e.member_b_user_id = us.user_id)) as destino,
         (select count(*) from public.event_participants e where e.event_id = p.o and e.user_id = us.user_id) as no,
         (select count(*) from public.event_participants e where e.event_id = p.d and (e.user_id = us.user_id or e.member_b_user_id = us.user_id)) as nd
  from p cross join us left join public.users u on u.id = us.user_id
),
part2 as (
  select seccion, campo, origen, destino,
         case when no = 1 and nd = 1 then 'IGUAL (mapeo 1 a 1)' when no = 0 then 'SOLO DESTINO' when nd = 0 then 'SOLO ORIGEN: sin lugar en el destino'
              else 'AMBIGUO: ' || no || ' fila(s) en origen y ' || nd || ' en destino' end as estado, 200 as ord
  from part
),
-- 4. equipos del destino
eq as (
  select '4 equipos del destino (2HG)' as seccion, coalesce(e.giant_name, '(sin nombre)') as campo,
         null::text as origen,
         format('part %s | A=%s | B=%s | %s', e.id,
                (select coalesce(nullif(display_name, ''), username) from public.users where id = e.user_id),
                (select coalesce(nullif(display_name, ''), username) from public.users where id = e.member_b_user_id),
                case when e.left_event_at is not null then 'SE FUE' else e.role end) as destino,
         '' as estado, 300 as ord
  from p join public.event_participants e on e.event_id = p.d
),
-- 5. sorteo de lugares (origen vs destino), asiento por asiento
seats as (
  select '5 asientos (event_seating)' as seccion, 'asiento ' || lpad(s::text, 2, '0') as campo,
         (select format('%s (%s)', (select coalesce(nullif(display_name, ''), username) from public.users where id = (x.e ->> 'user_id')::uuid), x.e ->> 'user_id')
            from public.event_seating es, jsonb_array_elements(es.seats) x(e) where es.event_id = p.o and (x.e ->> 'seat')::int = s) as origen,
         (select format('%s (%s) miembro %s', (select coalesce(nullif(display_name, ''), username) from public.users where id = (x.e ->> 'user_id')::uuid), x.e ->> 'user_id', x.e ->> 'member')
            from public.event_seating es, jsonb_array_elements(es.seats) x(e) where es.event_id = p.d and (x.e ->> 'seat')::int = s) as destino,
         '' as estado, 400 + s as ord
  from p cross join generate_series(1, 24) s
  where exists (select 1 from public.event_seating es, jsonb_array_elements(es.seats) x(e) where es.event_id in (p.o, p.d) and (x.e ->> 'seat')::int = s)
),
seatmeta as (
  select '5 asientos (event_seating)' as seccion, 'sorteo (n / sentido / publicado / vigente)' as campo,
         (select format('%s / %s / %s / %s', n, direction, published_at, is_current) from public.event_seating where event_id = p.o) as origen,
         (select format('%s / %s / %s / %s', n, direction, published_at, is_current) from public.event_seating where event_id = p.d) as destino,
         '' as estado, 399 as ord
  from p
),
-- 6. cubo
cubo as (
  select '6 cubo' as seccion, 'cube_id -> nombre' as campo,
         (select c.name from public.cubes c join public.draft_events e on e.cube_id = c.id where e.id = p.o) as origen,
         (select c.name from public.cubes c join public.draft_events e on e.cube_id = c.id where e.id = p.d) as destino, '' as estado, 500 as ord
  from p
),
-- 7. preguntas de triggers/temporadas
temp as (
  select '7 temporada' as seccion, 'temporada de draft_started_at (origen / destino)' as campo,
         (select public.season_start_at(draft_started_at)::text from public.draft_events where id = p.o) as origen,
         (select public.season_start_at(draft_started_at)::text from public.draft_events where id = p.d) as destino,
         '' as estado, 600 as ord
  from p
)
select seccion, campo, origen, destino, estado
from (
  select seccion, campo, origen, destino, estado, ord from ev
  union all select seccion, campo, origen, destino, estado, ord from cnt
  union all select seccion, campo, origen, destino, estado, ord from part2
  union all select seccion, campo, origen, destino, estado, ord from eq
  union all select seccion, campo, origen, destino, estado, ord from seatmeta
  union all select seccion, campo, origen, destino, estado, ord from seats
  union all select seccion, campo, origen, destino, estado, ord from cubo
  union all select seccion, campo, origen, destino, estado, ord from temp
) z
order by seccion, ord, campo;
