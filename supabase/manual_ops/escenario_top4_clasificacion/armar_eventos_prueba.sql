-- Fase 2 (clasificación al Top 4 de Liga + 5+ empatados por el 4º) — arma 3 eventos de prueba en el "Grupo de prueba" (To es el organizador).
-- Pegar entero en el SQL Editor y ejecutar. Idempotente. Una sola transacción: si algo no da lo esperado, no queda nada.
-- Empieza BORRANDO todos los eventos de prueba de cualquier escenario anterior (ver el bloque de limpieza), así quedan sólo éstos.
-- Requiere To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios a5e7a00N (Prueba 1 a 9) y los hace miembros.
-- Los eventos NO son oficiales (no suman puntos). Todos son Todos contra todos BO1 + Top 4, en juego, con TODA la fase regular jugada:
-- al abrirlos en la app como organizador, la app calcula la clasificación (EventDetailScreen -> computeAndCreateTop4Bracket).
--
--  f5a5e700-…-0001  "Top 4 · clasificación (8 jug.)"
--     Prueba 1: 7 victorias · Prueba 2: 6 · Prueba 3, 4 y 5: 4 cada uno (ciclo 3>4>5>3) · Prueba 6: 2 · Prueba 7: 1 · Prueba 8: 0.
--     ESPERADO: 1º y 2º son Prueba 1 y 2; la cascada deja a UNO de los tres empatados 3º (ya está adentro) y los OTROS DOS juegan el desempate
--     por el 4º puesto (1 partido). Antes del arreglo, quien tenía 2 victorias (Prueba 6) se colaba al Top 4. Ni Prueba 6, 7 ni 8 pueden entrar.
--  f5a5e700-…-0002  "Top 4 · 5 empatados por el 4º (9 jug.)"
--     Prueba 1: 8 · Prueba 2: 7 · Prueba 3: 6 · Prueba 4 a 8: 3 cada uno (ciclo) · Prueba 9: 0.
--     ESPERADO: top 3 = Prueba 1, 2 y 3. Los 5 empatados por el 4º: juegan los 4 mejores de la cascada (semis 1º-4º y 2º-3º, y final, cada una
--     a 1 partido); el 5º de la cascada queda afuera. Antes entraba el primero directo, sin jugar.
--  f5a5e700-…-0003  "Top 4 · control 3 empatados (8 jug.)"
--     Prueba 1: 7 · Prueba 2: 6 · Prueba 3: 5 · Prueba 4, 5 y 6: 3 cada uno (ciclo 4>5>6>4) · Prueba 7: 1 · Prueba 8: 0.
--     ESPERADO (no cambia): top 3 = Prueba 1, 2 y 3; los 3 empatados juegan el desempate del 4º (uno con bye, los otros dos juegan y el ganador
--     juega contra el que esperaba).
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
  c_ids constant uuid[] := array['f5a5e700-0000-4000-8000-000000000001', 'f5a5e700-0000-4000-8000-000000000002',
                                 'f5a5e700-0000-4000-8000-000000000003']::uuid[];
  c_names constant text[] := array['Top 4 · clasificación (8 jug.)', 'Top 4 · 5 empatados por el 4º (9 jug.)', 'Top 4 · control 3 empatados (8 jug.)'];
  c_players constant integer[] := array[8, 9, 8];
  -- Victorias esperadas por jugador (Prueba 1..n), para comprobar al final.
  c_wins constant text[] := array['7,6,4,4,4,2,1,0', '8,7,6,3,3,3,3,3,0', '7,6,5,3,3,3,1,0'];
  v_ws uuid;
  v_uid uuid;
  v_ev uuid;
  v_p uuid[];
  v_pid uuid;
  v_k integer;
  v_i integer;
  v_j integer;
  v_w integer;
  v_d integer;
  v_got text;
begin
  select w2.id into v_ws
  from public.workspaces w2
  join public.workspace_members wm on wm.workspace_id = w2.id and wm.user_id = c_to
  where w2.name = 'Grupo de prueba' and w2.deleted_at is null;
  if v_ws is null then raise exception 'No se encontró el "Grupo de prueba" de To.'; end if;

  for i in 1..9 loop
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
  if (select count(*) from public.workspace_members where workspace_id = v_ws and user_id::text like 'a5e7a00%') < 9 then
    raise exception 'No quedaron los 9 usuarios de prueba como miembros del grupo.';
  end if;

  for v_k in 1..3 loop
    v_ev := c_ids[v_k];
    insert into public.draft_events
      (id, workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
       top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
    values
      (v_ev, v_ws, c_names[v_k], now() - interval '3 hours', c_to, c_to, 'round_robin', 'bo1',
       4, 'playing', false, now() - interval '3 hours', now() - interval '2 hours', false);

    v_p := '{}';
    for i in 1..c_players[v_k] loop
      insert into public.event_participants (event_id, user_id, role)
      values (v_ev, ('a5e7a00' || i || '-0000-4000-8000-000000000000')::uuid, 'player')
      returning id into v_pid;
      v_p := v_p || v_pid;
    end loop;

    for v_i in 1..c_players[v_k] loop
      for v_j in (v_i + 1)..c_players[v_k] loop
        -- v_w = índice (en Prueba 1..n) del que gana el cruce v_i vs v_j (v_i < v_j).
        if v_k = 1 then
          if v_i <= 2 or (v_i >= 3 and v_i <= 5 and v_j > 5) or (v_i = 6) or (v_i = 7) then v_w := v_i;            -- los de arriba le ganan a los de abajo
          elsif v_i = 3 and v_j = 4 then v_w := 3;                                  -- ciclo 3>4>5>3
          elsif v_i = 4 and v_j = 5 then v_w := 4;
          elsif v_i = 3 and v_j = 5 then v_w := 5;
          else v_w := v_i; end if;
        elsif v_k = 2 then
          if v_j = 9 then v_w := v_i;                                               -- 9 pierde con todos
          elsif v_i <= 3 then v_w := v_i;                                           -- top 3 gana todo (1 > 2 > 3)
          else                                                                      -- 4..8: cada uno le gana a los 2 siguientes (en círculo)
            v_d := ((v_j - 4) - (v_i - 4) + 5) % 5;
            v_w := case when v_d in (1, 2) then v_i else v_j end;
          end if;
        else
          if v_i <= 3 then v_w := v_i;                                              -- 1 > 2 > 3 > resto
          elsif v_i = 4 and v_j = 5 then v_w := 4;                                  -- ciclo 4>5>6>4
          elsif v_i = 5 and v_j = 6 then v_w := 5;
          elsif v_i = 4 and v_j = 6 then v_w := 6;
          else v_w := v_i; end if;                                                  -- 4,5,6 le ganan a 7 y 8; 7 le gana a 8
        end if;
        insert into public.pairings (event_id, participant_a_id, participant_b_id, official_winner_participant_id)
        values (v_ev, least(v_p[v_i], v_p[v_j]), greatest(v_p[v_i], v_p[v_j]), v_p[v_w]);
      end loop;
    end loop;

    -- Comprobación: las victorias de cada jugador son las esperadas (si no, el escenario no dice lo que dice).
    select string_agg(coalesce(w.n, 0)::text, ',' order by array_position(v_p, ep.id)) into v_got
    from public.event_participants ep
    left join (select official_winner_participant_id as id, count(*) n from public.pairings where event_id = v_ev group by 1) w on w.id = ep.id
    where ep.event_id = v_ev and ep.role = 'player';
    if v_got <> c_wins[v_k] then
      raise exception 'Evento %: victorias % y se esperaban %.', v_k, v_got, c_wins[v_k];
    end if;
    if exists (select 1 from public.pairings where event_id = v_ev and official_winner_participant_id is null) then
      raise exception 'Evento %: quedaron cruces sin resolver.', v_k;
    end if;
  end loop;
end;
$$;

commit;

-- Resumen: victorias por jugador de cada evento.
select de.name as evento,
       string_agg(coalesce(u.display_name, '?') || ': ' || coalesce(w.n, 0), ' · ' order by u.display_name) as victorias
from public.draft_events de
join public.event_participants ep on ep.event_id = de.id and ep.role = 'player'
left join public.users u on u.id = ep.user_id
left join (select official_winner_participant_id as id, count(*) n from public.pairings group by 1) w on w.id = ep.id
where de.id::text like 'f5a5e700-%'
group by de.id, de.name
order by de.name;
