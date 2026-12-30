-- Fase 3 (5 o más empatados por el 1º en una Liga SIN top) — arma 3 eventos OFICIALES de prueba en el "Grupo de prueba" (To es el organizador).
-- Pegar entero en el SQL Editor y ejecutar. Idempotente. Una sola transacción: si algo no da lo esperado, no queda nada.
-- Empieza BORRANDO todos los eventos de prueba de cualquier escenario anterior (ver el bloque de limpieza), así quedan sólo éstos.
-- Requiere la migración 0192 aplicada y To como miembro del "Grupo de prueba". Crea (si faltan) los usuarios a5e7a00N y los hace miembros.
-- Los tres son Todos contra todos BO1 SIN top, en juego, con TODA la fase regular jugada y oficiales (suman puntos al concluir).
--
--  f6a5e700-…-0001  "Liga 5 empatados por el 1º · jugar el desempate (7 jug.)"
--     Prueba 1 a 5: 4 victorias cada uno (ciclo: cada uno le gana a los dos siguientes y a Prueba 6 y 7) · Prueba 6: 1 · Prueba 7: 0.
--     Programado hace 10 días y con la fase regular completa: el servidor lo deja con el desempate del 1º liberado (final_pending).
--     PARA PROBAR: abrirlo como organizador; la app arma el desempate con los 4 MEJORES de la cascada (semis 1º-4º y 2º-3º, y final).
--     El 5º de la cascada queda afuera. Jugá los cruces y concluí: 1º campeón · 2º perdedor de la final · 3º los dos perdedores de semi.
--     El que quedó afuera del corte y Prueba 6 y 7 NO tienen podio: el cortado queda POR DEBAJO de todos los que disputaron
--     (antes del arreglo cobraba por encima del finalista).
--  f6a5e700-…-0002  "Liga 5 empatados por el 1º · dar por concluido (8 jug.)"
--     Prueba 1 a 5: 3 victorias cada uno (le ganaron a Prueba 6, 7 y 8) y el círculo entre ellos (10 cruces) QUEDA SIN JUGAR, así que el
--     desempate NO se libera (esos cruces todavía pueden cambiar quién lidera). Prueba 6: 2 · Prueba 7: 1 · Prueba 8: 0.
--     Está programado hace 10 días: como organizador aparece el botón "Dar por concluido". ESPERADO: el mejor de la cascada es 1º y los OTROS 4
--     empatados (también el 5º de la cascada) comparten el 2º; Prueba 6, 7 y 8 quedan por debajo. No se juega ni se simula ningún cruce.
--     (Antes de concluir el podio en vivo muestra a los 5 compartiendo el 1º: es lo esperado, todavía no hay desempate.)
--  f6a5e700-…-0003  "Liga control 4 empatados por el 1º (6 jug.)"
--     Prueba 1 a 4: 3 victorias cada uno · Prueba 5: 1 · Prueba 6: 2.  NO CAMBIA: al dar por concluido se simula el desempate completo con
--     el mejor sembrado ganando (1º, 2º, y los dos perdedores de semi comparten el 3º).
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
  c_ids constant uuid[] := array['f6a5e700-0000-4000-8000-000000000001', 'f6a5e700-0000-4000-8000-000000000002',
                                 'f6a5e700-0000-4000-8000-000000000003']::uuid[];
  c_names constant text[] := array['Liga 5 empatados por el 1º · jugar el desempate (7 jug.)', 'Liga 5 empatados por el 1º · dar por concluido (8 jug.)',
                                   'Liga control 4 empatados por el 1º (6 jug.)'];
  c_players constant integer[] := array[7, 8, 6];
  -- Victorias esperadas por jugador (Prueba 1..n), para comprobar al final.
  c_wins constant text[] := array['4,4,4,4,4,1,0', '3,3,3,3,3,2,1,0', '3,3,3,3,1,2'];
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

  for i in 1..7 loop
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
  if (select count(*) from public.workspace_members where workspace_id = v_ws and user_id::text like 'a5e7a00%') < 7 then
    raise exception 'No quedaron los 7 usuarios de prueba como miembros del grupo.';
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
        -- v_w = índice (en Prueba 1..n) del que gana el cruce v_i vs v_j (v_i < v_j).
        if v_k in (1, 2) then
          if v_j > 5 then v_w := v_i;                                               -- los de abajo pierden con los 5 de arriba; entre ellos gana el de número menor
          elsif v_k = 2 then v_w := null;                                           -- evento 2: el círculo de los 5 queda SIN jugar (cruces pendientes que importan)
          else
            v_d := v_j - v_i;                                                       -- círculo 1..5: cada uno le gana a los dos siguientes
            v_w := case when v_d in (1, 2) then v_i else v_j end;
          end if;
        else
          -- control: 4 empatados con 3 victorias (1>2, 1>3, 2>3, 2>4, 3>4, 4>1) y Prueba 5 y 6 entre medio:
          -- 1>5, 2>5, 3>5, 4>5 · 6>1, 6>2 · 3>6, 4>6 · 5>6.  Gana el de la izquierda; v_w es el índice del ganador.
          v_w := case
                   when (v_i, v_j) in ((1, 2), (1, 3), (2, 3), (2, 4), (3, 4), (1, 5), (2, 5), (3, 5), (4, 5), (3, 6), (4, 6)) then v_i
                   when (v_i, v_j) in ((1, 4)) then v_j
                   when (v_i, v_j) in ((1, 6), (2, 6)) then v_j
                   else v_j end;                                                    -- (5,6): gana 5 -> v_i
          if (v_i, v_j) = (5, 6) then v_w := 5; end if;
        end if;
        insert into public.pairings (event_id, participant_a_id, participant_b_id, official_winner_participant_id)
        values (v_ev, least(v_p[v_i], v_p[v_j]), greatest(v_p[v_i], v_p[v_j]), case when v_w is null then null else v_p[v_w] end);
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
    if v_k <> 2 and exists (select 1 from public.pairings where event_id = v_ev and official_winner_participant_id is null) then
      raise exception 'Evento %: quedaron cruces sin resolver.', v_k;
    end if;
    if v_k = 2 and (select count(*) from public.pairings where event_id = v_ev and official_winner_participant_id is null) <> 10 then
      raise exception 'Evento 2: se esperaban 10 cruces pendientes (el círculo de los 5).';
    end if;
    -- Los pairings se insertan ya resueltos: el trigger que marca "desempate pendiente" sólo corre al CERRAR un cruce, así que se calcula acá.
    perform public.compute_event_champion(v_ev);
    if v_k <> 2 and not (select final_pending from public.draft_events where id = v_ev) then
      raise exception 'Evento %: no quedó marcado el desempate del 1er puesto (final_pending).', v_k;
    end if;
    if v_k = 2 and (select final_pending from public.draft_events where id = v_ev) then
      raise exception 'Evento 2: no debería tener el desempate liberado (tiene cruces pendientes que importan).';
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
where de.id::text like 'f6a5e700-%'
group by de.id, de.name
order by de.name;
