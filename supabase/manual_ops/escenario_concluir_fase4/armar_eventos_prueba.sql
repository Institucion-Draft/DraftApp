-- Fase 4 (Copa) — arma 4 Copas OFICIALES de prueba (8 jugadores, BO1) en el "Grupo de prueba", todas en juego.
-- Pegar entero en el SQL Editor y ejecutar. Idempotente: borra los eventos con ids fijos y los vuelve a armar.
-- Requiere: 0183 a 0189 aplicadas y To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios a5e7a00N.
-- Una sola transacción: si algo falla no queda nada. En cada cruce que se juega gana el jugador "A" del cruce
-- (el de arriba en la llave); el sorteo es al azar, así que los nombres cambian cada vez que se arma.
--
--  f4a5e700-…-0001  "Fase4 Copa sin semis"        Llave sorteada y NADA jugado (cuartos armados).
--        Al concluir: trunca. Sin campeón, nadie suma (tampoco la Copa Consuelo).
--  f4a5e700-…-0002  "Fase4 Copa semis sin jugar"  Cuartos jugados (los 4 ganadores ya están en semis), semis sin jugar.
--        Al concluir: 1º uno de los 4 (el mejor sembrado); los otros 3 comparten el 2º (mismos ganados). La Consuelo se
--        posiciona igual (sus semis están armadas): 1001 y tres compartidos en 1002. Puntos Consuelo fijos 3 / 1 / 1.
--  f4a5e700-…-0003  "Fase4 Copa una semi jugada"  Cuartos y UNA semi jugadas.
--        Al concluir: 1º ganador de la semi jugada, 2º el mejor de la semi sin jugar, 3º el perdedor de la jugada.
--  f4a5e700-…-0004  "Fase4 Copa semis jugadas"    Las dos semis jugadas; final y 3º/4º armados y sin jugar.
--        Al concluir: 1º y 2º los dos finalistas (1º el mejor de la tabla del día); 3º vacante (nadie suma el 3º).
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
  c_ev uuid[] := array['f4a5e700-0000-4000-8000-000000000001', 'f4a5e700-0000-4000-8000-000000000002',
                       'f4a5e700-0000-4000-8000-000000000003', 'f4a5e700-0000-4000-8000-000000000004']::uuid[];
begin
  delete from public.event_concluded_positions where event_id = any(c_ev);
  delete from public.knockout_slots where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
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
  c_ids constant uuid[] := array['f4a5e700-0000-4000-8000-000000000001', 'f4a5e700-0000-4000-8000-000000000002',
                                 'f4a5e700-0000-4000-8000-000000000003', 'f4a5e700-0000-4000-8000-000000000004']::uuid[];
  c_names constant text[] := array['Fase4 Copa sin semis', 'Fase4 Copa semis sin jugar', 'Fase4 Copa una semi jugada', 'Fase4 Copa semis jugadas'];
  v_ws uuid;
  v_inicio timestamptz := now() - interval '7 days 2 hours'; -- scheduled_for = v_inicio - 1 h: ya pasaron los 7 días de espera y cae en la temporada ACTUAL
  v_uid uuid;
  v_ev uuid;
  v_k integer;
  v_n integer := 0;
  v_bm record;
  v_match uuid;
begin
  if to_regprocedure('public._copa_positions(uuid, text)') is null then
    raise exception 'Falta aplicar la migración 0188.';
  end if;
  perform set_config('request.jwt.claim.sub', c_to::text, true);
  -- Los eventos tienen que caer en la temporada ACTUAL (si no, los puntos aportan a una cerrada).
  if v_inicio - interval '1 hour' < (select max(c.starts_at) from public.season_calendar c where c.starts_at <= now()) then
    raise exception 'La temporada actual arrancó hace menos de 7 días: no se puede datar el escenario dentro de ella y a la vez pasar la espera de 7 días. Reintentar más adelante.';
  end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  select w2.id into v_ws
  from public.workspaces w2
  join public.workspace_members wm on wm.workspace_id = w2.id and wm.user_id = c_to
  where w2.name = 'Grupo de prueba' and w2.deleted_at is null;
  if v_ws is null then raise exception 'No se encontró el "Grupo de prueba" de To.'; end if;

  -- Usuarios de prueba autosuficientes (idéntico a bloque1 de escenario_navidraft): se dan de alta en auth.users si no
  -- existen (el trigger handle_new_user crea el perfil) y se hacen miembros del grupo. Re-corrible: no duplica nada.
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


  for v_k in 1..4 loop
    v_ev := c_ids[v_k];
    insert into public.draft_events
      (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format, topcut_format,
       status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
    values
      (v_ev, v_ws, c_names[v_k], v_inicio - interval '1 hour', c_to, c_to, 'knockout', 'bo1', 'bo1',
       'playing', true, v_inicio - interval '1 hour', v_inicio, false);
    for i in 1..8 loop
      insert into public.event_participants (event_id, user_id, role)
      values (v_ev, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player');
    end loop;
    perform public.draw_knockout_bracket(v_ev);

    -- Fases a jugar: 2 = cuartos; 3 = cuartos y una semi; 4 = cuartos y las dos semis.
    if v_k >= 2 then
      for v_bm in
        select bm.id, bm.pairing_id, bm.participant_a_id, bm.bracket_phase
        from public.event_tiebreak_bracket_matches bm
        join public.event_tiebreak_groups g on g.id = bm.group_id and g.event_id = v_ev and g.group_origin = 'knockout_bracket'
        where bm.bracket_phase = 'quarter' and bm.winner_participant_id is null
      loop
        v_n := v_n + 1;
        insert into public.matches (pairing_id, match_number, match_type, status, tiebreak_round, started_at)
        values (v_bm.pairing_id, 1, 'tiebreak', 'in_progress', 1, v_inicio + v_n * interval '5 minutes') returning id into v_match;
        update public.matches set status = 'completed', winner_participant_id = v_bm.participant_a_id,
               ended_at = v_inicio + v_n * interval '5 minutes' + interval '4 minutes' where id = v_match;
      end loop;
    end if;
    if v_k >= 3 then
      for v_bm in
        select bm.id, bm.pairing_id, bm.participant_a_id
        from public.event_tiebreak_bracket_matches bm
        join public.event_tiebreak_groups g on g.id = bm.group_id and g.event_id = v_ev and g.group_origin = 'knockout_bracket'
        where bm.bracket_phase = 'semi' and bm.winner_participant_id is null
        order by bm.id
        limit (case when v_k = 3 then 1 else 2 end)
      loop
        v_n := v_n + 1;
        insert into public.matches (pairing_id, match_number, match_type, status, tiebreak_round, started_at)
        values (v_bm.pairing_id, 1, 'tiebreak', 'in_progress', 1, v_inicio + v_n * interval '5 minutes') returning id into v_match;
        update public.matches set status = 'completed', winner_participant_id = v_bm.participant_a_id,
               ended_at = v_inicio + v_n * interval '5 minutes' + interval '4 minutes' where id = v_match;
      end loop;
    end if;

    if (select status from public.draft_events where id = v_ev) <> 'playing' then
      raise exception 'El evento % no quedó en "playing".', c_names[v_k];
    end if;
  end loop;
end;
$$;

commit;
