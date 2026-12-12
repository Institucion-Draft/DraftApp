-- 0165_resumen_temporada.sql
-- ESTADO: PROPUESTA, NO APLICADA. Aplicar a mano desde el SQL Editor (rol postgres), una sola vez.
--
-- COPIAR EL ARCHIVO (PowerShell). El -Encoding UTF8 es obligatorio (sin él las tildes se rompen):
--      Get-Content -Raw -Encoding UTF8 <ruta>\0165_resumen_temporada.sql | Set-Clipboard
--
-- QUÉ HACE
--   Función nueva public.season_recap(p_season_id uuid, p_preview boolean default false) -> jsonb (SECURITY DEFINER, search_path fijo,
--   solo authenticated). Alimenta el "Resumen de temporada" de la app. No crea tablas ni toca vistas; solo LEE.
--   * Acceso: exige sesión y ser miembro del workspace de la temporada (is_workspace_member). Si no, excepción 42501.
--   * Disponibilidad: la temporada debe estar cerrada (v_seasons.closed_at no nulo) y dentro de la ventana de c_window_days (21) desde
--     closed_at. Fuera de ventana o sin cerrar -> {available:false, season_id, season_name, closed_at, closes_at} y NADA más.
--   * p_preview = true SOLO lo respeta un organizador del workspace (is_workspace_organizer): saltea cierre y ventana para poder probar
--     con la temporada en curso. Para cualquier otra persona se ignora (rigen las reglas normales).
--   * Conteo base (todas las páginas salvo donde se aclara): evento oficial, no borrado, no 2HG, status <> 'cancelled', de la
--     temporada (v_event_season); partidas completadas con ganador, sin walkovers, match_type draft/tiebreak/final (sin venganzas).
--   * Devuelve datos CRUDOS ya filtrados y contados; el orden, el top N, el color preferido y el formateo los hace la app
--     (app/src/lib/seasonRecap.ts, con tests en app/scripts/season-recap.test.mjs):
--       ranking        jugadores con >=1 participación como player: puntos (v_season_points) y copas 1/2/3 y Consuelo 1001/1002/1003
--       participations eventos jugados por jugador;  total_events = eventos de la temporada
--       winrate        enfrentamientos y partidas ganadas/perdidas (v_participant_official_results / _games)
--       colors         por jugador y color (sin C): en cuántos eventos lo declaró (una vez por evento)
--       pairs          pares de jugadores con >= c_min_pair_games partidas entre sí (INCLUYE venganzas y eventos no concluidos)
--       lives          suma de life_events.delta > 0 por jugador (sesgo del Undo aceptado)
--       longest        las 5 partidas más largas (1 a 240 min) con fase y nombre del evento
--       prodec         v_season_points.prodec_* con prodec_points > 0
--   * Fase de la partida más larga: si la partida es 'tiebreak' o el pairing es stage 'bracket', se mira UN cruce del bracket
--     (LATERAL ... limit 1, no duplica): group_origin 'tiebreak'/'round_robin_first_place'/'round_robin_fourth_place' -> Desempate; si no
--     por bracket_phase (Final, Top 4 · Semifinal, Tercer puesto, Cuartos de final, Octavos de final). Resto: stage 'interzonal' ->
--     Interzonal; 'zone'/null -> Fase de grupos.
--   NO REEMPLAZA ninguna función existente (función nueva), por eso no hay md5(prosrc) que comprobar.
--
-- ANTES DE APLICAR (solo lectura)
--   select proname from pg_proc where proname in ('is_workspace_member', 'is_workspace_organizer');   -- las dos
--   select to_regclass('public.v_season_points'), to_regclass('public.v_participant_official_results'), to_regclass('public.v_participant_official_games');
--
-- CÓMO APLICARLA: pegar y correr ESTE archivo completo (una sola transacción). Es idempotente (create or replace).
--   Probarla: supabase/tests/manual/prueba-resumen-temporada.sql.
--   Recién después publicar el cliente nuevo (eas update): sin la función la pantalla muestra error.
--
-- VERIFICACIÓN POSTERIOR
--   select has_function_privilege('anon', 'public.season_recap(uuid, boolean)', 'execute') as anon,
--          has_function_privilege('authenticated', 'public.season_recap(uuid, boolean)', 'execute') as auth;   -- false, true
--
-- ROLLBACK -- NO CORRER salvo marcha atrás deliberada (la pantalla del resumen dejaría de andar).
--   drop function if exists public.season_recap(uuid, boolean);

begin;
set local lock_timeout = '3s';

do $precheck$
begin
  if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'is_workspace_member')
     or not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'is_workspace_organizer') then
    raise exception '0165: faltan is_workspace_member / is_workspace_organizer';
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
  ids as (
    select user_id from players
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
        'games_won', coalesce(g.w, 0), 'games_lost', coalesce(g.l, 0)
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
      select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'lives', lives)), '[]'::jsonb)
      from (
        select pl.user_id, sum(le.delta)::integer as lives
        from public.life_events le
        join bg on bg.match_id = le.match_id
        join pl on pl.participant_id = le.participant_id
        where le.delta > 0
        group by pl.user_id
      ) t
    ),
    'longest', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'match_id', match_id, 'seconds', secs, 'a', ua, 'b', ub, 'phase', phase, 'event_name', event_name
      ) order by secs desc, match_id), '[]'::jsonb)
      from longest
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
