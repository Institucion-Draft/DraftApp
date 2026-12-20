-- 0170: la fase siguiente de un todos contra todos se libera cuando los cruces pendientes son IRRELEVANTES.
--
-- Antes: el desempate de 1er puesto, el desempate de 4to y el top 4 exigían 0 cruces pendientes. Ahora alcanza
-- con que ningún resultado posible de los pendientes cambie quiénes clasifican ni quiénes quedan empatados en
-- el corte. Los cruces pendientes siguen siendo oficiales y jugables.
--
--   * rr_has_pending: ¿queda algún cruce sin resolver? (no cuenta el cruce entre dos que se fueron).
--   * rr_first_place_settled_leaders: líderes definitivos del 1er puesto (NULL si algún pendiente es relevante).
--   * rr_release_guard: defensa en el servidor para top 4 / desempate de 4to (condición necesaria por puntos;
--     los criterios finos de desempate los evalúa la app, igual que hasta ahora: ver evaluatePendingRelease
--     en app/src/lib/podium.ts).
--   * compute_event_champion_impl y las tres funciones *_impl que arman la fase siguiente: usan lo anterior.
--   * rr_defer_completion: si el desempate o la final definen campeón con cruces todavía sin jugar, el evento
--     queda 'playing' con campeón y pasa a 'completed' al jugarse el último (o con "Dar por concluido").
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
-- Aplicar ANTES de publicar la app nueva, y publicarla enseguida: la app vieja sigue andando, pero su "Dar por
-- concluido" recalcula el campeón aunque ya lo haya definido un desempate.
-- No toca datos.
--
-- Rollback (NO CORRER salvo que se quiera volver al comportamiento anterior):
--   drop trigger if exists rr_defer_completion on public.draft_events;
--   volver a crear compute_event_champion_impl(uuid) con la definición de 0154, y
--   create_round_robin_first_place_tiebreak_group_impl, create_fourth_place_tiebreak_group_impl(uuid,jsonb,uuid[])
--   y create_round_robin_top4_bracket_impl con las de 0149;
--   drop function if exists public.rr_player_totals(uuid), public.rr_defer_completion(), public.rr_release_guard(uuid,uuid[],uuid[]),
--     public.rr_first_place_settled_leaders(uuid), public.rr_has_pending(uuid);

begin;

create or replace function public.rr_has_pending(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.pairings p
    join public.event_participants a on a.id = p.participant_a_id
    join public.event_participants b on b.id = p.participant_b_id
    where p.event_id = p_event_id
      and p.official_winner_participant_id is null
      and p.official_draw is not true
      and (a.left_event_at is null or b.left_event_at is null)
  );
$$;

-- Puntos (BO2: 3/1/0; si no, 1 por cruce ganado), jugados y pendientes de cada jugador activo.
create or replace function public.rr_player_totals(p_event_id uuid)
returns table (participant_id uuid, points integer, won integer, completed integer, pending integer, win_points integer)
language sql
stable
security definer
set search_path = public
as $$
  select ep.id,
    (count(*) filter (where p.official_winner_participant_id = ep.id)
       * (case when de.match_format = 'bo2' then 3 else 1 end)
     + count(*) filter (where de.match_format = 'bo2' and p.official_draw is true))::integer,
    (count(*) filter (where p.official_winner_participant_id = ep.id))::integer,
    (count(*) filter (where p.official_winner_participant_id is not null or p.official_draw is true))::integer,
    (count(*) filter (where p.id is not null and p.official_winner_participant_id is null and p.official_draw is not true))::integer,
    (case when de.match_format = 'bo2' then 3 else 1 end)
  from public.event_participants ep
  join public.draft_events de on de.id = ep.event_id
  left join public.pairings p on p.event_id = ep.event_id and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
  where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null
  group by ep.id, de.match_format;
$$;

-- Líderes del 1er puesto que ningún resultado pendiente puede cambiar; NULL si alguno todavía puede.
-- Mismo criterio que compute_event_champion (elegibles; BO2 por puntos, BO1/BO3 por winrate). Es equivalente a
-- enumerar los resultados: un líder no puede tener pendientes (ganar o perder lo movería) y cada rival se
-- mide en su mejor caso (ganar todos sus pendientes), que siempre es alcanzable.
create or replace function public.rr_first_place_settled_leaders(p_event_id uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_bo2 boolean;
  v_min integer;
  v_top numeric;
  v_leaders uuid[];
begin
  select match_format = 'bo2' into v_bo2 from public.draft_events where id = p_event_id;
  select ceil(2.0 * (count(*) - 1) / 3.0)::integer into v_min
  from public.event_participants where event_id = p_event_id and role = 'player';

  select max(case when v_bo2 then t.points::numeric else t.won::numeric / nullif(t.completed, 0) end)
  into v_top
  from public.rr_player_totals(p_event_id) t where t.completed >= v_min;
  if v_top is null then return null; end if;

  select array_agg(t.participant_id) into v_leaders
  from public.rr_player_totals(p_event_id) t
  where t.completed >= v_min
    and (case when v_bo2 then t.points::numeric else t.won::numeric / nullif(t.completed, 0) end) = v_top;

  if exists (
    select 1 from public.rr_player_totals(p_event_id) t
    where t.pending > 0
      and (
        t.participant_id = any(v_leaders)
        or (
          t.completed + t.pending >= v_min
          and (case when v_bo2 then (t.points + 3 * t.pending)::numeric
                    else (t.won + t.pending)::numeric / (t.completed + t.pending) end) >= v_top
        )
      )
  ) then
    return null;
  end if;
  return v_leaders;
end;
$$;

-- p_in: clasificados sin discusión; p_disputed: quienes juegan el desempate. Sin pendientes devuelve true (como
-- siempre). Con pendientes exige lo mínimo para que sean irrelevantes: quien desempata no tiene pendientes, y nadie
-- de un nivel inferior puede superar en puntos a alguien de un nivel superior.
create or replace function public.rr_release_guard(p_event_id uuid, p_in uuid[], p_disputed uuid[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with t as (
    select participant_id, points, pending, points + pending * win_points as best,
      case when participant_id = any(p_in) then 1 when participant_id = any(p_disputed) then 2 else 3 end as tier
    from public.rr_player_totals(p_event_id)
  )
  select not public.rr_has_pending(p_event_id)
    or (
      not exists (select 1 from t where tier = 2 and pending > 0)
      and not exists (select 1 from t hi join t lo on lo.tier > hi.tier where lo.best > hi.points)
    );
$$;

create or replace function public.rr_defer_completion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.rr_has_pending(new.id) then
    new.status := 'playing';
    new.event_ended_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists rr_defer_completion on public.draft_events;
create trigger rr_defer_completion
  before update on public.draft_events
  for each row
  when (old.status = 'playing' and new.status = 'completed'
        and new.champion_decided_by = 'tiebreak' and new.competition_format = 'round_robin')
  execute function public.rr_defer_completion();

revoke all on function public.rr_has_pending(uuid) from public, anon, authenticated;
revoke all on function public.rr_player_totals(uuid) from public, anon, authenticated;
revoke all on function public.rr_first_place_settled_leaders(uuid) from public, anon, authenticated;
revoke all on function public.rr_release_guard(uuid, uuid[], uuid[]) from public, anon, authenticated;
revoke all on function public.rr_defer_completion() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.compute_event_champion_impl(p_event_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare
  v_competition_format text;
  v_top_size integer;
  v_match_format text;
  v_event_status text;
  v_event_champion_user_id uuid;
  v_total_pairings integer;
  v_pending_pairings_total integer;
  v_total_players integer;
  v_min_bo3_required integer;
  v_max_score numeric;
  v_leaders_count integer;
  v_leader_user_id uuid;
  v_existing_active_group_id uuid;
  v_proj_leader_user_id uuid;
  v_proj_leader_participant_id uuid;
  v_proj_min_score numeric;
  v_proj_threats integer;
begin
  select competition_format, top_size, match_format, status, champion_user_id
  into v_competition_format, v_top_size, v_match_format, v_event_status, v_event_champion_user_id
  from public.draft_events where id = p_event_id and deleted_at is null;

  -- Copa (competition_format 'zones_knockout' / 'knockout', 0129): su campeón sale de la final del
  -- bracket, nunca de la tabla de liga. Esta función no interviene en ningún punto: ni proyecta un
  -- líder, ni marca final_pending, ni cambia status.
  if v_competition_format in ('zones_knockout', 'knockout') then return; end if;

  -- 0170: el desempate / la final ya definió campeón con cruces irrelevantes sin jugar (el evento quedó
  -- 'playing', ver rr_defer_completion): al resolverse el último se concluye. Va antes de los cortes de
  -- abajo porque vale también para top_size=4 y puede quedar un grupo activo (3er puesto sin jugar).
  if v_competition_format = 'round_robin' and v_event_status = 'playing' and v_event_champion_user_id is not null
     and not public.rr_has_pending(p_event_id) then
    update public.draft_events
      set status = 'completed', event_ended_at = now(), final_pending = false
    where id = p_event_id and status = 'playing' and champion_decided_by = 'tiebreak';
    if found then return; end if;
  end if;

  -- round_robin + top_size=4 (antes competition_format='round_robin_bo1_top4') tiene su propio
  -- flujo de cierre vía el bracket de top4; esta función no debe intervenir en ningún punto
  -- para este formato.
  if v_competition_format = 'round_robin' and coalesce(v_top_size, 0) = 4 then return; end if;

  if v_event_status is null then return; end if;
  if v_event_status <> 'playing' then return; end if;

  select id into v_existing_active_group_id
  from public.event_tiebreak_groups where event_id = p_event_id and status = 'active' limit 1;
  if v_existing_active_group_id is not null then return; end if;

  select count(*), count(*) filter (where official_winner_participant_id is null and official_draw = false)
  into v_total_pairings, v_pending_pairings_total
  from public.pairings p where p.event_id = p_event_id;

  if v_total_pairings = 0 then return; end if;

  select count(*) into v_total_players from public.event_participants where event_id = p_event_id and role = 'player';
  if v_total_players < 2 then return; end if;

  v_min_bo3_required := ceil(2.0 * (v_total_players - 1) / 3.0)::integer;

  -- Líder matemáticamente inevitable con pairings aún pendientes (0074). BO1/BO3: winrate
  -- proyectado, sin cambios. BO2: puntos totales absolutos (peor caso del candidato = puntos
  -- actuales sin sumar nada de sus pendientes; mejor caso de cada rival = puntos actuales + 3
  -- por cada pendiente que le queda, asumiendo que los gana todos). Quien tiene left_event_at
  -- seteado no puede ser candidato (no va a jugar más) ni contar como amenaza (no puede alcanzar
  -- a nadie si no va a jugar más). 0154: un pendiente contra alguien que se fue ya NO se excluye
  -- (antes: is_blocked): para el jugador activo es un pendiente que va a ganar por walkover, así
  -- que entra en su denominador y en su mejor caso. v_pending_pairings_total sigue siendo lo
  -- único que decide si el evento puede cerrar.
  if v_pending_pairings_total > 0 and v_event_champion_user_id is null then
    with pairing_block as (
      select
        p.participant_a_id,
        p.participant_b_id,
        p.official_winner_participant_id,
        p.official_draw
      from public.pairings p
      where p.event_id = p_event_id
    ),
    projection as (
      select
        ep.user_id,
        ep.id as participant_id,
        count(*) filter (
          where (pb.official_winner_participant_id is not null or pb.official_draw = true)
            and (pb.participant_a_id = ep.id or pb.participant_b_id = ep.id)
        ) as completed_now,
        count(*) filter (
          where pb.official_winner_participant_id = ep.id
        ) as won_now,
        count(*) filter (
          where pb.official_draw = true
            and (pb.participant_a_id = ep.id or pb.participant_b_id = ep.id)
        ) as draws_now,
        count(*) filter (
          where pb.official_winner_participant_id is null
            and pb.official_draw = false
            and (pb.participant_a_id = ep.id or pb.participant_b_id = ep.id)
        ) as pending_active
      from public.event_participants ep
      left join pairing_block pb on pb.participant_a_id = ep.id or pb.participant_b_id = ep.id
      where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null
      group by ep.user_id, ep.id
    ),
    projected as (
      select
        user_id,
        participant_id,
        (completed_now + pending_active) as final_completed,
        case when v_match_format = 'bo2'
          then (won_now * 3 + draws_now)::numeric
          else (won_now::numeric / nullif(completed_now + pending_active, 0))
        end as min_score,
        case when v_match_format = 'bo2'
          then (won_now * 3 + draws_now + pending_active * 3)::numeric
          else ((won_now + pending_active)::numeric / nullif(completed_now + pending_active, 0))
        end as max_score
      from projection
    ),
    candidate as (
      select user_id, participant_id, min_score
      from projected
      where final_completed >= v_min_bo3_required
      order by min_score desc nulls last
      limit 1
    )
    select c.user_id, c.participant_id, c.min_score,
      (select count(*) from projected q
        where q.participant_id <> c.participant_id and q.max_score >= c.min_score)
    into v_proj_leader_user_id, v_proj_leader_participant_id, v_proj_min_score, v_proj_threats
    from candidate c;

    if v_proj_leader_user_id is not null and v_proj_min_score is not null and v_proj_threats = 0 then
      update public.draft_events
        set champion_user_id = v_proj_leader_user_id, champion_decided_by = 'auto_projected'
      where id = p_event_id and status = 'playing' and champion_user_id is null;
    end if;
  end if;

  if v_pending_pairings_total > 0 then
    -- 0170: con todos los pendientes irrelevantes para el 1er puesto, el empate ya es definitivo y el
    -- desempate se libera. Sin empate no cambia nada: el evento concluye recién con todo jugado.
    if v_competition_format = 'round_robin' and v_top_size is null
       and coalesce(cardinality(public.rr_first_place_settled_leaders(p_event_id)), 0) >= 2 then
      update public.draft_events set final_pending = true where id = p_event_id and champion_user_id is null;
    end if;
    return;
  end if;

  -- Criterio de liderazgo: BO1/BO3 = winrate (won/completed), sin cambios. BO2 = puntos totales
  -- absolutos (won*3 + draws*1), no proporción — "completed" (para el umbral v_min_bo3_required)
  -- sigue siendo pairings resueltos, ahora incluyendo empates. Quien tiene left_event_at seteado
  -- queda afuera del pool de candidatos a campeón (sigue siendo necesario: puede terminar con el
  -- mejor récord real aunque el walkover ya haya resuelto sus pendientes en su contra).
  with player_bo3 as (
    select ep.user_id, ep.id as participant_id,
      count(*) filter (where (p.official_winner_participant_id is not null or p.official_draw = true) and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)) as completed,
      count(*) filter (where p.official_winner_participant_id = ep.id) as won,
      count(*) filter (where p.official_draw = true and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)) as draws
    from public.event_participants ep
    left join public.pairings p on (p.participant_a_id = ep.id or p.participant_b_id = ep.id) and p.event_id = p_event_id
    where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null
    group by ep.user_id, ep.id
  ),
  eligible as (
    select user_id, participant_id, completed, won, draws,
      case when v_match_format = 'bo2' then (won * 3 + draws)::numeric
           else (won::numeric / nullif(completed, 0))
      end as score
    from player_bo3 where completed >= v_min_bo3_required
  )
  select max(score), count(*) filter (where score = (select max(score) from eligible))
  into v_max_score, v_leaders_count from eligible;

  if v_max_score is null then
    update public.draft_events set final_pending = true where id = p_event_id and champion_user_id is null;
    return;
  end if;

  if v_leaders_count = 1 then
    select user_id into v_leader_user_id from (
      select ep.user_id,
        count(*) filter (where (p.official_winner_participant_id is not null or p.official_draw = true) and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)) as completed,
        count(*) filter (where p.official_winner_participant_id = ep.id) as won,
        count(*) filter (where p.official_draw = true and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)) as draws
      from public.event_participants ep
      left join public.pairings p on (p.participant_a_id = ep.id or p.participant_b_id = ep.id) and p.event_id = p_event_id
      where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null
      group by ep.user_id
    ) leaders
    where (case when v_match_format = 'bo2' then (won * 3 + draws)::numeric
                else (won::numeric / nullif(completed, 0))
           end) = v_max_score
      and completed >= v_min_bo3_required;
    update public.draft_events set champion_user_id = v_leader_user_id, champion_decided_by = 'auto', event_ended_at = now(),
      status = 'completed', final_pending = false where id = p_event_id and status = 'playing';
    return;
  end if;

  -- v_leaders_count >= 2: el desempate de 1er puesto lo arma el CLIENTE (EventDetailScreen.tsx),
  -- igual que round_robin + top_size=4 ya hace para el desempate del 4to puesto — reusa la
  -- cascada completa de tanda1/tanda2 de podium.ts. Esta función se limita a marcar
  -- final_pending=true; el cliente detecta esa señal y llama a
  -- create_round_robin_first_place_tiebreak_group con el grupo ya ordenado.
  update public.draft_events set final_pending = true where id = p_event_id and champion_user_id is null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_round_robin_first_place_tiebreak_group_impl(p_event_id uuid, p_matches jsonb, p_tied_participants_ordered uuid[])
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare
  v_leaders uuid[];
  v_format text;
  v_top_size integer;
  v_status text;
  v_existing integer;
  v_group_id uuid;
  v_match jsonb;
  v_a_id uuid;
  v_b_id uuid;
  v_advances text;
  v_phase text;
  v_group_size integer;
  v_distinct_count integer;
  v_valid_count integer;
  v_pid uuid;
  v_seed integer;
begin
  select competition_format, top_size, status into v_format, v_top_size, v_status
  from public.draft_events where id = p_event_id and deleted_at is null;

  if v_format <> 'round_robin' or v_top_size is not null then return false; end if;
  if v_status <> 'playing' then return false; end if;
  if exists (select 1 from public.draft_events where id = p_event_id and champion_user_id is not null) then return false; end if;

  -- Idempotente: no crear un segundo grupo de este origin para el mismo evento.
  select count(*) into v_existing
  from public.event_tiebreak_groups
  where event_id = p_event_id and group_origin = 'round_robin_first_place';
  if v_existing > 0 then return false; end if;

  -- Defensa en profundidad: no pisar cualquier otro grupo activo (compute_event_champion ya no
  -- crea ninguno para este formato, pero por las dudas de un evento viejo con un grupo
  -- 'tiebreak' clásico todavía en curso).
  if exists (
    select 1 from public.event_tiebreak_groups where event_id = p_event_id and status = 'active'
  ) then
    return false;
  end if;

  -- 0170: con pendientes, sólo si todos son irrelevantes y los que desempatan son los líderes definitivos.
  if public.rr_has_pending(p_event_id) then
    v_leaders := public.rr_first_place_settled_leaders(p_event_id);
    if coalesce(cardinality(v_leaders), 0) < 2 or not coalesce(p_tied_participants_ordered <@ v_leaders, false) then
      return false;
    end if;
  end if;

  if p_matches is null or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) = 0 then
    return false;
  end if;

  v_group_size := array_length(p_tied_participants_ordered, 1);
  if p_tied_participants_ordered is null or v_group_size is null or v_group_size < 2 or v_group_size > 4 then
    return false;
  end if;

  select count(*) into v_distinct_count from (select distinct unnest(p_tied_participants_ordered)) u;
  if v_distinct_count <> v_group_size then return false; end if;

  select count(*) into v_valid_count
  from public.event_participants ep
  where ep.id = any(p_tied_participants_ordered) and ep.event_id = p_event_id and ep.role = 'player';
  if v_valid_count <> v_group_size then return false; end if;

  insert into public.event_tiebreak_groups
    (event_id, round_number, group_type, group_origin, status, pending_bracket_matches)
  values (p_event_id, 1, 'fourth_place', 'round_robin_first_place', 'active', p_matches)
  returning id into v_group_id;

  -- A diferencia de create_fourth_place_tiebreak_group (que guarda ahí a los 3 YA resueltos,
  -- ajenos a la disputa): acá TODOS los empatados entran a la disputa, así que se guardan
  -- todos, con seed = orden de tanda1. Necesario para que PairingsListScreen detecte el grupo
  -- (gate >= 2 filas) y para que el podio desempate 3er puesto en un grupo de 4 por seed.
  v_seed := 1;
  foreach v_pid in array p_tied_participants_ordered
  loop
    insert into public.event_tiebreak_group_participants (group_id, participant_id, user_id, seed)
    select v_group_id, v_pid, ep.user_id, v_seed
    from public.event_participants ep
    where ep.id = v_pid;
    v_seed := v_seed + 1;
  end loop;

  for v_match in select * from jsonb_array_elements(p_matches)
  loop
    if not (v_match ? 'a') or not (v_match ? 'b') then continue; end if;
    if not (v_match->'a' ? 'participantId') or not (v_match->'b' ? 'participantId') then
      -- Depende del ganador de otro partido: se arma más adelante, cuando ese partido se
      -- resuelva (mismo patrón que create_fourth_place_tiebreak_group).
      continue;
    end if;

    v_a_id := (v_match->'a'->>'participantId')::uuid;
    v_b_id := (v_match->'b'->>'participantId')::uuid;
    v_advances := v_match->>'winnerAdvancesTo';
    v_phase := case when v_advances = 'final_4th' then 'final' else 'semi' end;

    insert into public.event_tiebreak_bracket_matches
      (group_id, bracket_phase, participant_a_id, participant_b_id)
    values (v_group_id, v_phase, v_a_id, v_b_id);
  end loop;

  perform public.link_bracket_matches_to_pairings(v_group_id);

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_fourth_place_tiebreak_group_impl(p_event_id uuid, p_matches jsonb, p_top3_ordered uuid[])
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare
  v_format text;
  v_top_size integer;
  v_existing integer;
  v_group_id uuid;
  v_match jsonb;
  v_a_id uuid;
  v_b_id uuid;
  v_advances text;
  v_phase text;
  v_top3_distinct_count integer;
  v_top3_valid_count integer;
  v_top3_overlap_count integer;
  v_pid uuid;
  v_seed integer;
begin
  select competition_format, top_size into v_format, v_top_size
  from public.draft_events where id = p_event_id;

  if v_format <> 'round_robin' or coalesce(v_top_size, 0) <> 4 then return false; end if;
  -- 0170: con campeón definido no se arma nada más (el evento puede seguir 'playing' por cruces irrelevantes).
  if exists (select 1 from public.draft_events where id = p_event_id and champion_user_id is not null) then return false; end if;

  select count(*) into v_existing
  from public.event_tiebreak_groups
  where event_id = p_event_id and group_type = 'fourth_place' and status = 'active';

  if v_existing > 0 then return false; end if;

  -- El bracket real de top4 se crea recién cuando este desempate se resuelve (paso posterior);
  -- si ya existe uno ACTIVO, este desempate llegó tarde/duplicado. Uno viejo ya resuelto (0089,
  -- recálculo de Fase 4 que descubrió una disputa nueva) no debe bloquear esto.
  if exists (
    select 1 from public.event_tiebreak_groups
    where event_id = p_event_id and group_type = 'bracket' and group_origin = 'round_robin_topcut'
      and status = 'active'
  ) then
    return false;
  end if;

  -- 0170: la condición de "fase resuelta" se chequea más abajo, con p_top3_ordered y p_matches ya validados.

  if p_matches is null or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) = 0 then
    return false;
  end if;

  if p_top3_ordered is null or array_length(p_top3_ordered, 1) <> 3 then
    return false;
  end if;

  select count(*) into v_top3_distinct_count from (select distinct unnest(p_top3_ordered)) u;
  if v_top3_distinct_count <> 3 then return false; end if;

  select count(*) into v_top3_valid_count
  from public.event_participants ep
  where ep.id = any(p_top3_ordered) and ep.event_id = p_event_id and ep.role = 'player';
  if v_top3_valid_count <> 3 then return false; end if;

  -- Ninguno de los 3 ya resueltos puede aparecer como participante concreto dentro de p_matches
  -- (si aparece, no está realmente resuelto — es parte del grupo en disputa).
  select count(*) into v_top3_overlap_count
  from unnest(p_top3_ordered) t3
  where exists (
    select 1 from jsonb_array_elements(p_matches) m
    where (m->'a'->>'participantId')::uuid = t3 or (m->'b'->>'participantId')::uuid = t3
  );
  if v_top3_overlap_count > 0 then return false; end if;

  -- 0170: con pendientes, sólo si no pueden mover a nadie a través del corte.
  if not public.rr_release_guard(p_event_id, p_top3_ordered, array(
    select distinct (s.slot->>'participantId')::uuid
    from jsonb_array_elements(p_matches) m
    cross join lateral (values (m->'a'), (m->'b')) as s(slot)
    where s.slot ? 'participantId'
  )) then
    return false;
  end if;

  insert into public.event_tiebreak_groups
    (event_id, round_number, group_type, group_origin, status, pending_bracket_matches)
  values (p_event_id, 1, 'fourth_place', 'round_robin_fourth_place', 'active', p_matches)
  returning id into v_group_id;

  v_seed := 1;
  foreach v_pid in array p_top3_ordered
  loop
    insert into public.event_tiebreak_group_participants (group_id, participant_id, user_id, seed)
    select v_group_id, v_pid, ep.user_id, v_seed
    from public.event_participants ep
    where ep.id = v_pid;
    v_seed := v_seed + 1;
  end loop;

  for v_match in select * from jsonb_array_elements(p_matches)
  loop
    if not (v_match ? 'a') or not (v_match ? 'b') then continue; end if;
    if not (v_match->'a' ? 'participantId') or not (v_match->'b' ? 'participantId') then
      -- Depende del ganador de otro partido: se arma más adelante (paso posterior), leyendo
      -- pending_bracket_matches cuando ese partido se resuelva.
      continue;
    end if;

    v_a_id := (v_match->'a'->>'participantId')::uuid;
    v_b_id := (v_match->'b'->>'participantId')::uuid;
    v_advances := v_match->>'winnerAdvancesTo';
    v_phase := case when v_advances = 'final_4th' then 'final' else 'semi' end;

    insert into public.event_tiebreak_bracket_matches
      (group_id, bracket_phase, participant_a_id, participant_b_id)
    values (v_group_id, v_phase, v_a_id, v_b_id);
  end loop;

  perform public.link_bracket_matches_to_pairings(v_group_id);

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_round_robin_top4_bracket_impl(p_event_id uuid, p_top4_ordered uuid[])
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare
  v_format text;
  v_top_size integer;
  v_existing integer;
  v_valid_count integer;
  v_distinct_count integer;
  v_new_group_id uuid;
begin
  select competition_format, top_size into v_format, v_top_size
  from public.draft_events where id = p_event_id;

  if v_format <> 'round_robin' or coalesce(v_top_size, 0) <> 4 then return false; end if;
  -- 0170: con campeón definido no se arma nada más (el evento puede seguir 'playing' por cruces irrelevantes).
  if exists (select 1 from public.draft_events where id = p_event_id and champion_user_id is not null) then return false; end if;

  select count(*) into v_existing
  from public.event_tiebreak_groups
  where event_id = p_event_id and group_type = 'bracket' and status = 'active';

  if v_existing > 0 then return false; end if;

  if p_top4_ordered is null or array_length(p_top4_ordered, 1) <> 4 then
    return false;
  end if;

  select count(*) into v_distinct_count
  from (select distinct unnest(p_top4_ordered)) u;

  if v_distinct_count <> 4 then return false; end if;

  select count(*) into v_valid_count
  from public.event_participants ep
  where ep.id = any(p_top4_ordered)
    and ep.event_id = p_event_id
    and ep.role = 'player';

  if v_valid_count <> 4 then return false; end if;

  -- 0170: con pendientes, sólo si no pueden sacar a nadie del top 4 recibido.
  if not public.rr_release_guard(p_event_id, p_top4_ordered, '{}'::uuid[]) then return false; end if;

  v_new_group_id := public.create_bracket_tiebreak_group(p_event_id, p_top4_ordered);

  update public.event_tiebreak_groups
  set group_origin = 'round_robin_topcut'
  where id = v_new_group_id;

  return true;
end;
$function$
;

commit;
