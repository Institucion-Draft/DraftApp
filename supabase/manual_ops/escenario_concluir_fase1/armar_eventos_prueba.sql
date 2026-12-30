-- Fase 1 (concluir → congelar → candado → reabrir) — arma 2 eventos OFICIALES de prueba en el "Grupo de prueba".
-- Pegar entero en el SQL Editor y ejecutar. Idempotente: primero borra los eventos con ids fijos y los vuelve a armar.
-- Requiere: 0183 aplicada y To como miembro del "Grupo de prueba". Crea solo (si faltan) los 8 usuarios a5e7a00N y los
-- hace miembros del grupo: no depende del escenario_navidraft.
-- Una sola transacción: si algo falla no queda nada.
--
-- EVENTO 1  f1a5e700-…-0001  "Fase1 RR sin top"   Todos contra todos, 8 jugadores, BO3, status playing, hace 10 días.
--   27 de 28 cruces jugados. Queda SIN jugar Prueba 7 vs Prueba 8 (si se jugaran todos, la app lo pasa sola a
--   "completed" y no aparece el botón). Resultados: Prueba 1 gana todo (7/7, líder único); Prueba 2, 3 y 4 forman un
--   ciclo (2>4, 4>3, 3>2) y ganan a los 5-8 (5/7 cada uno); 5>6>7>8 en orden (Prueba 5: 3/7).
--   Qué paga hoy al concluir: 1º Prueba 1; 2º Prueba 2, 3 y 4 (comparten); 3º Prueba 5.
-- EVENTO 2  f1a5e700-…-0002  "Fase1 Copa"          Grupos + Copa: 2 zonas de 4, pasan 2 por zona, sin comodines.
--   Zonas sorteadas con draw_zones (al azar); dentro de cada zona gana siempre el de número más bajo. Al cerrar la
--   fase se arman solas la Copa principal (4: semis formadas SIN jugar) y la Consuelo (4, sin jugar).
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

-- 0) Limpieza previa (los mismos ids de borrar_eventos_prueba.sql).
do $$
declare
  c_ev uuid[] := array['f1a5e700-0000-4000-8000-000000000001', 'f1a5e700-0000-4000-8000-000000000002']::uuid[];
begin
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);
end;
$$;

do $$
declare
  c_to constant uuid := '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
  c_rr constant uuid := 'f1a5e700-0000-4000-8000-000000000001';
  c_cup constant uuid := 'f1a5e700-0000-4000-8000-000000000002';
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
  v_row record;
  v_groups integer;
  v_semis integer;
begin
  if to_regclass('public.event_concluded_positions') is null then
    raise exception 'Falta aplicar la migración 0183.';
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

  -- Para las funciones que miran auth.uid() (draw_zones): se actúa como To, sólo dentro de esta transacción.
  perform set_config('request.jwt.claim.sub', c_to::text, true);
  -- Los eventos tienen que caer en la temporada ACTUAL (si no, los puntos aportan a una cerrada).
  if v_inicio - interval '1 hour' < (select max(c.starts_at) from public.season_calendar c where c.starts_at <= now()) then
    raise exception 'La temporada actual arrancó hace menos de 7 días: no se puede datar el escenario dentro de ella y a la vez pasar la espera de 7 días. Reintentar más adelante.';
  end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- ===== EVENTO 1: todos contra todos sin top =====
  insert into public.draft_events
    (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
     top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
  values
    (c_rr, v_ws, 'Fase1 RR sin top', v_inicio - interval '1 hour', c_to, c_to, 'round_robin', 'bo3',
     null, 'playing', true, v_inicio - interval '1 hour', v_inicio, false);

  v_p := '{}';
  for i in 1..8 loop
    insert into public.event_participants (event_id, user_id, role)
    values (c_rr, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player')
    returning id into v_pid;
    v_p := v_p || v_pid;
  end loop;

  for i in 1..8 loop
    for j in (i + 1)..8 loop
      insert into public.pairings (event_id, participant_a_id, participant_b_id)
      values (c_rr, least(v_p[i], v_p[j]), greatest(v_p[i], v_p[j]));
    end loop;
  end loop;

  foreach r in array array[
    '12','13','14','15','16','17','18',
    '24','43','32',
    '25','26','27','28','35','36','37','38','45','46','47','48',
    '56','57','58','67','68'
  ] loop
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
    raise exception 'El evento 1 no quedó en "playing" (¿se auto-completó?).';
  end if;

  -- ===== EVENTO 2: Grupos + Copa =====
  insert into public.draft_events
    (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
     top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled,
     zones_count, zone_qualifiers, zone_wildcards)
  values
    (c_cup, v_ws, 'Fase1 Copa', v_inicio - interval '1 hour', c_to, c_to, 'zones_knockout', 'bo3',
     null, 'playing', true, v_inicio - interval '1 hour', v_inicio, false,
     2, 2, 0);

  for i in 1..8 loop
    insert into public.event_participants (event_id, user_id, role)
    values (c_cup, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player');
  end loop;

  perform public.draw_zones(c_cup, 2, 2, 0, false);

  -- Gana siempre el de número más bajo (el número es el 8.º carácter del id de usuario). El último cruce resuelto
  -- cierra la fase de grupos y arma las copas (trigger de zonas).
  v_n := 0;
  for v_row in
    select p.id as pairing_id, ea.id as a_id, eb.id as b_id,
           substr(ea.user_id::text, 8, 1)::int as a_n, substr(eb.user_id::text, 8, 1)::int as b_n
    from public.pairings p
    join public.event_participants ea on ea.id = p.participant_a_id
    join public.event_participants eb on eb.id = p.participant_b_id
    where p.event_id = c_cup and p.stage in ('zone', 'interzonal')
    order by p.id
  loop
    for g in 1..2 loop
      v_n := v_n + 1;
      insert into public.matches (pairing_id, match_number, match_type, status, started_at)
      values (v_row.pairing_id, g, 'draft', 'in_progress', v_inicio + v_n * interval '5 minutes')
      returning id into v_match;
      update public.matches
      set status = 'completed',
          winner_participant_id = case when v_row.a_n < v_row.b_n then v_row.a_id else v_row.b_id end,
          ended_at = v_inicio + v_n * interval '5 minutes' + interval '4 minutes'
      where id = v_match;
    end loop;
  end loop;

  select count(*) into v_groups from public.event_tiebreak_groups
  where event_id = c_cup and group_origin = 'knockout_bracket' and status <> 'superseded';
  select count(*) into v_semis from public.event_tiebreak_bracket_matches bm
  join public.event_tiebreak_groups g on g.id = bm.group_id
  where g.event_id = c_cup and g.group_origin = 'knockout_bracket' and bm.bracket_phase = 'semi' and bm.winner_participant_id is null;
  if v_groups <> 1 or v_semis <> 2 then
    raise exception 'La Copa no quedó con las semis formadas (grupos=%, semis sin jugar=%). Revisar zones_cups_log del evento.', v_groups, v_semis;
  end if;
  if (select status from public.draft_events where id = c_cup) <> 'playing' then
    raise exception 'El evento 2 no quedó en "playing".';
  end if;
end;
$$;

commit;

-- Resumen: qué se armó.
select de.name, de.id, de.status, de.is_official, de.scheduled_for::date as fecha,
       (select count(*) from public.event_participants ep where ep.event_id = de.id and ep.role = 'player') as inscriptos,
       (select count(*) from public.pairings p where p.event_id = de.id and p.official_winner_participant_id is null and p.stage is distinct from 'bracket') as cruces_sin_jugar
from public.draft_events de
where de.id in ('f1a5e700-0000-4000-8000-000000000001', 'f1a5e700-0000-4000-8000-000000000002')
order by de.name;
