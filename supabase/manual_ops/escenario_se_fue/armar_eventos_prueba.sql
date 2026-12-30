-- Fase 4 ("Se fue", decision E) - arma 3 eventos OFICIALES de prueba en el "Grupo de prueba" (To es el organizador).
-- Pegar entero en el SQL Editor y ejecutar. Idempotente. Una sola transaccion: si algo no da lo esperado, no queda nada.
-- Empieza BORRANDO todos los eventos de prueba de cualquier escenario anterior (ver el bloque de limpieza), asi quedan solo estos.
-- Requiere la migracion 0193 aplicada y To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios a5e7a00N y los hace miembros.
-- Los tres son Todos contra todos BO1 SIN top, en juego, programados hace 10 dias.
--
--  f7a5e700-...-0001  "Se fue - para probar (5 jug.)"
--     Ya hay 5 de los 10 cruces jugados (los que ganan los de numero menor: entre Prueba 1, 2 y 3, y 1 y 2 contra 4). Quedan pendientes los otros 5.
--     PARA PROBAR en la app: entrar al perfil de un jugador en el evento y marcarlo como "se fue" (el boton dice "Me estoy yendo" / "Marcar
--     como ido/a"): sus cruces pendientes pasan a ser victorias de sus rivales por walkover. Marcar DESPUES a otro jugador contra el que ya
--     tenia un cruce pendiente: ese cruce lo gana el que se fue DESPUES. Revertir al que se fue primero: el cruce se reabre y lo gana quien volvio.
--  f7a5e700-...-0002  "Se fue - dos que se fueron (6 jug.)"
--     Prueba 5 se fue hace 10 min y Prueba 6 hace 5 min (el script llama a apply_walkover_for_participant como la app, en ese orden).
--     ESPERADO: el cruce Prueba 5 vs Prueba 6 lo gana Prueba 6 (se fue despues); los demas cruces de ambos los ganan sus rivales activos.
--     Quedan pendientes solo 4 cruces entre los que siguen (Prueba 1 vs 4, 2 vs 3, 2 vs 4 y 3 vs 4).
--     Si como organizador revertis a Prueba 5, ese cruce se reabre y pasa a ganarlo Prueba 5 (que volvio; Prueba 6 sigue afuera).
--  f7a5e700-...-0003  "Se fue - calidad de rivales (8 jug.)"
--     Prueba 1, 5 y 6 empatan con 5 victorias en un ciclo (1>6, 6>5, 5>1). Prueba 8 se fue primero (hace 3 dias) y Prueba 7 despues (hace 2 dias);
--     varios de sus cruces se resolvieron por walkover, incluido el cruce entre ellos dos (lo gana Prueba 7, que se fue despues).
--     La calidad de rivales usa el RECORD REAL: los walkovers no suman como rival vencido ni como victorias del rival.
--     Con eso la cascada da Prueba 5 > Prueba 1 > Prueba 6; contando los walkovers daba Prueba 1 > Prueba 6 > Prueba 5.
--     PARA PROBAR: abrirlo como organizador; el desempate por el 1er puesto se arma con ese orden de siembra (5, 1, 6).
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
  c_to constant uuid := '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
  c_ids constant uuid[] := array['f7a5e700-0000-4000-8000-000000000001', 'f7a5e700-0000-4000-8000-000000000002',
                                 'f7a5e700-0000-4000-8000-000000000003']::uuid[];
  c_names constant text[] := array['Se fue - para probar (5 jug.)', 'Se fue - dos que se fueron (6 jug.)', 'Se fue - calidad de rivales (8 jug.)'];
  c_players constant integer[] := array[5, 6, 8];
  v_ws uuid;
  v_uid uuid;
  v_ev uuid;
  v_p uuid[];
  v_pid uuid;
  v_k integer;
  v_i integer;
  v_j integer;
  v_w integer;
  v_pending boolean;
  v_got text;
  -- Evento 3: [i, j, ganador, forzado(1 = lo resuelve el walkover de quien se fue)] con indices 1..8 (Prueba N)
  c_e3 constant integer[] := array[
    1,2,1,0, 1,3,3,0, 1,4,1,0, 1,5,5,0, 1,6,1,0, 1,7,1,0,
    1,8,1,1, 2,3,2,0, 2,4,2,0, 2,5,5,0, 2,6,2,0, 2,7,7,0,
    2,8,2,1, 3,4,4,0, 3,5,5,0, 3,6,6,0, 3,7,3,0, 3,8,3,0,
    4,5,4,0, 4,6,6,0, 4,7,4,1, 4,8,4,1, 5,6,6,0, 5,7,5,0,
    5,8,5,1, 6,7,6,1, 6,8,6,1, 7,8,7,1];
  v_idx integer;
begin
  select w2.id into v_ws
  from public.workspaces w2
  join public.workspace_members wm on wm.workspace_id = w2.id and wm.user_id = c_to
  where w2.name = 'Grupo de prueba' and w2.deleted_at is null;
  if v_ws is null then raise exception 'No se encontro el "Grupo de prueba" de To.'; end if;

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
       top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
    values
      (v_ev, v_ws, c_names[v_k], now() - interval '10 days', c_to, c_to, 'round_robin', 'bo1',
       null, 'playing', true, now() - interval '10 days', now() - interval '10 days' + interval '1 hour', false);

    v_p := '{}';
    for i in 1..c_players[v_k] loop
      insert into public.event_participants (event_id, user_id, role)
      values (v_ev, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player')
      returning id into v_pid;
      v_p := v_p || v_pid;
    end loop;

    for v_i in 1..c_players[v_k] loop
      for v_j in (v_i + 1)..c_players[v_k] loop
        v_w := null;
        v_pending := false;
        if v_k = 1 then
          -- 5 jugadores: solo estan jugados los cruces entre Prueba 1, 2 y 3 (gana el de numero menor) y los de Prueba 1 y 2 contra Prueba 4.
          if v_i <= 3 and v_j <= 3 then v_w := v_i;
          elsif v_i <= 2 and v_j = 4 then v_w := v_i;
          else v_pending := true; end if;
        elsif v_k = 2 then
          -- 6 jugadores: solo estan jugados Prueba 1 vs 2 y Prueba 1 vs 3 (gana Prueba 1); el resto queda pendiente.
          if v_i = 1 and v_j <= 3 then v_w := v_i;
          else v_pending := true; end if;
        else
          v_idx := null;
          for v_idx in 0..(cardinality(c_e3) / 4 - 1) loop
            if c_e3[v_idx * 4 + 1] = v_i and c_e3[v_idx * 4 + 2] = v_j then
              v_w := c_e3[v_idx * 4 + 3];
              v_pending := (c_e3[v_idx * 4 + 4] = 1);   -- los forzados se dejan pendientes y los resuelven los walkovers de Prueba 7 y 8
              exit;
            end if;
          end loop;
        end if;
        insert into public.pairings (event_id, participant_a_id, participant_b_id, official_winner_participant_id)
        values (v_ev, least(v_p[v_i], v_p[v_j]), greatest(v_p[v_i], v_p[v_j]),
                case when v_pending or v_w is null then null else v_p[v_w] end);
      end loop;
    end loop;

    if v_k = 2 then
      -- Prueba 5 se va primero y Prueba 6 despues; se llama a la funcion de la app en ese orden.
      update public.event_participants set left_event_at = now() - interval '10 minutes' where id = v_p[5];
      update public.event_participants set left_event_at = now() - interval '5 minutes' where id = v_p[6];
      perform public.apply_walkover_for_participant(v_p[5]);
      perform public.apply_walkover_for_participant(v_p[6]);
      if (select official_winner_participant_id from public.pairings
          where event_id = v_ev and participant_a_id = least(v_p[5], v_p[6]) and participant_b_id = greatest(v_p[5], v_p[6])) is distinct from v_p[6] then
        raise exception 'Evento 2: el cruce entre Prueba 5 y Prueba 6 no quedo ganado por Prueba 6 (se fue despues). Esta aplicada la 0193?';
      end if;
    elsif v_k = 3 then
      -- Se van Prueba 8 (hace 3 dias) y despues Prueba 7 (hace 2 dias); sus cruces pendientes se resuelven por walkover como en la app.
      update public.event_participants set left_event_at = now() - interval '3 days' where id = v_p[8];
      update public.event_participants set left_event_at = now() - interval '2 days' where id = v_p[7];
      perform public.apply_walkover_for_participant(v_p[8]);
      perform public.apply_walkover_for_participant(v_p[7]);
    end if;

    if v_k = 1 and (select count(*) from public.pairings where event_id = v_ev and official_winner_participant_id is null) <> 5 then
      raise exception 'Evento 1: se esperaban 5 cruces pendientes.';
    end if;
    if v_k = 3 then
      if exists (select 1 from public.pairings where event_id = v_ev and official_winner_participant_id is null) then
        raise exception 'Evento 3: quedaron cruces sin resolver.';
      end if;
      select string_agg(coalesce(w.n, 0)::text, ',' order by array_position(v_p, ep.id)) into v_got
      from public.event_participants ep
      left join (select official_winner_participant_id as id, count(*) n from public.pairings where event_id = v_ev group by 1) w on w.id = ep.id
      where ep.event_id = v_ev and ep.role = 'player';
      if v_got <> '5,4,3,4,5,5,2,0' then raise exception 'Evento 3: victorias % y se esperaban 5,4,3,4,5,5,2,0.', v_got; end if;
    end if;
    if v_k = 2 and (select count(*) from public.pairings where event_id = v_ev and official_winner_participant_id is null) <> 4 then
      raise exception 'Evento 2: se esperaban 4 cruces pendientes.';
    end if;
    -- Los pairings se insertan ya resueltos: el trigger que marca "desempate pendiente" solo corre al CERRAR un cruce, asi que se calcula aca.
    perform public.compute_event_champion(v_ev);
    if v_k < 3 and exists (select 1 from public.draft_events where id = v_ev and (champion_user_id is not null or status <> 'playing')) then
      raise exception 'Evento %: no deberia tener campeon ni haber terminado.', v_k;
    end if;
    if v_k = 3 and not (select final_pending from public.draft_events where id = v_ev) then
      raise exception 'Evento 3: no quedo marcado el desempate del 1er puesto (final_pending).';
    end if;
  end loop;
end;
$$;

commit;

-- Resumen: cruces pendientes y resueltos por walkover de cada evento.
select de.name as evento,
       count(*) as cruces,
       count(*) filter (where p.official_winner_participant_id is null) as pendientes,
       count(*) filter (where exists (select 1 from public.matches m where m.pairing_id = p.id and m.is_walkover)) as por_walkover
from public.draft_events de
join public.pairings p on p.event_id = de.id
where de.id::text like 'f7a5e700-%'
group by de.id, de.name
order by de.name;
