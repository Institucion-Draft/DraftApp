-- 0191: Suizo — selección de bye única para BO1 / BO2 / BO3, con contingencia para que la ronda nunca se trabe por el bye.
--
-- Problema (docs/auditoria-reglamento.md, I-7 y 11.1): generate_swiss_round (BO1/BO3) filtraba el bye con
-- `not (p_round = any (bye_rounds))` ("no tuvo bye en ESTA ronda": siempre verdadero), así que quien ya había tenido un bye podía
-- recibir otro. generate_swiss_bo2_round (BO2) sí exigía "ningún bye previo" (0046/0048), pero si todos los activos ya
-- habían tenido uno, el bye quedaba nulo, el pool quedaba impar y la ronda fallaba. Además el bye se elegía antes y sin mirar si el resto
-- se podía emparejar sin repetidos, y el orden no tenía desempate final (en la ronda 1, todos con 0 puntos, quedaba al azar del motor).
--
-- Reglas nuevas (las dos funciones comparten el mismo núcleo):
--   * Con cantidad IMPAR de activos, el bye se elige entre todos los activos por: menos byes tenidos -> menos puntos ->
--     menor OMW -> sorteo estable por evento (md5 del id del evento + id del participante). Quien nunca tuvo uno va primero; si todos ya tuvieron,
--     va el que menos tuvo (contingencia: nunca se trabe por el bye).
--   * Se prueban los candidatos en ese orden hasta que el resto de los activos se pueda emparejar sin repetir ningún cruce
--     (swiss_find_valid_pairing). El bye sólo se registra en bye_rounds cuando la ronda se pudo armar.
--   * Si con NINGÚN candidato existe un emparejamiento sin repetidos (los que quedan ya jugaron todos contra todos), la
--     función lanza la misma excepción de siempre; maybe_advance_swiss_round (0098) la atrapa y deja el motivo en
--     draft_events.swiss_pairing_blocked_reason, que la pantalla del evento le muestra al organizador.
--   * El orden del pool a emparejar suma el mismo sorteo estable como último desempate (antes era indefinido entre iguales). Como el
--     sorteo depende del evento, el bye de la ronda 1 no le cae siempre al mismo jugador en todos los eventos.
--
-- Qué cambia en la base:
--   1. swiss_pick_bye_and_pairing(jugadores, candidatos_a_bye, ya_jugados): función PURA (no toca tablas) que decide bye y cruces.
--   2. swiss_generate_round_core(evento, ronda): arma la ronda (lo que hacían las dos funciones, con la selección nueva).
--   3. generate_swiss_round_impl y generate_swiss_bo2_round_impl pasan a delegar en el núcleo. Los wrappers con guard_event_call
--      (0149), los grants (0151) y maybe_advance_swiss_round (0098) quedan EXACTAMENTE como estaban.
--
-- No migra datos: los bye_rounds ya asignados quedan como están. Los eventos en curso ven la regla desde la próxima ronda que se genere.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor y ejecutar (una transacción). Requiere 0097 y 0149.
-- Rollback: volver a crear generate_swiss_round_impl y generate_swiss_bo2_round_impl con sus cuerpos de 0149 (líneas
--   "CREATE OR REPLACE FUNCTION public.generate_swiss_round_impl" y "..._bo2_round_impl"), y
--   drop function public.swiss_generate_round_core(uuid, integer), public.swiss_pick_bye_and_pairing(uuid[], uuid[], uuid[]).

begin;

do $chk$
begin
  if to_regprocedure('public.swiss_find_valid_pairing(uuid[],uuid[])') is null then
    raise exception '0191: falta la 0097 (swiss_find_valid_pairing).';
  end if;
  if to_regprocedure('public.generate_swiss_round_impl(uuid,integer)') is null
     or to_regprocedure('public.generate_swiss_bo2_round_impl(uuid,integer)') is null then
    raise exception '0191: faltan generate_swiss_round_impl / generate_swiss_bo2_round_impl (0149).';
  end if;
end;
$chk$;

-- ===========================================================================
-- 1. Decisión pura: bye + emparejamiento
-- ===========================================================================
-- p_players: todos los activos, YA ordenados por prioridad de emparejamiento (puntos/OMW desc, sorteo estable).
-- p_bye_candidates: los mismos activos, ordenados por prioridad de bye (menos byes, menos puntos, menor OMW, sorteo estable).
-- p_already_played: pares ya jugados aplanados [a1,b1,a2,b2,...].
-- Devuelve p_bye (null si la cantidad es par) y p_pairs [p1,rival1,p2,rival2,...] sin el bye; ambos null si no existe
-- ninguna combinación sin repetidos.
create or replace function public.swiss_pick_bye_and_pairing(
  p_players uuid[],
  p_bye_candidates uuid[],
  p_already_played uuid[],
  out p_bye uuid,
  out p_pairs uuid[]
)
language plpgsql
immutable
as $$
declare
  v_candidate uuid;
  v_try uuid[];
begin
  p_bye := null;
  p_pairs := null;

  if coalesce(array_length(p_players, 1), 0) % 2 = 0 then
    p_pairs := public.swiss_find_valid_pairing(p_players, p_already_played);
    return;
  end if;

  foreach v_candidate in array coalesce(p_bye_candidates, '{}'::uuid[]) loop
    v_try := public.swiss_find_valid_pairing(array_remove(p_players, v_candidate), p_already_played);
    if v_try is not null then
      p_bye := v_candidate;
      p_pairs := v_try;
      return;
    end if;
  end loop;
end;
$$;

grant execute on function public.swiss_pick_bye_and_pairing(uuid[], uuid[], uuid[]) to authenticated;

-- ===========================================================================
-- 2. Núcleo: arma la ronda p_round del evento
-- ===========================================================================
create or replace function public.swiss_generate_round_core(p_event_id uuid, p_round integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_players uuid[];
  v_candidates uuid[];
  v_already_played uuid[] := '{}';
  v_rec record;
  v_pick record;
  v_p_a uuid;
  v_p_b uuid;
  v_k integer;
begin
  perform public.generate_all_pairings(p_event_id);

  select array_agg(ep.id order by public.swiss_points_of(p_event_id, ep.id) desc,
                                    coalesce(ep.swiss_omw, 0) desc,
                                    md5(p_event_id::text || ep.id::text) asc),
         array_agg(ep.id order by coalesce(array_length(ep.bye_rounds, 1), 0) asc,
                                    public.swiss_points_of(p_event_id, ep.id) asc,
                                    coalesce(ep.swiss_omw, 0) asc,
                                    md5(p_event_id::text || ep.id::text) asc)
  into v_players, v_candidates
  from public.event_participants ep
  where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null;

  for v_rec in
    select participant_a_id, participant_b_id
    from public.pairings
    where event_id = p_event_id and swiss_round is not null
  loop
    v_already_played := v_already_played || v_rec.participant_a_id || v_rec.participant_b_id;
  end loop;

  select * into v_pick
  from public.swiss_pick_bye_and_pairing(coalesce(v_players, '{}'::uuid[]), coalesce(v_candidates, '{}'::uuid[]), v_already_played);

  if v_pick.p_pairs is null then
    raise exception 'No existe una combinación de cruces sin repetidos para la ronda % del evento % (Suizo).', p_round, p_event_id
      using errcode = 'SW001';
  end if;

  if v_pick.p_bye is not null then
    update public.event_participants
    set bye_rounds = array_append(bye_rounds, p_round)
    where id = v_pick.p_bye;
  end if;

  v_k := 1;
  while v_k <= coalesce(array_length(v_pick.p_pairs, 1), 0) loop
    if v_pick.p_pairs[v_k] < v_pick.p_pairs[v_k + 1] then
      v_p_a := v_pick.p_pairs[v_k]; v_p_b := v_pick.p_pairs[v_k + 1];
    else
      v_p_a := v_pick.p_pairs[v_k + 1]; v_p_b := v_pick.p_pairs[v_k];
    end if;

    update public.pairings
    set swiss_round = p_round
    where event_id = p_event_id
      and participant_a_id = v_p_a
      and participant_b_id = v_p_b;

    v_k := v_k + 2;
  end loop;

  update public.draft_events set current_swiss_round = p_round where id = p_event_id;

  perform public.recalc_swiss_tiebreakers(p_event_id);
end;
$$;

-- Sólo se llama desde las funciones de abajo (security definer): nadie la invoca directo.
revoke all on function public.swiss_generate_round_core(uuid, integer) from public, anon, authenticated;

-- ===========================================================================
-- 3. Las dos funciones de ronda delegan en el núcleo
-- ===========================================================================
create or replace function public.generate_swiss_round_impl(p_event_id uuid, p_round integer)
returns void
language plpgsql
security definer
as $$
begin
  perform public.swiss_generate_round_core(p_event_id, p_round);
end;
$$;

create or replace function public.generate_swiss_bo2_round_impl(p_event_id uuid, p_round integer)
returns void
language plpgsql
security definer
as $$
begin
  perform public.swiss_generate_round_core(p_event_id, p_round);
end;
$$;

-- ===========================================================================
-- 4. Grant faltante del flujo de guardar resultado
-- ===========================================================================
-- Los triggers de candado (trg_lock_pairings/matches/bracket_matches_concluded, 0183/0184) corren con
-- derechos de quien guarda y llaman a _event_is_concluded, que 0183 dejó SIN execute para authenticated:
-- guardar un resultado en un Suizo en 'playing' fallaba con "permission denied for function _event_is_concluded".
-- Es una función de sólo lectura (existe un evento con ese id en estado 'concluded'): exponerla no filtra nada.
grant execute on function public._event_is_concluded(uuid) to authenticated;

-- ===========================================================================
-- 5. Prevención al arrancar: las rondas pedidas tienen que entrar en la cantidad de inscriptos
-- ===========================================================================
-- Sin repetir rivales, N jugadores dan como mucho N-1 rondas. Pedir más (p. ej. 4 jugadores y 4 rondas) hace que la última no
-- se pueda armar y el evento se traba a mitad de camino. Se frena ANTES de empezar (igual que la cantidad de la Copa, 0130).
-- Si no hay swiss_rounds_manual, la cantidad automática (ceil(log2 N)) siempre entra, así que sólo importa la manual.
create or replace function public.swiss_enforce_round_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if new.competition_format = 'swiss'
     and new.swiss_rounds_manual is not null
     and new.status in ('drafting', 'playing')
     and old.status = 'scheduled' then
    select count(*) into v_n
    from public.event_participants ep
    where ep.event_id = new.id and ep.role = 'player';

    if v_n >= 2 and new.swiss_rounds_manual > v_n - 1 then
      raise exception 'Suizo: con % jugadores inscriptos se pueden jugar como mucho % rondas sin repetir rival y el evento tiene % configuradas. Bajá las rondas o sumá jugadores antes de empezar.',
        v_n, v_n - 1, new.swiss_rounds_manual
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_swiss_round_count on public.draft_events;
create trigger trg_swiss_round_count
  before update of status on public.draft_events
  for each row execute function public.swiss_enforce_round_count();

revoke execute on function public.swiss_enforce_round_count() from public, anon, authenticated;

-- ===========================================================================
-- 6. Si una ronda ya no se puede armar sin repetir cruces, el Suizo TERMINA con las rondas jugadas
-- ===========================================================================
-- Una tabla pairings tiene un solo cruce por par de jugadores (unique event/A/B), así que repetir un enfrentamiento no es posible
-- sin cambiar el modelo. Un Suizo válido al arrancar (6 jugadores, 4 rondas) puede quedar corto si se va gente después: cuando la
-- ronda siguiente no tiene ninguna combinación sin repetidos (error SW001 del núcleo), se acorta el torneo a las rondas ya jugadas
-- (swiss_rounds_total = ronda actual, sin rondas manuales) y se sigue como si esa fuera la última: top 4 / podio. El bye sí puede
-- repetirse (ya lo resuelve el núcleo). Cualquier OTRO error al armar la ronda se sigue guardando en swiss_pairing_blocked_reason.
create or replace function public.maybe_advance_swiss_round()
returns trigger
language plpgsql
security definer
as $$
declare
  v_event_id uuid;
  v_competition_format text;
  v_match_format text;
  v_current_round integer;
  v_total_rounds integer;
  v_pending_pairings integer;
begin
  if new.official_winner_participant_id is null and new.official_draw is not true then
    return new;
  end if;
  if new.swiss_round is null then return new; end if;

  v_event_id := new.event_id;

  select competition_format, match_format, current_swiss_round,
         coalesce(swiss_rounds_manual, swiss_rounds_total)
  into v_competition_format, v_match_format, v_current_round, v_total_rounds
  from public.draft_events where id = v_event_id;

  if v_competition_format <> 'swiss' then return new; end if;
  if v_current_round is null then return new; end if;

  select count(*) into v_pending_pairings
  from public.pairings
  where event_id = v_event_id
    and swiss_round = v_current_round
    and official_winner_participant_id is null
    and official_draw = false;

  if v_pending_pairings > 0 then return new; end if;

  if v_current_round < v_total_rounds then
    -- Misma transacción del resultado recién cargado (que es válido y debe guardarse igual): el armado de la ronda siguiente va
    -- en un subbloque para que un fallo no la aborte (0097).
    begin
      if v_match_format = 'bo2' then
        perform public.generate_swiss_bo2_round(v_event_id, v_current_round + 1);
      else
        perform public.generate_swiss_round(v_event_id, v_current_round + 1);
      end if;
      update public.draft_events set swiss_pairing_blocked_reason = null where id = v_event_id;
    exception
      when sqlstate 'SW001' then
        -- No hay combinación sin repetidos: este torneo termina acá.
        update public.draft_events
        set swiss_rounds_manual = null,
            swiss_rounds_total = v_current_round,
            swiss_pairing_blocked_reason = null
        where id = v_event_id;
      when others then
        update public.draft_events set swiss_pairing_blocked_reason = sqlerrm where id = v_event_id;
    end;
    return new;
  end if;

  -- Última ronda ya resuelta: el armado del top 4 lo hace el cliente (0098). No se hace nada más acá.
  return new;
end;
$$;

commit;
