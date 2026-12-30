-- 0193: Fase 4 de la auditoria del reglamento - "Se fue" (decision E).
--
-- (a) Dos jugadores que se fueron y se enfrentaban: el cruce se resuelve por ORDEN DE SALIDA. El que se fue primero lo pierde y el que se fue
--     despues lo gana (por walkover). Antes quedaba sin resolver. Vale en Liga (con y sin top), Suizo y Copas (grupos y llaves).
--       - apply_walkover_for_participant (0138): ya no salta los cruces donde el rival tambien se fue.
--       - apply_knockout_walkover (0139) y knockout_materialize (0134): idem en las llaves.
--       - revert_walkover_for_participant (0085): al revertir, los cruces que se reabren y cuyo rival SIGUE fuera se vuelven a resolver
--         (ahora gana quien volvio, que es el que se queda). Revertir al que se fue DESPUES no reabre nada: el cruce sigue siendo suyo.
--   Helper nuevo: later_leaver(a, b) = el que se fue despues (empate exacto: el de id mayor).
-- (b) La calidad de rivales de Liga usa el record real (sin walkovers): eso es codigo de la app (podium.ts), no toca la base.
--
-- Cada piso hace una verificacion estricta: si la definicion viva no es la esperada, aborta y no queda nada aplicado.
-- Como aplicar: pegar el archivo completo en el SQL Editor y ejecutar (una transaccion). Es re-corrible.
-- Rollback: volver a crear las funciones con las definiciones de 0138 (apply_walkover_for_participant), 0139 (apply_knockout_walkover),
--   0134 (knockout_materialize) y 0085 (revert_walkover_for_participant), y borrar later_leaver.
begin;

do $chk$
begin
  if to_regprocedure('public.apply_walkover_for_participant(uuid)') is null then raise exception '0193: falta apply_walkover_for_participant (0138).'; end if;
  if to_regprocedure('public.apply_knockout_walkover(uuid)') is null then raise exception '0193: falta apply_knockout_walkover (0139).'; end if;
  if to_regprocedure('public.knockout_materialize(uuid)') is null then raise exception '0193: falta knockout_materialize (0134).'; end if;
  if to_regprocedure('public.revert_walkover_for_participant(uuid)') is null then raise exception '0193: falta revert_walkover_for_participant (0085).'; end if;
end;
$chk$;

-- 1) Helper: de dos participantes que se fueron, el que se fue DESPUES (gana el cruce entre ambos).
create or replace function public.later_leaver(p_a uuid, p_b uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select x.id
  from public.event_participants x
  where x.id in (p_a, p_b)
  order by x.left_event_at desc nulls last, x.id desc
  limit 1;
$$;
revoke all on function public.later_leaver(uuid, uuid) from public, anon, authenticated;

-- 2) Liga / Suizo / fase de grupos: el cruce entre dos que se fueron se resuelve por orden de salida.
create or replace function public.apply_walkover_for_participant(p_participant_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_left_event_at timestamptz;
  v_event_status text;
  v_competition_format text;
  v_match_format text;
  v_pairing record;
  v_stayer_id uuid;
  v_needed integer;
  v_stayer_wins integer;
  v_next_number integer;
  v_to_insert integer;
  v_i integer;
  v_resolved_count integer := 0;
begin
  select event_id, left_event_at
  into v_event_id, v_left_event_at
  from public.event_participants
  where id = p_participant_id;

  if v_event_id is null or v_left_event_at is null then
    return 0;
  end if;

  select status, competition_format, match_format
  into v_event_status, v_competition_format, v_match_format
  from public.draft_events
  where id = v_event_id and deleted_at is null;

  if v_event_status is distinct from 'playing' then
    return 0;
  end if;

  -- Victorias necesarias para que el pairing quede oficialmente cerrado (mismo criterio que
  -- update_pairing_official_result, 0077): BO1 = 1, BO2/BO3 = 2.
  v_needed := case when v_match_format = 'bo1' then 1 else 2 end;

  for v_pairing in
    select p.id, p.participant_a_id, p.participant_b_id
    from public.pairings p
    join public.event_participants epa on epa.id = p.participant_a_id
    join public.event_participants epb on epb.id = p.participant_b_id
    where p.event_id = v_event_id
      and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id)
      and p.official_winner_participant_id is null
      and p.official_draw is not true
      -- 0193 (decisión E): si el rival TAMBIÉN se fue, el cruce se resuelve por orden de salida: el que se fue primero lo pierde.
      -- Fuera de alcance en esta fase: pairings ya linkeados a un bracket de desempate.
      and not exists (
        select 1 from public.event_tiebreak_bracket_matches bm
        where bm.pairing_id = p.id
      )
      -- Suizo: solo pairings efectivamente programados en una ronda (swiss_round asignado).
      -- Las filas swiss_round=null son cruces potenciales que generate_all_pairings crea de más
      -- pero Suizo nunca llega a programar — no representan un partido pendiente real, hacerles
      -- walkover inflaría puntos de gente que nunca fue emparejada contra quien se fue.
      and (v_competition_format <> 'swiss' or p.swiss_round is not null)
      -- 0138: un pairing de sólo venganza (stage 'revenge') no tiene partido oficial pendiente: nunca recibe walkover.
      and p.stage is distinct from 'revenge'
  loop
    v_stayer_id := case
      when v_pairing.participant_a_id = p_participant_id then v_pairing.participant_b_id
      else v_pairing.participant_a_id
    end;
    -- 0193: si el rival también se fue, "el que se queda" es el que se fue DESPUÉS (el que se fue primero pierde el cruce).
    if exists (select 1 from public.event_participants where id = v_stayer_id and left_event_at is not null) then
      v_stayer_id := public.later_leaver(v_pairing.participant_a_id, v_pairing.participant_b_id);
    end if;

    select count(*) into v_stayer_wins
    from public.matches
    where pairing_id = v_pairing.id
      and match_type = 'draft'
      and status = 'completed'
      and winner_participant_id = v_stayer_id;

    v_to_insert := v_needed - v_stayer_wins;
    if v_to_insert <= 0 then
      continue;
    end if;

    select coalesce(max(match_number), 0) into v_next_number
    from public.matches
    where pairing_id = v_pairing.id;

    for v_i in 1..v_to_insert loop
      insert into public.matches
        (pairing_id, match_number, match_type, winner_participant_id, status, is_walkover, started_at, ended_at)
      values
        (v_pairing.id, v_next_number + v_i, 'draft', v_stayer_id, 'completed', true, now(), now());
    end loop;

    v_resolved_count := v_resolved_count + 1;
  end loop;

  return v_resolved_count;
end;
$$;

-- 3) Llaves de Copa: idem.
create or replace function public.apply_knockout_walkover(p_participant_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_left_event_at timestamptz;
  v_format text;
  v_status text;
  v_group_id uuid;
  v_bm record;
  v_stayer uuid;
  v_count integer := 0;
begin
  select ep.event_id, ep.left_event_at into v_event_id, v_left_event_at
  from public.event_participants ep where ep.id = p_participant_id;

  if v_event_id is null then
    raise exception 'apply_knockout_walkover: el participante no existe.';
  end if;

  select de.competition_format, de.status into v_format, v_status
  from public.draft_events de where de.id = v_event_id and de.deleted_at is null;

  if v_format is null or v_format not in ('knockout', 'zones_knockout') then
    raise exception 'apply_knockout_walkover: el evento no es una Copa (sólo llaves ni grupos + llaves).';
  end if;

  if v_left_event_at is null then
    return 0;
  end if;

  -- 'completed' también: el 3er puesto puede seguir pendiente después de la final.
  if v_status not in ('playing', 'completed') then
    return 0;
  end if;

  -- 0135: puede haber dos cuadros activos (la copa principal y la 2da oportunidad); se recorren los dos.
  for v_group_id in
    select g.id
    from public.event_tiebreak_groups g
    where g.event_id = v_event_id
      and g.group_origin in ('knockout_bracket', 'knockout_second_chance')
      and g.status = 'active'
    order by g.created_at, g.id
  loop
    perform pg_advisory_xact_lock(hashtext('knockout:' || v_group_id::text));

    for v_bm in
      select bm.id, bm.participant_a_id, bm.participant_b_id
      from public.event_tiebreak_bracket_matches bm
      where bm.group_id = v_group_id
        and bm.winner_participant_id is null
        and bm.pairing_id is not null
        and (bm.participant_a_id = p_participant_id or bm.participant_b_id = p_participant_id)
    loop
      v_stayer := case when v_bm.participant_a_id = p_participant_id then v_bm.participant_b_id
                       else v_bm.participant_a_id end;

      -- 0193 (decisión E): si el rival también se fue, gana el que se fue DESPUÉS (el que se fue primero pierde el cruce).
      if exists (select 1 from public.event_participants where id = v_stayer and left_event_at is not null) then
        v_stayer := public.later_leaver(v_bm.participant_a_id, v_bm.participant_b_id);
      end if;

      if public.knockout_walkover_row(v_bm.id, v_stayer) > 0 then
        v_count := v_count + 1;
      end if;
    end loop;
  end loop;

  return v_count;
end;
$$;

-- 4) Llaves al materializarse el cruce (si los dos ya se habian ido): gana el que se fue despues.
do $mat$
declare
  v_def text;
  v_old constant text := E'      elsif v_b_left and not v_a_left then\n        perform public.knockout_walkover_row(v_bm_id, v_slot.participant_a_id);\n      end if;';
  v_new constant text := E'      elsif v_b_left and not v_a_left then\n        perform public.knockout_walkover_row(v_bm_id, v_slot.participant_a_id);\n      elsif v_a_left and v_b_left then\n        -- 0193: los dos ya se habian ido: gana el que se fue despues.\n        perform public.knockout_walkover_row(v_bm_id, public.later_leaver(v_slot.participant_a_id, v_slot.participant_b_id));\n      end if;';
begin
  v_def := replace(pg_get_functiondef('public.knockout_materialize(uuid)'::regprocedure), E'\r', '');
  if position('public.later_leaver' in v_def) > 0 then
    raise notice '0193: knockout_materialize ya estaba actualizada.';
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception '0193: no se reconocio el bloque de walkover de knockout_materialize; nada quedo aplicado.';
  end if;
  execute replace(v_def, v_old, v_new);
end;
$mat$;

-- 5) Revertir: al volver el que se habia ido, los cruces que se reabren con un rival que SIGUE fuera se resuelven de nuevo.
create or replace function public.revert_walkover_for_participant(p_participant_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_others uuid[];
  v_other uuid;
begin
  with deleted as (
    delete from public.matches m
    using public.pairings p
    where m.pairing_id = p.id
      and m.is_walkover = true
      and m.match_type = 'draft'
      and m.winner_participant_id <> p_participant_id
      and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id)
    returning m.pairing_id
  ),
  distinct_pairings as (
    select distinct pairing_id from deleted
  ),
  reopened as (
    update public.pairings
    set official_winner_participant_id = null,
        official_resolved_at = null,
        official_draw = false
    where id in (select pairing_id from distinct_pairings)
    returning participant_a_id, participant_b_id
  )
  select count(*),
         array_agg(distinct (case when r.participant_a_id = p_participant_id then r.participant_b_id else r.participant_a_id end))
           filter (where ep.left_event_at is not null)
  into v_count, v_others
  from reopened r
  join public.event_participants ep
    on ep.id = (case when r.participant_a_id = p_participant_id then r.participant_b_id else r.participant_a_id end);

  -- 0193: el rival sigue fuera: el cruce reabierto lo gana quien volvio (el que se queda).
  foreach v_other in array coalesce(v_others, '{}'::uuid[]) loop
    perform public.apply_walkover_for_participant(v_other);
  end loop;

  return coalesce(v_count, 0);
end;
$$;

commit;
