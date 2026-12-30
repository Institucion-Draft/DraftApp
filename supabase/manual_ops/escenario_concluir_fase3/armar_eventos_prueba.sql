-- Fase 3 (top 4 y Suizo) — arma 4 eventos OFICIALES de prueba en el "Grupo de prueba", todos en juego, hace 10 días.
-- Pegar entero en el SQL Editor y ejecutar. Idempotente: borra los eventos con ids fijos y los vuelve a armar.
-- Requiere: 0183 a 0186 aplicadas y To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios a5e7a00N.
-- Una sola transacción: si algo falla no queda nada.
--
-- Todos son de 6 jugadores (Prueba 1 a 6). Tabla de la fase regular de los dos todos contra todos + top 4:
--   Prueba 1 gana a todos (5 ganados) · Prueba 2 y Prueba 3: 3 ganados cada uno (su cruce entre ellos queda SIN jugar)
--   Prueba 4: 2 ganados · Prueba 5: 1 · Prueba 6: 0.   Siembra del top 4: 1º Prueba 1, 2º Prueba 2, 3º Prueba 3, 4º Prueba 4.
--
--  f3a5e700-…-0001  "Fase3 Top4 semis sin jugar"  RR + top 4, semis armadas y sin jugar.
--        Al concluir: 1º Prueba 1 · 2º Prueba 2 y Prueba 3 (comparten, 3 ganados) · 3º Prueba 4.
--  f3a5e700-…-0002  "Fase3 Top4 semis jugadas"    RR + top 4, las dos semis jugadas (ganan Prueba 1 y Prueba 3); final y 3º/4º armados
--        y sin jugar. Al concluir: 1º Prueba 1 (mejor sembrado de los finalistas) · 2º Prueba 3 · 3º vacante (huérfano).
--  f3a5e700-…-0003  "Fase3 Top4 sin semis"        RR + top 4 con la fase regular a medias y sin bracket.
--        Al concluir: trunco, sin campeón y nadie suma.
--  f3a5e700-…-0004  "Fase3 Suizo semis sin jugar" Suizo + top 4, 3 rondas, semis armadas y sin jugar.
--        Puntos suizos: Prueba 1 9 · Prueba 2 y 3 6 · Prueba 4 3.  Al concluir: 1º Prueba 1 · 2º Prueba 2 y Prueba 3 · 3º Prueba 4.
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
  c_ev uuid[] := array['f3a5e700-0000-4000-8000-000000000001', 'f3a5e700-0000-4000-8000-000000000002',
                       'f3a5e700-0000-4000-8000-000000000003', 'f3a5e700-0000-4000-8000-000000000004']::uuid[];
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
  c_ids constant uuid[] := array['f3a5e700-0000-4000-8000-000000000001', 'f3a5e700-0000-4000-8000-000000000002',
                                 'f3a5e700-0000-4000-8000-000000000003', 'f3a5e700-0000-4000-8000-000000000004']::uuid[];
  c_names constant text[] := array['Fase3 Top4 semis sin jugar', 'Fase3 Top4 semis jugadas', 'Fase3 Top4 sin semis', 'Fase3 Suizo semis sin jugar'];
  v_ws uuid;
  v_inicio timestamptz := now() - interval '7 days 2 hours'; -- scheduled_for = v_inicio - 1 h: ya pasaron los 7 días de espera y cae en la temporada ACTUAL
  v_uid uuid;
  v_p uuid[];
  v_pid uuid;
  v_ev uuid;
  v_k integer;
  v_pairing uuid;
  v_match uuid;
  v_n integer := 0;
  v_group uuid;
  v_swiss boolean;
  r text;
  w integer;
  l integer;
  g integer;
  v_round integer;
  v_results text[];
begin
  -- Los eventos tienen que caer en la temporada ACTUAL (si no, los puntos aportan a una cerrada).
  if v_inicio - interval '1 hour' < (select max(c.starts_at) from public.season_calendar c where c.starts_at <= now()) then
    raise exception 'La temporada actual arrancó hace menos de 7 días: no se puede datar el escenario dentro de ella y a la vez pasar la espera de 7 días. Reintentar más adelante.';
  end if;
  if to_regprocedure('public._topcut_positions(uuid)') is null then
    raise exception 'Falta aplicar la migración 0186.';
  end if;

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
    v_swiss := (v_k = 4);
    insert into public.draft_events
      (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
       top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled,
       current_swiss_round, swiss_rounds_total)
    values
      (v_ev, v_ws, c_names[v_k], v_inicio - interval '1 hour', c_to, c_to,
       case when v_swiss then 'swiss' else 'round_robin' end, 'bo3',
       4, 'playing', true, v_inicio - interval '1 hour', v_inicio, false,
       case when v_swiss then 3 end, case when v_swiss then 3 end);

    v_p := '{}';
    for i in 1..6 loop
      insert into public.event_participants (event_id, user_id, role)
      values (v_ev, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player')
      returning id into v_pid;
      v_p := v_p || v_pid;
    end loop;

    if v_swiss then
      -- "ganador perdedor ronda": Prueba 1 gana 3 (9 pts), Prueba 2 y Prueba 3 ganan 2 (6 pts), Prueba 4 gana 1 (3 pts).
      v_results := array['121','351','461','132','252','143','263','363'];
      v_results := array['121','351','461','132','252','143','263','363'];
      foreach r in array v_results loop
        w := substr(r, 1, 1)::int;
        l := substr(r, 2, 1)::int;
        v_round := substr(r, 3, 1)::int;
        insert into public.pairings (event_id, participant_a_id, participant_b_id, swiss_round)
        values (v_ev, least(v_p[w], v_p[l]), greatest(v_p[w], v_p[l]), v_round)
        returning id into v_pairing;
        update public.pairings set official_winner_participant_id = v_p[w] where id = v_pairing;
      end loop;
    else
      for i in 1..6 loop
        for j in (i + 1)..6 loop
          insert into public.pairings (event_id, participant_a_id, participant_b_id)
          values (v_ev, least(v_p[i], v_p[j]), greatest(v_p[i], v_p[j]));
        end loop;
      end loop;
      if v_k = 3 then
        v_results := array['12','13','14','15','16','25','26','35'];
      else
        v_results := array['12','13','14','15','16','24','25','26','34','35','36','45','46','56'];
      end if;
      foreach r in array v_results loop
        w := substr(r, 1, 1)::int;
        l := substr(r, 2, 1)::int;
        select id into strict v_pairing from public.pairings
        where event_id = v_ev and participant_a_id = least(v_p[w], v_p[l]) and participant_b_id = greatest(v_p[w], v_p[l]);
        for g in 1..2 loop
          v_n := v_n + 1;
          insert into public.matches (pairing_id, match_number, match_type, status, started_at)
          values (v_pairing, g, 'draft', 'in_progress', v_inicio + v_n * interval '5 minutes')
          returning id into v_match;
          update public.matches
          set status = 'completed', winner_participant_id = v_p[w], ended_at = v_inicio + v_n * interval '5 minutes' + interval '4 minutes'
          where id = v_match;
        end loop;
      end loop;
    end if;

    -- Semifinales armadas con la siembra 1º Prueba 1, 2º Prueba 2, 3º Prueba 3, 4º Prueba 4 (menos el evento 3).
    if v_k <> 3 then
      v_group := public.create_bracket_tiebreak_group(v_ev, array[v_p[1], v_p[2], v_p[3], v_p[4]]);
      update public.event_tiebreak_groups
      set group_origin = case when v_swiss then 'swiss_topcut' else 'round_robin_topcut' end
      where id = v_group;
    end if;

    -- Evento 2: las dos semis jugadas (ganan Prueba 1 y Prueba 3); final y 3º/4º armados y sin jugar.
    if v_k = 2 then
      update public.event_tiebreak_bracket_matches set winner_participant_id = v_p[1]
       where group_id = v_group and bracket_phase = 'semi' and v_p[1] in (participant_a_id, participant_b_id);
      update public.event_tiebreak_bracket_matches set winner_participant_id = v_p[3]
       where group_id = v_group and bracket_phase = 'semi' and v_p[3] in (participant_a_id, participant_b_id);
      insert into public.event_tiebreak_bracket_matches (group_id, bracket_phase, participant_a_id, participant_b_id)
      values (v_group, 'final', v_p[1], v_p[3]);
      insert into public.event_tiebreak_bracket_matches (group_id, bracket_phase, participant_a_id, participant_b_id)
      values (v_group, 'third_place', v_p[4], v_p[2]);
    end if;

    if (select status from public.draft_events where id = v_ev) <> 'playing' then
      raise exception 'El evento % no quedó en "playing".', c_names[v_k];
    end if;
  end loop;
end;
$$;

commit;
