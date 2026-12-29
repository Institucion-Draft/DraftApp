-- 0186: fase 3 de docs/concluir-posiciones-plan.md — "dar por concluido" para todos contra todos + top 4 y Suizo + top 4,
-- y la regla de "ido" para Suizo.
--
--   1. _topcut_positions(evento): reparte las posiciones según hasta dónde llegó el mata-mata (regla E):
--        - semis sin formar                      -> trunco: nadie suma;
--        - semis formadas, sin jugar             -> se rankean los 4 por la tabla del día: 1º el sembrado nº 1 (la cascada ya
--                                                   decidió la siembra); 2º y 3º se comparten entre quienes igualan en
--                                                   GANADOS (BO2 / Suizo: PUNTOS), escalón denso, sin que nada los parta;
--        - una semi jugada y la otra no          -> 1º ganador de la jugada, 2º el mejor sembrado de la no jugada,
--                                                   3º perdedor de la jugada;
--        - semis jugadas                         -> final jugada: real; final sin jugar: 1º el mejor sembrado de los dos;
--                                                   3º/4º jugado: real; sin jugar: el 3º queda HUÉRFANO (nadie cobra).
--      Sólo se lee event_tiebreak_bracket_matches (nunca el pairing: swiss_bo2 comparte pairing con una ronda suiza).
--      Una serie empezada sin ganador cuenta como no resuelta.
--   2. _snapshot_event_positions: para esos formatos congela _topcut_positions en lugar de la vista.
--   3. conclude_event: también concluye todos contra todos + top 4 y Suizo + top 4, desde 'playing' o 'completed'
--      (un top 4 ya 'completed' con el 3º pendiente se puede cerrar).
--   4. conclude_stale_topcut_events(días): cierre automático (por defecto 25 días) de un top 4 'completed' con el
--      campeón definido y el 3º sin jugar. Pensado para correrlo a mano o con un cron; revertible a mano.
--   5. Suizo: quien se fue. Las derrotas forzadas por irse (walkovers) no cuentan en el OMW/GW/OGW de nadie: se usa el
--      récord REAL. swiss_game_winrate y swiss_match_winrate ignoran las partidas/cruces resueltos sólo por walkover.
--      Las rondas que le faltan a quien se fue son derrotas suyas (0 puntos): no hace falta guardar nada.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor y ejecutar (una transacción). Requiere 0183 a 0185.
-- Rollback: volver a crear swiss_game_winrate / swiss_match_winrate / recalc_swiss_tiebreakers con sus cuerpos previos
--   (0035 / 0096 / 0094), _snapshot_event_positions con el cuerpo de la 0183 y conclude_event con el de la 0185;
--   drop function public._topcut_positions(uuid), public.conclude_stale_topcut_events(integer).

begin;

-- ===========================================================================
-- 5. Suizo: récord real (sin walkovers) para OMW / GW / OGW
-- ===========================================================================

-- Un cruce "forzado" es el que se resolvió sólo por walkover (alguien se fue): no hay ninguna partida real completada.
create or replace function public.swiss_pairing_is_forced(p_pairing_id uuid)
returns boolean
language sql
stable
as $$
  select exists (select 1 from public.matches m where m.pairing_id = p_pairing_id and m.is_walkover)
     and not exists (select 1 from public.matches m
                     where m.pairing_id = p_pairing_id and m.status = 'completed' and not m.is_walkover);
$$;

create or replace function public.swiss_game_winrate(p_event_id uuid, p_participant_id uuid)
returns numeric
language plpgsql
stable
as $$
declare
  v_played integer;
  v_won integer;
begin
  select count(*) into v_played
  from public.matches m
  join public.pairings p on p.id = m.pairing_id
  where p.event_id = p_event_id
    and p.swiss_round is not null
    and m.match_type = 'draft'
    and m.status = 'completed'
    and not m.is_walkover
    and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id);

  select count(*) into v_won
  from public.matches m
  join public.pairings p on p.id = m.pairing_id
  where p.event_id = p_event_id
    and p.swiss_round is not null
    and m.match_type = 'draft'
    and m.status = 'completed'
    and not m.is_walkover
    and m.winner_participant_id = p_participant_id;

  if v_played = 0 then return 0; end if;
  return v_won::numeric / v_played;
end;
$$;

create or replace function public.swiss_match_winrate(p_event_id uuid, p_participant_id uuid)
returns numeric
language plpgsql
stable
as $$
declare
  v_match_format text;
  v_played integer;
  v_won integer;
  v_resolved integer;
  v_draws integer;
  v_byes integer;
  v_max_points integer;
  v_points integer;
begin
  select match_format into v_match_format from public.draft_events where id = p_event_id;

  if v_match_format = 'bo2' then
    select count(*), count(*) filter (where p.official_winner_participant_id = p_participant_id),
           count(*) filter (where p.official_draw)
      into v_resolved, v_won, v_draws
    from public.pairings p
    where p.event_id = p_event_id
      and p.swiss_round is not null
      and (p.official_winner_participant_id is not null or p.official_draw = true)
      and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id)
      and not public.swiss_pairing_is_forced(p.id);

    select coalesce(array_length(bye_rounds, 1), 0) into v_byes
    from public.event_participants where id = p_participant_id;

    v_max_points := (v_resolved + v_byes) * 3;
    if v_max_points = 0 then return 0; end if;
    -- Mismos puntos que swiss_points_of, pero sin los cruces forzados por un abandono.
    v_points := v_won * 3 + v_draws + v_byes * 2;
    return v_points::numeric / v_max_points;
  end if;

  -- bo3/bo1: ganados / jugados REALES. El bye cuenta para los puntos pero NO para este winrate.
  select count(*) into v_played
  from public.pairings p
  where p.event_id = p_event_id
    and p.swiss_round is not null
    and p.official_winner_participant_id is not null
    and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id)
    and not public.swiss_pairing_is_forced(p.id);

  select count(*) into v_won
  from public.pairings p
  where p.event_id = p_event_id
    and p.swiss_round is not null
    and p.official_winner_participant_id = p_participant_id
    and not public.swiss_pairing_is_forced(p.id);

  if v_played = 0 then return 0; end if;
  return v_won::numeric / v_played;
end;
$$;

-- recalc_swiss_tiebreakers: igual que la 0094, pero el "tiene partidas propias" ignora los walkovers.
do $mig$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.recalc_swiss_tiebreakers(uuid)'::regprocedure);
  if position('not m.is_walkover' in v_def) > 0 then
    raise notice '0186: recalc_swiss_tiebreakers ya ignoraba walkovers.';
    return;
  end if;
  v_new := regexp_replace(v_def,
    '(and m\.status = ''completed'')(\s+and \(p\.participant_a_id = v_participant\.id)',
    '\1 and not m.is_walkover\2');
  if v_new = v_def then
    raise exception '0186: no se reconoció el cuerpo de recalc_swiss_tiebreakers (¿cambió después de la 0094?).';
  end if;
  execute v_new;
end;
$mig$;

-- ===========================================================================
-- 1. Posiciones de un mata-mata top 4 (RR + top 4, Suizo + top 4)
-- ===========================================================================

-- Métrica de la tabla: ganados (BO1/BO3) o puntos (BO2) en todos contra todos; puntos suizos en Suizo.
create or replace function public._topcut_table_points(p_event_id uuid, p_participant_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_format text;
  v_match_format text;
begin
  select competition_format, match_format into v_format, v_match_format from public.draft_events where id = p_event_id;
  if v_format = 'swiss' then
    return public.swiss_points_of(p_event_id, p_participant_id);
  end if;
  return (
    select coalesce(sum(case
      when p.official_winner_participant_id = p_participant_id then (case when v_match_format = 'bo2' then 3 else 1 end)
      when p.official_winner_participant_id is null and p.official_draw and v_match_format = 'bo2' then 1
      else 0 end), 0)::integer
    from public.pairings p
    where p.event_id = p_event_id
      and p.swiss_round is null
      and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id)
  );
end;
$$;

revoke all on function public._topcut_table_points(uuid, uuid) from public, anon, authenticated;

create or replace function public._topcut_positions(p_event_id uuid)
returns table (participant_id uuid, "position" integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_group uuid;
  v_semi_a record;
  v_semi_b record;
  v_played record;
  v_unplayed record;
  v_final record;
  v_third record;
  v_seed jsonb;
  v_w uuid;       -- ganador de la semi jugada
  v_l uuid;       -- perdedor de la semi jugada
  v_pend_a uuid;  -- los de la semi no jugada
  v_pend_b uuid;
  v_best uuid;
  v_first uuid;
  v_second uuid;
  v_third_pid uuid;
begin
  select g.id into v_group
  from public.event_tiebreak_groups g
  where g.event_id = p_event_id
    and g.group_origin in ('round_robin_topcut', 'swiss_topcut')
    and g.status <> 'superseded'
  order by g.created_at desc
  limit 1;
  if v_group is null then return; end if;   -- semis sin formar: trunco

  select jsonb_object_agg(gp.participant_id::text, gp.seed) into v_seed
  from public.event_tiebreak_group_participants gp where gp.group_id = v_group;

  select * into v_final from public.event_tiebreak_bracket_matches where group_id = v_group and bracket_phase = 'final' limit 1;
  select * into v_third from public.event_tiebreak_bracket_matches where group_id = v_group and bracket_phase = 'third_place' limit 1;

  -- Las dos semis, ordenadas por la siembra de su mejor sembrado (1v4 primero, 2v3 después).
  select * into v_semi_a from public.event_tiebreak_bracket_matches
   where group_id = v_group and bracket_phase = 'semi'
   order by least((v_seed ->> participant_a_id::text)::int, (v_seed ->> participant_b_id::text)::int), id limit 1;
  select * into v_semi_b from public.event_tiebreak_bracket_matches
   where group_id = v_group and bracket_phase = 'semi' and id <> v_semi_a.id
   order by least((v_seed ->> participant_a_id::text)::int, (v_seed ->> participant_b_id::text)::int), id limit 1;
  if v_semi_a.id is null or v_semi_b.id is null then return; end if;

  -- ---- Semis jugadas las dos: final y 3º/4º ----
  if v_semi_a.winner_participant_id is not null and v_semi_b.winner_participant_id is not null then
    declare
      v_f1 uuid := v_semi_a.winner_participant_id;
      v_f2 uuid := v_semi_b.winner_participant_id;
    begin
      if v_final.id is not null and v_final.winner_participant_id is not null then
        v_first := v_final.winner_participant_id;
        v_second := case when v_final.winner_participant_id = v_final.participant_a_id then v_final.participant_b_id else v_final.participant_a_id end;
      else
        -- Final sin jugar: 1º al mejor sembrado de los dos finalistas.
        if (v_seed ->> v_f1::text)::int <= (v_seed ->> v_f2::text)::int then
          v_first := v_f1; v_second := v_f2;
        else
          v_first := v_f2; v_second := v_f1;
        end if;
      end if;
      participant_id := v_first; "position" := 1; return next;
      participant_id := v_second; "position" := 2; return next;
      -- 3º: sólo si el partido por el 3º/4º se jugó; si no, queda huérfano.
      if v_third.id is not null and v_third.winner_participant_id is not null then
        participant_id := v_third.winner_participant_id; "position" := 3; return next;
      end if;
      return;
    end;
  end if;

  -- ---- Una semi jugada y la otra no ----
  if v_semi_a.winner_participant_id is not null or v_semi_b.winner_participant_id is not null then
    begin
      select * into v_played from public.event_tiebreak_bracket_matches
       where id = (case when v_semi_a.winner_participant_id is not null then v_semi_a.id else v_semi_b.id end);
      select * into v_unplayed from public.event_tiebreak_bracket_matches
       where id = (case when v_semi_a.winner_participant_id is not null then v_semi_b.id else v_semi_a.id end);
      v_w := v_played.winner_participant_id;
      v_l := case when v_w = v_played.participant_a_id then v_played.participant_b_id else v_played.participant_a_id end;
      v_pend_a := v_unplayed.participant_a_id;
      v_pend_b := v_unplayed.participant_b_id;
      v_best := case when (v_seed ->> v_pend_a::text)::int <= (v_seed ->> v_pend_b::text)::int then v_pend_a else v_pend_b end;
      participant_id := v_w; "position" := 1; return next;
      participant_id := v_best; "position" := 2; return next;
      participant_id := v_l; "position" := 3; return next;
      return;
    end;
  end if;

  -- ---- Semis formadas, sin jugar: la tabla del día ----
  -- 1º: el nº 1 de la siembra (la cascada ya la decidió al formar las semis). 2º y 3º: escalones densos por ganados/puntos.
  return query
  with seeds as (
    select gp.participant_id as pid, gp.seed,
           public._topcut_table_points(p_event_id, gp.participant_id) as pts
    from public.event_tiebreak_group_participants gp
    where gp.group_id = v_group
  ), champ as (
    select pid from seeds order by seed asc limit 1
  ), rest as (
    select s.pid, dense_rank() over (order by s.pts desc) as rk
    from seeds s where s.pid not in (select pid from champ)
  )
  select pid, 1 from champ
  union all
  select pid, (rk + 1)::integer from rest where rk + 1 <= 3;
end;
$$;

revoke all on function public._topcut_positions(uuid) from public, anon, authenticated;

create or replace function public._is_topcut_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.draft_events de
    where de.id = p_event_id
      and de.event_type <> 'two_headed_giant'
      and de.top_size = 4
      and de.competition_format in ('round_robin', 'swiss')
  );
$$;

revoke all on function public._is_topcut_event(uuid) from public, anon, authenticated;

-- ===========================================================================
-- 2. El congelado usa _topcut_positions para esos formatos
-- ===========================================================================
create or replace function public._snapshot_event_positions(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.event_concluded_positions where event_id = p_event_id;
  if public._is_topcut_event(p_event_id) then
    insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
    select p_event_id, ep.user_id, t.participant_id, t.position, 'topcut'
    from public._topcut_positions(p_event_id) t
    join public.event_participants ep on ep.id = t.participant_id
    where t.position between 1 and 3
    on conflict do nothing;
    return;
  end if;
  insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
  select c.event_id, c.user_id,
         (select ep.id from public.event_participants ep
          where ep.event_id = c.event_id and ep.user_id = c.user_id and ep.role = 'player' limit 1),
         c.position, 'snapshot'
  from public.v_event_final_positions_computed c
  where c.event_id = p_event_id
  on conflict do nothing;
end;
$$;

revoke all on function public._snapshot_event_positions(uuid) from public, anon, authenticated;

-- ===========================================================================
-- 3. conclude_event: top 4 y Suizo
-- ===========================================================================
create or replace function public.conclude_event(p_event_id uuid, p_champion_user_id uuid default null, p_truncated boolean default false)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event record;
  v_group_id uuid;
  v_winner uuid;
  v_champion uuid;
  v_topcut boolean;
begin
  select id, workspace_id, competition_format, top_size, status, champion_user_id, event_type
  into v_event
  from public.draft_events where id = p_event_id and deleted_at is null
  for update;

  if not found then raise exception 'Evento no encontrado.'; end if;
  if not public.can_manage_event(v_event.workspace_id, v_event.id) then
    raise exception 'No tenés permiso para concluir este evento.' using errcode = '42501';
  end if;
  if v_event.event_type = 'two_headed_giant' then
    raise exception 'Gigante de dos cabezas no se concluye por acá.';
  end if;

  v_topcut := public._is_topcut_event(p_event_id);

  -- Un top 4 ya 'completed' (final jugada, 3º pendiente) también se puede concluir; el resto sólo desde 'playing'.
  if v_event.status <> 'playing' and not (v_topcut and v_event.status = 'completed') then
    raise exception 'El evento ya no está en juego.';
  end if;

  if v_topcut then
    -- Campeón = 1º de las posiciones que se van a congelar (null si es trunco).
    select ep.user_id into v_champion
    from public._topcut_positions(p_event_id) t
    join public.event_participants ep on ep.id = t.participant_id
    where t.position = 1;
  elsif v_event.competition_format in ('knockout', 'zones_knockout') then
    select id into v_group_id from public.event_tiebreak_groups
    where event_id = p_event_id and group_origin = 'knockout_bracket' and status <> 'superseded'
    limit 1;
    if v_group_id is not null then
      select winner_participant_id into v_winner from public.event_tiebreak_bracket_matches
      where group_id = v_group_id and bracket_phase = 'final' limit 1;
      if v_winner is not null then
        select user_id into v_champion from public.event_participants where id = v_winner;
      end if;
    end if;
  elsif v_event.competition_format = 'round_robin' and v_event.top_size is null then
    if p_truncated then
      v_champion := null;
    else
      v_champion := coalesce(p_champion_user_id, v_event.champion_user_id);
      if v_champion is null then
        raise exception 'Falta el campeón: usá conclude_round_robin_by_seed.';
      end if;
      if not exists (select 1 from public.event_participants ep
                     where ep.event_id = p_event_id and ep.user_id = v_champion and ep.role = 'player') then
        raise exception 'El campeón no participa del evento.';
      end if;
    end if;
  else
    raise exception 'Este formato todavía no se puede concluir por acá.';
  end if;

  update public.draft_events
  set status = 'concluded', champion_user_id = v_champion, event_ended_at = coalesce(event_ended_at, now())
  where id = p_event_id;

  if p_truncated and not v_topcut then
    delete from public.event_concluded_positions where event_id = p_event_id;
  end if;

  return v_champion;
end;
$$;

revoke all on function public.conclude_event(uuid, uuid, boolean) from public, anon;
grant execute on function public.conclude_event(uuid, uuid, boolean) to authenticated;

-- ===========================================================================
-- 4. Cierre automático de un top 4 'completed' con el 3º pendiente
-- ===========================================================================
create or replace function public.conclude_stale_topcut_events(p_days integer default 25)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  for v_id in
    select de.id
    from public.draft_events de
    where de.status = 'completed'
      and de.deleted_at is null
      and de.champion_user_id is not null
      and de.event_ended_at is not null
      and de.event_ended_at < now() - make_interval(days => greatest(p_days, 1))
      and public._is_topcut_event(de.id)
      and exists (
        select 1 from public.event_tiebreak_groups g
        join public.event_tiebreak_bracket_matches bm on bm.group_id = g.id and bm.bracket_phase = 'third_place'
        where g.event_id = de.id and g.group_origin in ('round_robin_topcut', 'swiss_topcut')
          and g.status <> 'superseded' and bm.winner_participant_id is null
      )
  loop
    update public.draft_events set status = 'concluded' where id = v_id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.conclude_stale_topcut_events(integer) from public, anon, authenticated;
grant execute on function public.conclude_stale_topcut_events(integer) to service_role;

commit;
