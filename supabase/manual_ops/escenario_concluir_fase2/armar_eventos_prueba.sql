-- Fase 2 (orden por winrate + mínimo de 3 enfrentamientos) — arma 1 evento OFICIAL de prueba en el "Grupo de prueba".
-- Pegar entero en el SQL Editor y ejecutar. Idempotente: borra el evento con id fijo y lo vuelve a armar.
-- Requiere: 0183, 0184 y 0185 aplicadas, y To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios
-- a5e7a00N y los hace miembros. Una sola transacción.
--
-- EVENTO  f2a5e700-…-0001  "Fase2 RR ganados"   Todos contra todos, 6 jugadores, BO3, status playing, hace 10 días.
--   Cruces jugados (ganador > perdedor): 1>2 1>3 1>4 1>5 1>6 · 2>4 2>5 2>6 · 3>2 3>4 3>5.
--   Sin jugar: 3-6, 4-5, 4-6, 5-6 (así el evento sigue "playing" y se puede dar por concluido).
--   Lo que muestra:
--     * Prueba 2 tiene 3 ganados de 5 enfrentamientos; Prueba 3 tiene 3 ganados de 4 (le falta jugar con Prueba 6).
--       Mismos ganados => COMPARTEN 2º (no importa el cruce que falta).
--     * Prueba 4 y Prueba 5: 0 ganados con 3 completados => comparten 3º.
--     * Prueba 6 completó sólo 2 enfrentamientos: no llega al mínimo de 3 y no entra al podio.
--   Qué paga al concluir (líder único Prueba 1): 1º Prueba 1; 2º Prueba 2 y Prueba 3; 3º Prueba 4 y Prueba 5.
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
  c_ev uuid[] := array['f2a5e700-0000-4000-8000-000000000001']::uuid[];
begin
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);
end;
$$;

do $$
declare
  c_to constant uuid := '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
  c_rr constant uuid := 'f2a5e700-0000-4000-8000-000000000001';
  v_ws uuid;
  v_inicio timestamptz := now() - interval '7 days 2 hours'; -- scheduled_for = v_inicio - 1 h: ya pasaron los 7 días de espera y cae en la temporada ACTUAL
  v_p uuid[];
  v_pid uuid;
  v_uid uuid;
  v_pairing uuid;
  v_match uuid;
  v_n integer := 0;
  r text;
  w integer;
  l integer;
  g integer;
begin
  -- Los eventos tienen que caer en la temporada ACTUAL (si no, los puntos aportan a una cerrada).
  if v_inicio - interval '1 hour' < (select max(c.starts_at) from public.season_calendar c where c.starts_at <= now()) then
    raise exception 'La temporada actual arrancó hace menos de 7 días: no se puede datar el escenario dentro de ella y a la vez pasar la espera de 7 días. Reintentar más adelante.';
  end if;
  if to_regclass('public.event_concluded_positions') is null then
    raise exception 'Falta aplicar la migración 0183.';
  end if;
  if not exists (select 1 from pg_proc where proname = 'conclude_event' and pronargs = 3) then
    raise exception 'Falta aplicar la migración 0185.';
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

  insert into public.draft_events
    (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
     top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
  values
    (c_rr, v_ws, 'Fase2 RR ganados', v_inicio - interval '1 hour', c_to, c_to, 'round_robin', 'bo3',
     null, 'playing', true, v_inicio - interval '1 hour', v_inicio, false);

  v_p := '{}';
  for i in 1..6 loop
    insert into public.event_participants (event_id, user_id, role)
    values (c_rr, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player')
    returning id into v_pid;
    v_p := v_p || v_pid;
  end loop;

  for i in 1..6 loop
    for j in (i + 1)..6 loop
      insert into public.pairings (event_id, participant_a_id, participant_b_id)
      values (c_rr, least(v_p[i], v_p[j]), greatest(v_p[i], v_p[j]));
    end loop;
  end loop;

  foreach r in array array['12','13','14','15','16','24','25','26','32','34','35'] loop
    w := substr(r, 1, 1)::int;
    l := substr(r, 2, 1)::int;
    select id into strict v_pairing from public.pairings
    where event_id = c_rr and participant_a_id = least(v_p[w], v_p[l]) and participant_b_id = greatest(v_p[w], v_p[l]);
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

  if (select status from public.draft_events where id = c_rr) <> 'playing' then
    raise exception 'El evento no quedó en "playing" (¿se auto-completó?).';
  end if;
end;
$$;

commit;
