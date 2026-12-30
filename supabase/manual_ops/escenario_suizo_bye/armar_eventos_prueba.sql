-- Suizo: bye común (0191) y prevención al arrancar — arma 4 eventos de prueba en el "Grupo de prueba" (To es el organizador).
-- Los 3 primeros están en juego; el 4º está programado ('scheduled') con una configuración imposible.
-- Pegar entero en el SQL Editor y ejecutar. Idempotente: borra los eventos con ids fijos y los vuelve a armar.
-- Requiere: 0191 aplicada (y 0097/0149) y To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios a5e7a00N (Prueba 1 a 8).
-- Una sola transacción: si algo falla (o alguna comprobación del final no da lo esperado) no queda nada.
-- Los eventos NO son oficiales: no suman puntos ni tocan el ranking. Todos son Suizo + top 4, BO1.
-- Las rondas se generan y avanzan con las funciones y el trigger REALES (generate_swiss_round, maybe_advance_swiss_round); en cada
-- cruce que se juega "gana el de menor número de Prueba".
--
--  f1b7e000-…-0001  "Suizo bye · para jugar"        5 jugadores, 3 rondas. Queda con la RONDA 1 armada y sin jugar: cargá los resultados en la app y
--        mirá que cada ronda tenga un bye DISTINTO (nadie repite) y que la siguiente ronda se arme sola al cargar el último cruce.
--  f1b7e000-…-0002  "Suizo bye · ya jugado"          5 jugadores, 4 rondas, todo jugado. Cuatro byes en cuatro jugadores distintos (el resultado
--        sale en la tabla de abajo). Las 4 rondas se armaron sin trabarse.
--  f1b7e000-…-0003  "Suizo bye · se va antes de R2"  6 jugadores, 4 rondas. La ronda 1 se jugó salvo un cruce; uno de esos dos se va ("Me estoy yendo"),
--        el cruce se resuelve por walkover y se arma la RONDA 2 con 5 activos: el bye de la ronda 2 no es para quien se fue.
--  f1b7e000-…-0004  "Suizo · configuración imposible" PROGRAMADO (no arrancó), 4 jugadores inscriptos y 4 rondas. Al abrirlo en la app
--        "Arrancar a draftear" aparece deshabilitado con el hint "Falta bajar las rondas del Suizo a 3 o menos (hay 4 jugadores y 4 rondas) o
--        sumar jugadores". Si el grupo no tiene cubo/sede, el hint también los pide (el script usa los primeros que haya). Para ver el caso
--        sin bloqueo: editá el evento y poné 3 rondas. El servidor también lo frena (trigger de la 0191); acá se comprueba.
begin;

-- LIMPIEZA PREVIA: borra TODOS los eventos de prueba de cualquier escenario (ids fijos f?xxxxxxx-0000-4000-8000-0000000000NN), así que
-- al armar éste quedan sólo sus eventos. FK-safe; no toca eventos reales (los ids reales son aleatorios) ni usuarios ni el grupo.
do $limpieza$
declare
  c_ev uuid[];
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into c_ev
  from public.draft_events
  where id::text ~ '^f[0-9a-f]{7}-0000-4000-8000-0000000000[0-9a-f]{2}$';

  if to_regclass('public.event_concluded_positions') is not null then
    delete from public.event_concluded_positions where event_id = any(c_ev);
  end if;
  if to_regclass('public.knockout_slots') is not null then
    delete from public.knockout_slots where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  end if;
  delete from public.event_tiebreak_bracket_matches where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_group_participants where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_groups where event_id = any(c_ev);
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  if to_regclass('public.event_participant_avatar_history') is not null then
    delete from public.event_participant_avatar_history where event_id = any(c_ev);
  end if;
  delete from public.event_participants where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);   -- el resto cuelga en cascada de acá
  raise notice 'Eventos de prueba anteriores borrados: %', coalesce(array_length(c_ev, 1), 0);
end;
$limpieza$;

do $$
declare
  c_ev uuid[] := array['f1b7e000-0000-4000-8000-000000000001', 'f1b7e000-0000-4000-8000-000000000002',
                       'f1b7e000-0000-4000-8000-000000000003', 'f1b7e000-0000-4000-8000-000000000004']::uuid[];
begin
  delete from public.event_concluded_positions where event_id = any(c_ev);
  delete from public.event_tiebreak_bracket_matches where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_group_participants where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_groups where event_id = any(c_ev);
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  delete from public.event_participants where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);
end;
$$;

do $$
declare
  c_to constant uuid := '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
  c_ids constant uuid[] := array['f1b7e000-0000-4000-8000-000000000001', 'f1b7e000-0000-4000-8000-000000000002',
                                 'f1b7e000-0000-4000-8000-000000000003', 'f1b7e000-0000-4000-8000-000000000004']::uuid[];
  c_names constant text[] := array['Suizo bye · para jugar', 'Suizo bye · ya jugado', 'Suizo bye · se va antes de R2'];
  c_players constant integer[] := array[5, 5, 6];
  c_rounds constant integer[] := array[3, 4, 4];
  v_ws uuid;
  v_uid uuid;
  v_ev uuid;
  v_p uuid[];
  v_pid uuid;
  v_k integer;
  v_round integer;
  v_pr record;
  v_w uuid;
  v_pending record;
  v_leaver uuid;
  v_cur integer;
  v_reason text;
  v_max_byes integer;
  v_bye2 uuid;
  v_cube uuid;
  v_venue uuid;
begin
  if to_regprocedure('public.swiss_pick_bye_and_pairing(uuid[],uuid[],uuid[])') is null then
    raise exception 'Falta aplicar la migración 0191.';
  end if;

  select w2.id into v_ws
  from public.workspaces w2
  join public.workspace_members wm on wm.workspace_id = w2.id and wm.user_id = c_to
  where w2.name = 'Grupo de prueba' and w2.deleted_at is null;
  if v_ws is null then raise exception 'No se encontró el "Grupo de prueba" de To.'; end if;

  -- Usuarios de prueba autosuficientes (idéntico a las fases de concluir): se dan de alta si no existen y se hacen miembros del grupo.
  for i in 1..8 loop
    v_uid := ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid;
    if not exists (select 1 from auth.users where id = v_uid) then
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change
      ) values (
        '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
        'prueba' || i || '@navidraft-prueba.test', '', now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('display_name', 'Prueba ' || i),
        now(), now(), '', '', '', ''
      );
    end if;
    insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_uid, 'member')
    on conflict (workspace_id, user_id) do nothing;
  end loop;
  if (select count(*) from public.workspace_members where workspace_id = v_ws and user_id::text like 'a5e7a00%') < 8 then
    raise exception 'No quedaron los 8 usuarios de prueba como miembros del grupo.';
  end if;

  for v_k in 1..3 loop
    v_ev := c_ids[v_k];
    insert into public.draft_events
      (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
       top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled, swiss_rounds_manual)
    values
      (v_ev, v_ws, c_names[v_k], now() - interval '1 hour', c_to, c_to, 'swiss', 'bo1',
       4, 'playing', false, now() - interval '1 hour', now() - interval '30 minutes', false, c_rounds[v_k]);

    v_p := '{}';
    for i in 1..c_players[v_k] loop
      insert into public.event_participants (event_id, user_id, role)
      values (v_ev, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player')
      returning id into v_pid;
      v_p := v_p || v_pid;
    end loop;

    -- Ronda 1 por la función REAL (la misma que usa la app).
    perform public.generate_swiss_round(v_ev, 1);

    if v_k = 2 then
      -- Se juegan todas las rondas posibles; al resolver el último cruce de cada ronda el trigger arma la siguiente.
      for v_round in 1..c_rounds[v_k] loop
        for v_pr in
          select id, participant_a_id a, participant_b_id b from public.pairings
          where event_id = v_ev and swiss_round = v_round order by id
        loop
          v_w := case when array_position(v_p, v_pr.a) < array_position(v_p, v_pr.b) then v_pr.a else v_pr.b end;
          update public.pairings set official_winner_participant_id = v_w where id = v_pr.id;
        end loop;
      end loop;
    elsif v_k = 3 then
      -- Ronda 1 jugada salvo el último cruce; uno de esos dos se va y el cruce se resuelve por walkover (apply_walkover_for_participant).
      select id, participant_a_id a, participant_b_id b into v_pending
      from public.pairings where event_id = v_ev and swiss_round = 1 order by id desc limit 1;
      for v_pr in
        select id, participant_a_id a, participant_b_id b from public.pairings
        where event_id = v_ev and swiss_round = 1 and id <> v_pending.id order by id
      loop
        v_w := case when array_position(v_p, v_pr.a) < array_position(v_p, v_pr.b) then v_pr.a else v_pr.b end;
        update public.pairings set official_winner_participant_id = v_w where id = v_pr.id;
      end loop;
      v_leaver := case when array_position(v_p, v_pending.a) > array_position(v_p, v_pending.b) then v_pending.a else v_pending.b end;
      update public.event_participants set left_event_at = now() where id = v_leaver;
      perform public.apply_walkover_for_participant(v_leaver);
    end if;

    select current_swiss_round, swiss_pairing_blocked_reason into v_cur, v_reason from public.draft_events where id = v_ev;
    select coalesce(max(coalesce(array_length(bye_rounds, 1), 0)), 0) into v_max_byes
    from public.event_participants where event_id = v_ev and role = 'player';

    -- Comprobaciones: si algo no es lo esperado, se revierte todo.
    if v_k = 1 then
      if v_cur <> 1 or v_reason is not null then raise exception 'Evento 1: se esperaba la ronda 1 armada, sin bloqueo (ronda %, motivo %).', v_cur, v_reason; end if;
    elsif v_k = 2 then
      if v_cur <> 4 or v_reason is not null or v_max_byes <> 1 then
        raise exception 'Evento 2: se esperaban 4 rondas sin bloqueo y un solo bye por jugador (ronda %, motivo %, máx byes %).', v_cur, v_reason, v_max_byes;
      end if;
    elsif v_k = 3 then
      select ep.id into v_bye2 from public.event_participants ep where ep.event_id = v_ev and 2 = any (ep.bye_rounds);
      if v_cur <> 2 or v_reason is not null or v_bye2 is null or v_bye2 = v_leaver then
        raise exception 'Evento 3: se esperaba la ronda 2 armada con 5 activos y bye a uno que no se fue (ronda %, motivo %, bye %).', v_cur, v_reason, v_bye2;
      end if;
    end if;
  end loop;

  -- Evento 4: programado, con 4 jugadores y 4 rondas (imposible). No se llama a generate_swiss_round: todavía no arrancó.
  select id into v_cube from public.cubes where workspace_id = v_ws order by created_at limit 1;
  select id into v_venue from public.venues where workspace_id = v_ws order by created_at limit 1;
  v_ev := 'f1b7e000-0000-4000-8000-000000000004';
  insert into public.draft_events
    (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
     top_size, status, is_official, random_seating_enabled, swiss_rounds_manual, cube_id, venue_id)
  values
    (v_ev, v_ws, 'Suizo · configuración imposible', now() + interval '1 day', c_to, c_to, 'swiss', 'bo1',
     4, 'scheduled', false, false, 4, v_cube, v_venue);
  for i in 1..4 loop
    insert into public.event_participants (event_id, user_id, role)
    values (v_ev, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player');
  end loop;
  -- Comprobación: el servidor frena el arranque (si no, falta la 0191 completa). El intento se deshace solo.
  begin
    update public.draft_events set status = 'drafting', draft_started_at = now() where id = v_ev;
    raise exception 'Evento 4: el servidor dejó arrancar un Suizo de 4 jugadores con 4 rondas (¿está aplicada la 0191 entera?).';
  exception when check_violation then
    null;
  end;
  if (select status from public.draft_events where id = v_ev) <> 'scheduled' then
    raise exception 'Evento 4: tenía que quedar programado.';
  end if;
end;
$$;

commit;

-- Resumen (esto es lo que se ve al correr el script): ronda actual, byes por ronda, quién se fue, estado, rondas pedidas y jugadores.
select de.name as evento,
       de.current_swiss_round as ronda_actual,
       (select string_agg('R' || r || ': ' || coalesce(u.display_name, '?'), ' · ' order by r)
          from public.event_participants ep
          cross join lateral unnest(ep.bye_rounds) as r
          left join public.users u on u.id = ep.user_id
         where ep.event_id = de.id) as byes,
       (select string_agg(coalesce(u.display_name, '?'), ', ') from public.event_participants ep
          left join public.users u on u.id = ep.user_id
         where ep.event_id = de.id and ep.left_event_at is not null) as se_fue,
       de.status as estado,
       de.swiss_rounds_manual as rondas_pedidas,
       (select count(*) from public.event_participants ep where ep.event_id = de.id and ep.role = 'player') as jugadores
from public.draft_events de
where de.id = any(array['f1b7e000-0000-4000-8000-000000000001', 'f1b7e000-0000-4000-8000-000000000002',
                        'f1b7e000-0000-4000-8000-000000000003', 'f1b7e000-0000-4000-8000-000000000004']::uuid[])
order by de.name;
