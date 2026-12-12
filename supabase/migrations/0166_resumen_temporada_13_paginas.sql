-- 0166_resumen_temporada_13_paginas.sql
-- ESTADO: PROPUESTA, NO APLICADA. Aplicar a mano desde el SQL Editor (rol postgres), DESPUÉS de la 0165.
--
-- COPIAR EL ARCHIVO (PowerShell). El -Encoding UTF8 es obligatorio (sin él las tildes se rompen):
--      Get-Content -Raw -Encoding UTF8 <ruta>\0166_resumen_temporada_13_paginas.sql | Set-Clipboard
--
-- QUÉ HACE
--   create or replace de public.season_recap(uuid, boolean) (0165): misma firma, mismas reglas de acceso y disponibilidad,
--   mismas claves de antes, y agrega las de las páginas nuevas. Solo LEE; no toca tablas, vistas ni otras funciones.
--     per_draft            puntos (v_season_points) y drafts (v_season_player_stats.completed_events_as_player), como la tabla de temporada
--     inscriptions         inscripciones a eventos oficiales no cancelados, concluidos o no, INCLUYE 2HG (+ total_inscription_events)
--     winrate[].events     eventos que aportaron enfrentamientos o partidas a ese winrate (los DATOS del winrate no cambian)
--     lives                vidas ganadas y partidas oficiales con registro en life_events, sin 2HG
--     combos, total_decks  combinaciones de colores de los mazos (sin incoloro)
--     achievement_players, achievements   achievement_unlocks de la temporada (season_id), solo jugadores de la temporada
--     cubes, venues        draft_events.cube_id / venue_id sobre el mismo conjunto que inscriptions
--   Logro secreto (achievement_definitions.is_secret, se lee con to_jsonb porque la columna no está en las migraciones
--   del repo): si quien mira no lo desbloqueó, no viajan nombre ni code.
--   Es idempotente (create or replace). Aplicar ANTES de publicar el cliente nuevo.
--
-- VERIFICACIÓN POSTERIOR
--   select has_function_privilege('anon', 'public.season_recap(uuid, boolean)', 'execute') as anon,
--          has_function_privilege('authenticated', 'public.season_recap(uuid, boolean)', 'execute') as auth;   -- false, true
--
-- ROLLBACK -- NO CORRER salvo marcha atrás deliberada: volver a correr la 0165 completa (repone la versión anterior de la
--   función; el cliente de 13 páginas dejaría de andar).

begin;
set local lock_timeout = '3s';

do $precheck$
begin
  if to_regprocedure('public.season_recap(uuid, boolean)') is null then
    raise exception '0166: falta season_recap (aplicar primero la 0165)';
  end if;
  if to_regclass('public.v_season_player_stats') is null or to_regclass('public.achievement_unlocks') is null then
    raise exception '0166: faltan v_season_player_stats / achievement_unlocks';
  end if;
end;
$precheck$;

create or replace function public.season_recap(p_season_id uuid, p_preview boolean default false)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  -- CONSTANTES (únicas): ventana de disponibilidad desde el cierre y mínimo de partidas entre dos jugadores.
  c_window_days    constant integer := 21;
  c_min_pair_games constant integer := 8;
  v_ws        uuid;
  v_name      text;
  v_closed_at timestamptz;
  v_closes_at timestamptz;
  v_preview   boolean := false;
  v_result    jsonb;
begin
  if auth.uid() is null then
    raise exception 'season_recap: sin sesión' using errcode = '42501';
  end if;

  select s.workspace_id, s.name, s.closed_at
    into v_ws, v_name, v_closed_at
  from public.v_seasons s
  where s.season_id = p_season_id;

  if v_ws is null then
    raise exception 'season_recap: temporada inexistente' using errcode = 'P0002';
  end if;
  if not public.is_workspace_member(v_ws) then
    raise exception 'season_recap: no sos miembro del workspace' using errcode = '42501';
  end if;

  v_closes_at := case when v_closed_at is null then null else v_closed_at + make_interval(days => c_window_days) end;
  v_preview := coalesce(p_preview, false) and public.is_workspace_organizer(v_ws);

  if not v_preview and (v_closed_at is null or now() >= v_closes_at) then
    return jsonb_build_object(
      'available', false,
      'season_id', p_season_id,
      'season_name', v_name,
      'closed_at', v_closed_at,
      'closes_at', v_closes_at
    );
  end if;

  with ev as (
    select de.id as event_id, de.name as event_name
    from public.v_event_season es
    join public.draft_events de on de.id = es.event_id
    where es.season_id = p_season_id
      and de.is_official = true
      and de.deleted_at is null
      and de.event_type <> 'two_headed_giant'
      and de.status <> 'cancelled'
  ),
  pl as (
    select ep.id as participant_id, ep.user_id, ep.event_id
    from public.event_participants ep
    join ev on ev.event_id = ep.event_id
    where ep.role = 'player'
  ),
  players as (
    select user_id, count(distinct event_id)::integer as events
    from pl
    group by user_id
  ),
  -- Partidas completadas con ganador, sin walkover. Incluye venganzas (para los pares); bg las saca.
  pg as (
    select m.id as match_id, m.pairing_id, m.match_type, m.winner_participant_id, m.started_at, m.ended_at,
           p.event_id, p.stage, p.participant_a_id, p.participant_b_id
    from public.matches m
    join public.pairings p on p.id = m.pairing_id
    join ev on ev.event_id = p.event_id
    where m.status = 'completed'
      and m.winner_participant_id is not null
      and m.is_walkover is not true
      and m.match_type in ('draft', 'tiebreak', 'final', 'revenge')
  ),
  bg as (select * from pg where match_type <> 'revenge'),
  pairs as (
    select least(a.user_id, b.user_id) as ua,
           greatest(a.user_id, b.user_id) as ub,
           count(*)::integer as total,
           (count(*) filter (where w.user_id = least(a.user_id, b.user_id)))::integer as wins_a
    from pg
    join pl a on a.participant_id = pg.participant_a_id
    join pl b on b.participant_id = pg.participant_b_id
    join pl w on w.participant_id = pg.winner_participant_id
    where a.user_id <> b.user_id
    group by 1, 2
    having count(*) >= c_min_pair_games
  ),
  longest as (
    select x.match_id, x.secs, x.ua, x.ub, x.event_name, x.phase
    from (
      select bg.match_id,
             extract(epoch from (bg.ended_at - bg.started_at))::integer as secs,
             a.user_id as ua, b.user_id as ub, ev.event_name,
             case
               when br.group_origin in ('tiebreak', 'round_robin_first_place', 'round_robin_fourth_place') then 'Desempate'
               when br.bracket_phase = 'final' then 'Final'
               when br.bracket_phase = 'semi' then 'Top 4 · Semifinal'
               when br.bracket_phase = 'third_place' then 'Tercer puesto'
               when br.bracket_phase = 'quarter' then 'Cuartos de final'
               when br.bracket_phase = 'round_of_16' then 'Octavos de final'
               when bg.match_type = 'tiebreak' then 'Desempate'
               when bg.stage = 'bracket' then 'Cuadro final'
               when bg.stage = 'interzonal' then 'Interzonal'
               else 'Fase de grupos'
             end as phase
      from bg
      join ev on ev.event_id = bg.event_id
      join pl a on a.participant_id = bg.participant_a_id
      join pl b on b.participant_id = bg.participant_b_id
      left join lateral (
        select bm.bracket_phase, g.group_origin
        from public.event_tiebreak_bracket_matches bm
        join public.event_tiebreak_groups g on g.id = bm.group_id
        where bm.pairing_id = bg.pairing_id
          and (bg.match_type = 'tiebreak' or bg.stage = 'bracket')
        order by bm.created_at desc, bm.id
        limit 1
      ) br on true
      where bg.ended_at is not null
        and bg.ended_at - bg.started_at between interval '1 minute' and interval '240 minutes'
    ) x
    order by x.secs desc, x.match_id
    limit 5
  ),
  -- Regla de INSCRIPCIONES (páginas 3 y 13): como ev pero INCLUYENDO 2HG. Solo eventos con draft arrancado
  -- (la pertenencia a la temporada se calcula con draft_started_at).
  ev_all as (
    select de.id as event_id, de.cube_id, de.venue_id
    from public.v_event_season es
    join public.draft_events de on de.id = es.event_id
    where es.season_id = p_season_id
      and de.is_official = true
      and de.deleted_at is null
      and de.status <> 'cancelled'
  ),
  -- En 2HG el segundo integrante de la pareja vive en member_b_user_id de la misma fila.
  ins as (
    select u.user_id, count(distinct u.event_id)::integer as events
    from (
      select ep.user_id, ep.event_id
      from public.event_participants ep join ev_all e on e.event_id = ep.event_id
      where ep.role = 'player'
      union all
      select ep.member_b_user_id, ep.event_id
      from public.event_participants ep join ev_all e on e.event_id = ep.event_id
      where ep.role = 'player' and ep.member_b_user_id is not null
    ) u
    group by u.user_id
  ),
  -- Un mazo = una participación que declaró al menos un color (sin contar el incoloro C).
  decks as (
    select pl.participant_id, pl.event_id,
           string_agg(pc.color, '' order by array_position(array['W','U','B','R','G'], pc.color)) as combo
    from pl
    join public.participant_colors pc on pc.participant_id = pl.participant_id
    where pc.color in ('W','U','B','R','G')
    group by pl.participant_id, pl.event_id
  ),
  -- Partidas oficiales con registro de vida (life_events) y las vidas ganadas por cada participante en ellas.
  tracked as (
    select bg.match_id, bg.participant_a_id, bg.participant_b_id
    from bg
    where exists (select 1 from public.life_events le where le.match_id = bg.match_id)
  ),
  life_games as (
    select pl.user_id, count(*)::integer as games, coalesce(sum(g.gained), 0)::integer as lives
    from tracked t
    join pl on pl.participant_id in (t.participant_a_id, t.participant_b_id)
    left join lateral (
      select sum(le.delta) as gained
      from public.life_events le
      where le.match_id = t.match_id and le.participant_id = pl.participant_id and le.delta > 0
    ) g on true
    group by pl.user_id
  ),
  -- Logros de la temporada (achievement_unlocks.season_id), solo de jugadores de la temporada. Una vez por jugador y logro.
  unl as (
    select distinct u.user_id, u.achievement_id
    from public.achievement_unlocks u
    join public.achievement_definitions d on d.id = u.achievement_id and d.is_active
    where u.season_id = p_season_id
      and u.user_id in (select user_id from players)
  ),
  ids as (
    select user_id from players
    union select user_id from ins
    union select user_id from public.v_season_points where season_id = p_season_id and prodec_points > 0
    union select ua from longest union select ub from longest
  )
  select jsonb_build_object(
    'available', true,
    'preview', v_preview and (v_closed_at is null or now() >= v_closes_at),
    'season_id', p_season_id,
    'season_name', v_name,
    'closed_at', v_closed_at,
    'closes_at', v_closes_at,
    'min_pair_games', c_min_pair_games,
    'total_events', (select count(*) from ev),
    'users', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'name', coalesce(nullif(u.display_name, ''), u.username, 'Jugador'))), '[]'::jsonb)
      from public.users u where u.id in (select user_id from ids)
    ),
    'ranking', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', pp.user_id,
        'points', coalesce(sp.points, 0),
        'first', coalesce(c.f1, 0), 'second', coalesce(c.f2, 0), 'third', coalesce(c.f3, 0),
        'c_first', coalesce(c.k1, 0), 'c_second', coalesce(c.k2, 0), 'c_third', coalesce(c.k3, 0)
      )), '[]'::jsonb)
      from players pp
      left join public.v_season_points sp on sp.season_id = p_season_id and sp.user_id = pp.user_id
      left join (
        select user_id,
               (count(*) filter (where position = 1))::integer as f1,
               (count(*) filter (where position = 2))::integer as f2,
               (count(*) filter (where position = 3))::integer as f3,
               (count(*) filter (where position = 1001))::integer as k1,
               (count(*) filter (where position = 1002))::integer as k2,
               (count(*) filter (where position = 1003))::integer as k3
        from public.v_season_positions where season_id = p_season_id
        group by user_id
      ) c on c.user_id = pp.user_id
    ),
    'participations', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'events', events)), '[]'::jsonb) from players
    ),
    'winrate', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', pp.user_id,
        'pairings_won', coalesce(r.w, 0), 'pairings_lost', coalesce(r.l, 0),
        'games_won', coalesce(g.w, 0), 'games_lost', coalesce(g.l, 0),
        'events', coalesce(n.events, 0)
      )), '[]'::jsonb)
      from players pp
      left join (
        select r.user_id, (count(*) filter (where r.won))::integer as w, (count(*) filter (where not r.won))::integer as l
        from public.v_participant_official_results r
        join ev on ev.event_id = r.event_id
        group by r.user_id
      ) r on r.user_id = pp.user_id
      left join (
        select r.user_id, (count(*) filter (where r.won))::integer as w, (count(*) filter (where not r.won))::integer as l
        from public.v_participant_official_games r
        join ev on ev.event_id = r.event_id
        group by r.user_id
      ) g on g.user_id = pp.user_id
      left join (
        select t.user_id, count(distinct t.event_id)::integer as events
        from (
          select user_id, event_id from public.v_participant_official_results
          union all
          select user_id, event_id from public.v_participant_official_games
        ) t
        join ev on ev.event_id = t.event_id
        group by t.user_id
      ) n on n.user_id = pp.user_id
    ),
    'colors', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'color', color, 'events', n)), '[]'::jsonb)
      from (
        select pl.user_id, pc.color, count(distinct pl.event_id)::integer as n
        from pl
        join public.participant_colors pc on pc.participant_id = pl.participant_id
        where pc.color <> 'C'
        group by pl.user_id, pc.color
      ) t
    ),
    'pairs', (
      select coalesce(jsonb_agg(jsonb_build_object('a', ua, 'b', ub, 'total', total, 'a_wins', wins_a, 'b_wins', total - wins_a)), '[]'::jsonb)
      from pairs
    ),
    'lives', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'lives', lives, 'games', games)), '[]'::jsonb)
      from life_games
    ),
    'longest', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'match_id', match_id, 'seconds', secs, 'a', ua, 'b', ub, 'phase', phase, 'event_name', event_name
      ) order by secs desc, match_id), '[]'::jsonb)
      from longest
    ),
    'per_draft', (
      -- Mismo denominador que la tabla de temporada: v_season_player_stats.completed_events_as_player; puntos: v_season_points.
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', st.user_id, 'points', coalesce(sp.points, 0), 'drafts', st.completed_events_as_player
      )), '[]'::jsonb)
      from public.v_season_player_stats st
      left join public.v_season_points sp on sp.season_id = st.season_id and sp.user_id = st.user_id
      where st.season_id = p_season_id and st.completed_events_as_player > 0
    ),
    'total_inscription_events', (select count(*) from ev_all),
    'inscriptions', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'events', events)), '[]'::jsonb) from ins
    ),
    'total_decks', (select count(*) from decks),
    'combos', (
      select coalesce(jsonb_agg(jsonb_build_object('combo', combo, 'decks', n, 'events', e)), '[]'::jsonb)
      from (
        select combo, count(*)::integer as n, count(distinct event_id)::integer as e
        from decks group by combo
      ) t
    ),
    'achievement_players', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'count', n)), '[]'::jsonb)
      from (select user_id, count(*)::integer as n from unl group by user_id) t
    ),
    'achievements', (
      -- Logro secreto que quien mira no desbloqueó: no viajan ni el nombre ni el code (mismo criterio que la app).
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id,
        'code', case when h.hidden then null else d.code end,
        'name', case when h.hidden then null else d.name end,
        'sort_order', d.sort_order,
        'holders', t.n
      )), '[]'::jsonb)
      from (select achievement_id, count(*)::integer as n from unl group by achievement_id) t
      join public.achievement_definitions d on d.id = t.achievement_id
      cross join lateral (
        select coalesce((to_jsonb(d) ->> 'is_secret')::boolean, false)
               and not exists (select 1 from public.achievement_unlocks mine
                               where mine.season_id = p_season_id and mine.user_id = auth.uid() and mine.achievement_id = d.id) as hidden
      ) h
    ),
    'cubes', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'events', n)), '[]'::jsonb)
      from (
        select c.id, c.name, count(*)::integer as n
        from ev_all e join public.cubes c on c.id = e.cube_id
        group by c.id, c.name
      ) t
    ),
    'venues', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'events', n)), '[]'::jsonb)
      from (
        select v.id, v.name, count(*)::integer as n
        from ev_all e join public.venues v on v.id = e.venue_id
        group by v.id, v.name
      ) t
    ),
    'prodec', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', user_id, 'points', prodec_points,
        'first', prodec_first, 'second', prodec_second, 'third', prodec_third
      )), '[]'::jsonb)
      from public.v_season_points where season_id = p_season_id and prodec_points > 0
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.season_recap(uuid, boolean) from public;
revoke all on function public.season_recap(uuid, boolean) from anon;
grant execute on function public.season_recap(uuid, boolean) to authenticated;

commit;
