-- 1 de 3 · VISTA PREVIA (sólo lee). Pegar el archivo entero en el SQL Editor de Supabase y ejecutar.
--
-- Una sola consulta. Columnas: seccion, partida, campo, antes, despues, cambia.
-- Tiene que decir "candidatos = 1". Si dice otra cosa, NO correr la corrección.
-- Las 2 partidas salen campo por campo (todas las columnas de matches): sólo cambian match_type y tiebreak_round.
-- Vidas y turnos salen como cantidad + huella (md5 de todas las filas): la corrección no los toca y lo verifica.

with cand as (
  select e.id as event_id, e.name as evento, e.scheduled_for, g.id as group_id, g.round_number,
         pr.id as pairing_id, eli.id as eli_pid, mar.id as martin_pid, bm.id as bm_id
  from public.draft_events e
  join public.event_tiebreak_groups g
    on g.event_id = e.id and g.group_origin = 'round_robin_first_place' and g.status = 'active'
  join public.event_tiebreak_group_participants geli on geli.group_id = g.id
  join public.event_participants eli on eli.id = geli.participant_id
  join public.users ueli on ueli.id = eli.user_id and (ueli.display_name ilike 'eli%' or ueli.username ilike 'eli%')
  join public.event_tiebreak_group_participants gmar on gmar.group_id = g.id and gmar.participant_id <> eli.id
  join public.event_participants mar on mar.id = gmar.participant_id
  join public.users umar on umar.id = mar.user_id and (umar.display_name ilike 'mart%' or umar.username ilike 'mart%')
  join public.pairings pr on pr.event_id = e.id
    and ((pr.participant_a_id = eli.id and pr.participant_b_id = mar.id)
      or (pr.participant_a_id = mar.id and pr.participant_b_id = eli.id))
  join public.event_tiebreak_bracket_matches bm
    on bm.group_id = g.id and bm.bracket_phase = 'final' and bm.winner_participant_id is null
  where e.is_official and e.deleted_at is null and e.competition_format = 'round_robin' and e.top_size is null
    and e.match_format = 'bo3' and e.status = 'playing' and e.champion_user_id is null
    and (select count(*) from public.event_tiebreak_group_participants x where x.group_id = g.id) = 2
    and (select count(*) from public.matches m where m.pairing_id = pr.id and m.match_type = 'revenge'
           and m.status = 'completed') = 2
    and (select count(*) from public.matches m where m.pairing_id = pr.id and m.match_type = 'revenge'
           and m.status = 'completed' and m.winner_participant_id = eli.id) = 2
    and not exists (select 1 from public.matches m where m.pairing_id = pr.id
           and (m.match_type = 'tiebreak' or m.status = 'in_progress'))
),
games as (
  select c.*, m.id as match_id, m.match_number, to_jsonb(m) as j,
         row_number() over (order by m.match_number) as n
  from cand c
  join public.matches m on m.pairing_id = c.pairing_id and m.match_type = 'revenge' and m.status = 'completed'
),
names as (
  select ep.id::text as id, coalesce(u.display_name, u.username) as name
  from public.event_participants ep join public.users u on u.id = ep.user_id
  where ep.id in (select eli_pid from cand union select martin_pid from cand)
  union all
  select u.id::text, coalesce(u.display_name, u.username)
  from public.users u
  where u.id in (select ep.user_id from public.event_participants ep join cand c on c.event_id = ep.event_id)
),
rep (orden, seccion, partida, campo, antes, despues) as (
  select 0, '0 control', '', 'candidatos', (select count(*)::text from cand), null::text
  union all
  select 1, '1 evento', '', f.campo, f.antes, f.despues
  from cand c
  join public.draft_events e on e.id = c.event_id
  cross join lateral (values
    ('nombre', e.name, e.name),
    ('fecha', e.scheduled_for::text, e.scheduled_for::text),
    ('status', e.status, 'completed (playing si quedara algún cruce sin jugar)'),
    ('champion_user_id', coalesce(e.champion_user_id::text, '-'), 'Eli'),
    ('champion_decided_by', coalesce(e.champion_decided_by, '-'), 'tiebreak'),
    ('final_pending', e.final_pending::text, 'false'),
    ('event_ended_at', coalesce(e.event_ended_at::text, '-'), 'resolución del último cruce oficial'),
    ('cruces oficiales sin jugar', (select count(*)::text from public.pairings p where p.event_id = e.id
        and p.official_winner_participant_id is null and p.official_draw is not true), 'sin cambios'),
    ('en temporada congelada', exists (select 1 from public.season_frozen_events fe where fe.event_id = e.id)::text, 'sin cambios')
  ) as f(campo, antes, despues)
  union all
  select 10 + g.n, '2 partida (matches)', 'partida ' || g.n || ' del BO3', k.key,
         coalesce(k.value, 'null') || coalesce(' (' || nm.name || ')', ''),
         case k.key when 'match_type' then 'tiebreak' when 'tiebreak_round' then g.round_number::text
           else coalesce(k.value, 'null') || coalesce(' (' || nm.name || ')', '') end
  from games g
  cross join lateral jsonb_each_text(g.j) k
  left join names nm on nm.id = k.value
  union all
  select 10 + g.n, '2 partida (datos asociados)', 'partida ' || g.n || ' del BO3', f.campo, f.valor, f.valor
  from games g
  cross join lateral (values
    ('duración', (g.j->>'ended_at')::timestamptz - (g.j->>'started_at')::timestamptz)
  ) as d(campo, v)
  cross join lateral (values
    (d.campo, d.v::text),
    ('life_events: filas', (select count(*)::text from public.life_events le where le.match_id = g.match_id)),
    ('life_events: huella', (select coalesce(md5(string_agg(to_jsonb(le)::text, '|' order by le.id)), '-')
        from public.life_events le where le.match_id = g.match_id)),
    ('vidas finales Eli / Martín', concat_ws(' / ',
        coalesce((select le.resulting_life::text from public.life_events le where le.match_id = g.match_id
          and le.participant_id = g.eli_pid order by le.occurred_at desc, le.id desc limit 1), 'inicial'),
        coalesce((select le.resulting_life::text from public.life_events le where le.match_id = g.match_id
          and le.participant_id = g.martin_pid order by le.occurred_at desc, le.id desc limit 1), 'inicial'))),
    ('match_turns: filas', (select count(*)::text from public.match_turns t where t.match_id = g.match_id)),
    ('match_turns: huella', (select coalesce(md5(string_agg(to_jsonb(t)::text, '|' order by t.id)), '-')
        from public.match_turns t where t.match_id = g.match_id))
  ) as f(campo, valor)
  union all
  select 20, '3 colores (por jugador, no por partida)', '', case when pc.participant_id = c.eli_pid then 'Eli' else 'Martín' end,
         string_agg(pc.color, '' order by pc.color), string_agg(pc.color, '' order by pc.color)
  from cand c join public.participant_colors pc on pc.participant_id in (c.eli_pid, c.martin_pid)
  group by pc.participant_id, c.eli_pid
  union all
  select 30, '4 pairing Eli-Martín', '', f.campo, f.antes, f.despues
  from cand c
  join public.pairings p on p.id = c.pairing_id
  cross join lateral (values
    ('partidas en el pairing', (select count(*)::text from public.matches m where m.pairing_id = p.id), 'sin cambios'),
    ('venganzas jugadas', (select count(*)::text from public.matches m where m.pairing_id = p.id
        and m.match_type = 'revenge' and m.status = 'completed'), '0'),
    ('official_winner_participant_id', coalesce(p.official_winner_participant_id::text, '-'), 'sin cambios'),
    ('tiebreak_winner_participant_id', coalesce(p.tiebreak_winner_participant_id::text, '-'), 'Eli'),
    ('super_cup_winner_participant_id', coalesce(p.super_cup_winner_participant_id::text, '-'), '- (sin venganzas no hay Súper Copa)'),
    ('revenge_cup_winner_participant_id', coalesce(p.revenge_cup_winner_participant_id::text, '-'), 'sin cambios')
  ) as f(campo, antes, despues)
  union all
  select 40, '5 grupo de desempate', '', 'status', 'active', 'resolved' from cand
  union all
  select 41, '6 llave (final)', '', 'ganador', 'sin ganador', 'Eli' from cand
  union all
  -- Todo lo que apunta a una partida. Sólo debería haber life_events, match_turns y season_special_unlocks.
  select 50, '7 tablas que referencian matches', '', con.conrelid::regclass::text, pg_get_constraintdef(con.oid), 'no se toca'
  from pg_constraint con
  where con.contype = 'f' and con.confrelid = 'public.matches'::regclass
)
select seccion, partida, campo, antes, despues,
       case when despues is null or despues in (antes, 'sin cambios', 'no se toca') then '' else 'SÍ' end as cambia
from rep
order by orden, seccion desc, campo;
