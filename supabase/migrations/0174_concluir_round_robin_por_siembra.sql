-- 0174: "Dar por concluido" un todos contra todos sin top reparte igual que el desempate de 1er puesto jugado.
--
-- La app (concludeRoundRobin.ts) ordena a los empatados con el mismo criterio que la tabla y la siembra
-- (resolveTieGroup) y llama a conclude_round_robin_by_seed, que:
--   * usa el grupo de desempate activo (con su siembra) o lo crea con el orden recibido;
--   * resuelve cada cruce que falte a favor del mejor sembrado (lo ya jugado se respeta);
--   * deja el grupo 'resolved' y el evento 'concluded' con champion_decided_by='tiebreak'.
-- Resultado: campeón = seed 1, 2º = el finalista que pierde, los perdedores de semi comparten el 3º.
--
-- Además:
--   * event_tiebreak_bracket_matches.is_simulated y event_tiebreak_groups.concluded_by_seed marcan lo que no
--     se jugó. Los cruces simulados definen posiciones y copas pero no cuentan como resultado en:
--       estadísticas: v_participant_official_results (y con ella el resumen de temporada), v_player_workspace_stats,
--         v_season_player_stats, v_head_to_head_stats, v_player_streaks;
--       analytics: analytics_private.v_enfrentamientos_base, v_partidas_base;
--       logros: achv_participant_outcomes, achv_comeback_rows, achv_eval_merecido.
--   * v_rr_no_top_regular_rank y su copia _live: en un grupo concluido por siembra, los que disputaron el 1º
--     van primero y en el orden del bracket aunque tengan cruces regulares sin jugar (winrates distintos).
--     En cualquier otro evento el ranking no cambia.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
-- Requiere 0171/0172. Aplicar ANTES de publicar la app nueva (la app vieja sigue andando igual).
-- No toca datos.
--
-- Rollback (NO CORRER salvo que se quiera volver atrás; primero volver a la app anterior):
--   drop function if exists public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]);
--   las vistas y funciones de estadísticas/analytics/logros: volver a crearlas cambiando la subconsulta
--   "(select * ... where not is_simulated)" por la tabla (pg_get_viewdef / pg_get_functiondef);
--   las dos vistas: create or replace view ... con pg_get_viewdef, quedándose sólo con la subconsulta interna "b";
--   drop function if exists public.rr_seed_dispute_tier(uuid, uuid);
--   las columnas is_simulated / concluded_by_seed pueden quedar (no las lee nada más).

begin;

alter table public.event_tiebreak_bracket_matches add column if not exists is_simulated boolean not null default false;
alter table public.event_tiebreak_groups add column if not exists concluded_by_seed boolean not null default false;

-- Lugar en la disputa del 1er puesto de un grupo concluido por siembra: 1 = perdió la final, 2 = perdió una semi.
-- NULL para cualquier otro caso (incluido el campeón, que el ranking ya deja afuera).
create or replace function public.rr_seed_dispute_tier(p_event_id uuid, p_participant_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select min(case bm.bracket_phase when 'final' then 1 else 2 end)
  from public.event_tiebreak_groups g
  join public.event_tiebreak_bracket_matches bm on bm.group_id = g.id
  where g.event_id = p_event_id
    and g.group_origin = 'round_robin_first_place'
    and g.status = 'resolved'
    and g.concluded_by_seed
    and bm.bracket_phase in ('semi', 'final')
    and bm.winner_participant_id is not null
    and p_participant_id in (bm.participant_a_id, bm.participant_b_id)
    and p_participant_id <> bm.winner_participant_id;
$$;

revoke all on function public.rr_seed_dispute_tier(uuid, uuid) from public;
grant execute on function public.rr_seed_dispute_tier(uuid, uuid) to anon, authenticated, service_role;

do $mig$
declare
  v_name text;
  v_def text;
  v_opts text[];
  v_opt text;
begin
  foreach v_name in array array['v_rr_no_top_regular_rank', 'v_rr_no_top_regular_rank_live'] loop
    v_def := regexp_replace(pg_get_viewdef(('public.' || v_name)::regclass, true), ';\s*$', '');
    if position('rr_seed_dispute_tier' in v_def) > 0 then
      raise notice '0174: % ya estaba actualizada.', v_name;
      continue;
    end if;

    select c.reloptions into v_opts from pg_class c where c.oid = ('public.' || v_name)::regclass;
    execute format(
      'create or replace view public.%I as
       select b.participant_id, b.user_id, b.event_id, b.workspace_id,
         dense_rank() over (
           partition by b.event_id
           order by t.tier asc nulls last, (case when t.tier is null then b.pos_rank else 0 end) asc
         ) as pos_rank
       from (%s) b
       cross join lateral (select public.rr_seed_dispute_tier(b.event_id, b.participant_id) as tier) t',
      v_name, v_def);
    foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
      execute format('alter view public.%I set (%s)', v_name, v_opt);
    end loop;
  end loop;
end;
$mig$;

-- Un cruce simulado sólo define posiciones y copas: no es un resultado para estadísticas, analytics ni logros.
-- En cada consumidor se reemplaza la tabla por la tabla sin los simulados, sobre la definición viva.
do $sim$
declare
  c_re constant text := '(from|join)(\s+)(?:public\.)?event_tiebreak_bracket_matches(\s+)(bm\w*)';
  c_new constant text := '\1\2(select * from public.event_tiebreak_bracket_matches where not is_simulated)\3\4';
  v_name text;
  v_oid oid;
  v_def text;
  v_opts text[];
  v_opt text;
begin
  -- Vistas. Las de analytics_private sólo si la 0155 está aplicada.
  foreach v_name in array array[
    'public.v_participant_official_results', 'public.v_player_workspace_stats', 'public.v_season_player_stats',
    'public.v_head_to_head_stats', 'public.v_player_streaks',
    'analytics_private.v_enfrentamientos_base', 'analytics_private.v_partidas_base'
  ] loop
    v_oid := to_regclass(v_name);
    if v_oid is null then
      if v_name like 'public.%' then raise exception '0174: falta la vista %.', v_name; end if;
      raise notice '0174: % no existe; se saltea.', v_name;
      continue;
    end if;
    v_def := regexp_replace(pg_get_viewdef(v_oid, true), ';\s*$', '');
    if position('is_simulated' in v_def) > 0 then continue; end if;
    if v_def !~* c_re then raise exception '0174: % no tiene la forma esperada. Nada quedó aplicado.', v_name; end if;

    select c.reloptions into v_opts from pg_class c where c.oid = v_oid;
    execute format('create or replace view %s as %s', v_name, regexp_replace(v_def, c_re, c_new, 'gi'));
    foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
      execute format('alter view %s set (%s)', v_name, v_opt);
    end loop;
  end loop;

  -- Logros.
  foreach v_name in array array[
    'public.achv_participant_outcomes(uuid,uuid)', 'public.achv_comeback_rows', 'public.achv_eval_merecido'
  ] loop
    if position('(' in v_name) > 0 then
      v_oid := to_regprocedure(v_name);
    else
      v_oid := to_regproc(v_name);
    end if;
    if v_oid is null then raise exception '0174: falta la función %.', v_name; end if;
    v_def := pg_get_functiondef(v_oid);
    if position('is_simulated' in v_def) > 0 then continue; end if;
    if v_def !~* c_re then raise exception '0174: % no tiene la forma esperada. Nada quedó aplicado.', v_name; end if;
    execute regexp_replace(v_def, c_re, c_new, 'gi');
  end loop;
end;
$sim$;

-- p_matches / p_tied_ordered: mismo formato que create_round_robin_first_place_tiebreak_group (cada partido va
-- después de los que lo alimentan). Se ignoran si ya hay un grupo de desempate activo: manda su siembra.
create or replace function public.conclude_round_robin_by_seed(p_event_id uuid, p_matches jsonb, p_tied_ordered uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event record;
  v_group_id uuid;
  v_matches jsonb;
  v_size integer;
  v_i integer;
  v_match jsonb;
  v_a uuid;
  v_b uuid;
  v_phase text;
  v_row_id uuid;
  v_winner uuid;
  v_champion uuid;
  v_champion_user uuid;
begin
  select id, workspace_id, competition_format, top_size, status, champion_user_id
  into v_event
  from public.draft_events where id = p_event_id and deleted_at is null
  for update;

  if not found then raise exception 'Evento no encontrado.'; end if;
  if not public.can_manage_event(v_event.workspace_id, v_event.id) then
    raise exception 'No tenés permiso para concluir este evento.' using errcode = '42501';
  end if;
  if v_event.competition_format <> 'round_robin' or v_event.top_size is not null then
    raise exception 'Sólo aplica a todos contra todos sin top.';
  end if;
  if v_event.status <> 'playing' or v_event.champion_user_id is not null then
    raise exception 'El evento ya no está en juego o ya tiene campeón.';
  end if;

  select id, pending_bracket_matches into v_group_id, v_matches
  from public.event_tiebreak_groups
  where event_id = p_event_id and group_origin = 'round_robin_first_place' and status = 'active'
  order by round_number desc limit 1;

  if v_group_id is null then
    v_size := cardinality(p_tied_ordered);
    if v_size is null or v_size < 2 or v_size > 4
       or (select count(distinct u) from unnest(p_tied_ordered) u) <> v_size
       or (select count(*) from public.event_participants ep
           where ep.id = any(p_tied_ordered) and ep.event_id = p_event_id
             and ep.role = 'player' and ep.left_event_at is null) <> v_size then
      raise exception 'Grupo de empatados inválido.';
    end if;
    if p_matches is null or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) = 0 then
      raise exception 'Faltan los cruces del desempate.';
    end if;
    v_matches := p_matches;

    -- Restos de desempates de formatos viejos: no tienen que seguir activos en un evento concluido.
    update public.event_tiebreak_groups set status = 'superseded'
    where event_id = p_event_id and status = 'active';

    insert into public.event_tiebreak_groups
      (event_id, round_number, group_type, group_origin, status, pending_bracket_matches)
    select p_event_id, coalesce(max(round_number), 0) + 1, 'fourth_place', 'round_robin_first_place', 'active', v_matches
    from public.event_tiebreak_groups where event_id = p_event_id
    returning id into v_group_id;

    insert into public.event_tiebreak_group_participants (group_id, participant_id, user_id, seed)
    select v_group_id, ep.id, ep.user_id, t.seed
    from unnest(p_tied_ordered) with ordinality as t(pid, seed)
    join public.event_participants ep on ep.id = t.pid;
  end if;

  for v_i in 0 .. jsonb_array_length(v_matches) - 1 loop
    v_match := v_matches -> v_i;
    v_a := (v_match->'a'->>'participantId')::uuid;
    v_b := (v_match->'b'->>'participantId')::uuid;
    if v_a is null or v_b is null then
      raise exception 'El cuadro del desempate está incompleto.';
    end if;
    v_phase := case when v_match->>'winnerAdvancesTo' = 'final_4th' then 'final' else 'semi' end;

    v_row_id := null;
    v_winner := null;
    select id, winner_participant_id into v_row_id, v_winner
    from public.event_tiebreak_bracket_matches
    where group_id = v_group_id
      and ((participant_a_id = v_a and participant_b_id = v_b) or (participant_a_id = v_b and participant_b_id = v_a))
    limit 1;

    if v_winner is null then
      -- Gana el mejor sembrado; quien abandonó no le gana a quien sigue.
      select ep.id into v_winner
      from public.event_participants ep
      left join public.event_tiebreak_group_participants gp on gp.group_id = v_group_id and gp.participant_id = ep.id
      where ep.id in (v_a, v_b)
      order by (ep.left_event_at is not null), gp.seed asc nulls last
      limit 1;

      if v_row_id is null then
        insert into public.event_tiebreak_bracket_matches
          (group_id, bracket_phase, participant_a_id, participant_b_id, winner_participant_id, resolved_at, is_simulated)
        values (v_group_id, v_phase, v_a, v_b, v_winner, now(), true);
      else
        update public.event_tiebreak_bracket_matches
        set winner_participant_id = v_winner, resolved_at = now(), is_simulated = true
        where id = v_row_id;
      end if;
    end if;

    if v_phase = 'final' then v_champion := v_winner; end if;

    select jsonb_agg(
      jsonb_build_object(
        'round', elem->'round',
        'a', case when (elem->'a'->>'winnerOfMatch')::integer = v_i
                  then jsonb_build_object('participantId', v_winner::text) else elem->'a' end,
        'b', case when (elem->'b'->>'winnerOfMatch')::integer = v_i
                  then jsonb_build_object('participantId', v_winner::text) else elem->'b' end,
        'winnerAdvancesTo', elem->'winnerAdvancesTo'
      ) order by ord)
    into v_matches
    from jsonb_array_elements(v_matches) with ordinality as x(elem, ord);
  end loop;

  if v_champion is null then raise exception 'El cuadro del desempate no tiene final.'; end if;
  select user_id into v_champion_user from public.event_participants where id = v_champion;

  perform public.link_bracket_matches_to_pairings(v_group_id);

  update public.event_tiebreak_groups
  set pending_bracket_matches = v_matches, status = 'resolved', resolved_at = now(), concluded_by_seed = true
  where id = v_group_id;

  update public.draft_events
  set status = 'concluded', champion_user_id = v_champion_user, champion_decided_by = 'tiebreak',
      event_ended_at = now(), final_pending = false
  where id = p_event_id;

  return v_champion_user;
end;
$$;

revoke all on function public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]) to authenticated;

commit;
