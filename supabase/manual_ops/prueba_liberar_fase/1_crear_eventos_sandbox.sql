-- PRUEBA "liberar fase con cruces irrelevantes": crea 3 eventos SANDBOX (is_official = false) en juego.
--
-- Pegar el archivo entero en el SQL Editor de Supabase y ejecutar. Es una transacción: si algo falla, no queda nada.
-- Requiere la migración 0170 aplicada. Inscribe miembros del workspace (organizadores primero; hacen falta 6).
-- Las partidas se cargan como las juega la app (se insertan en curso y se completan), así corren los mismos
-- triggers: resultado oficial del cruce, final_pending, etc. No crea desempates ni llaves: eso lo hace la app
-- al abrir el evento, que es justamente lo que se prueba.
--
-- No correrlo de nuevo sin antes limpiar (2_limpiar_NO_CORRER.sql).

begin;

drop table if exists pg_temp._sandbox_out;
create temp table _sandbox_out (orden int, escenario text, evento text, event_id uuid, pendientes text, que_mirar text);

do $sandbox$
declare
  c_ws constant uuid := '804dbb96-c97d-4be5-a017-691657d5ece0';
  -- Jugadores por letra: A=1, B=2, C=3, D=4, E=5, F=6.
  v_users uuid[];
  v_names text[];
  v_p uuid[];
  v_event uuid;
  v_pairing uuid;
  v_match uuid;
  v_n int;
  v_t timestamptz := now() - interval '3 hours';
  s record;
  r text;
  w int;
  l int;
  g int;
begin
  if to_regprocedure('public.rr_release_guard(uuid,uuid[],uuid[])') is null then
    raise exception 'Falta aplicar la migración 0170.';
  end if;
  if exists (select 1 from public.draft_events
             where workspace_id = c_ws and name like 'SANDBOX liberar fase%' and deleted_at is null) then
    raise exception 'Ya hay eventos "SANDBOX liberar fase" sin borrar. Correr primero 2_limpiar_NO_CORRER.sql.';
  end if;

  select array_agg(x.user_id order by x.rn), array_agg(x.nombre order by x.rn)
  into v_users, v_names
  from (
    select wm.user_id, coalesce(u.display_name, u.username, 'Jugador') as nombre,
           row_number() over (order by (wm.role = 'organizer') desc, wm.joined_at, wm.user_id) as rn
    from public.workspace_members wm
    join public.users u on u.id = wm.user_id
    where wm.workspace_id = c_ws
  ) x
  where x.rn <= 6;

  if coalesce(array_length(v_users, 1), 0) < 6 then
    raise exception 'El workspace % tiene % miembro(s) y hacen falta 6.', c_ws, coalesce(array_length(v_users, 1), 0);
  end if;

  for s in
    select * from (values
      -- orden, nombre, jugadores, top, resultados "ganador-perdedor" (lo que no figura queda sin jugar)
      (1, 'SANDBOX liberar fase 1 - desempate ya', 5, null::int,
         array['13','14','15','21','24','25','32','35','43']),
      (2, 'SANDBOX liberar fase 2 - falta el relevante', 5, null::int,
         array['13','14','15','21','24','25','32','35']),
      (3, 'SANDBOX liberar fase 3 - top 4', 6, 4,
         array['12','13','14','15','16','23','24','25','26','34','35','36','45','46'])
    ) as v(orden, nombre, jugadores, top, resultados)
    order by 1
  loop
    insert into public.draft_events
      (workspace_id, name, scheduled_for, created_by, competition_format, match_format, top_size,
       status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
    values
      (c_ws, s.nombre, now(), v_users[1], 'round_robin', 'bo3', s.top,
       'playing', false, v_t - interval '1 hour', v_t, false)
    returning id into v_event;

    v_p := '{}';
    for i in 1..s.jugadores loop
      insert into public.event_participants (event_id, user_id, role)
      values (v_event, v_users[i], 'player')
      returning id into v_pairing;
      v_p := v_p || v_pairing;
    end loop;

    -- Todos los cruces, como al arrancar el evento (participant_a_id < participant_b_id).
    for i in 1..s.jugadores loop
      for j in (i + 1)..s.jugadores loop
        insert into public.pairings (event_id, participant_a_id, participant_b_id)
        values (v_event, least(v_p[i], v_p[j]), greatest(v_p[i], v_p[j]));
      end loop;
    end loop;

    v_n := 0;
    foreach r in array s.resultados loop
      w := substr(r, 1, 1)::int;
      l := substr(r, 2, 1)::int;
      select id into strict v_pairing from public.pairings
      where event_id = v_event and participant_a_id = least(v_p[w], v_p[l]) and participant_b_id = greatest(v_p[w], v_p[l]);
      -- 2-0 para el ganador.
      for g in 1..2 loop
        v_n := v_n + 1;
        insert into public.matches (pairing_id, match_number, match_type, status, started_at)
        values (v_pairing, g, 'draft', 'in_progress', v_t + v_n * interval '5 minutes')
        returning id into v_match;
        update public.matches
        set status = 'completed', winner_participant_id = v_p[w], ended_at = v_t + v_n * interval '5 minutes' + interval '4 minutes'
        where id = v_match;
      end loop;
    end loop;

    if exists (select 1 from public.draft_events where id = v_event and (status <> 'playing' or champion_user_id is not null))
       or exists (select 1 from public.event_tiebreak_groups where event_id = v_event) then
      raise exception '% no quedó en el estado esperado (en juego, sin campeón ni desempate).', s.nombre;
    end if;

    insert into _sandbox_out
    select s.orden, 'Escenario ' || s.orden, s.nombre, v_event,
      (select string_agg(v_names[array_position(v_p, p.participant_a_id)] || ' vs ' || v_names[array_position(v_p, p.participant_b_id)], ' · '
                         order by least(array_position(v_p, p.participant_a_id), array_position(v_p, p.participant_b_id)),
                                  greatest(array_position(v_p, p.participant_a_id), array_position(v_p, p.participant_b_id)))
       from public.pairings p where p.event_id = v_event and p.official_winner_participant_id is null),
      case s.orden
        when 1 then format('Al abrir el evento tiene que aparecer el desempate de 1er puesto entre %s y %s. %s vs %s sigue pendiente y jugable.',
                           v_names[1], v_names[2], v_names[4], v_names[5])
        when 2 then format('Al abrirlo NO tiene que haber desempate. Jugar %s vs %s: si gana %s, aparece el desempate %s vs %s; si gana %s, aparece uno de 3. En los dos casos %s vs %s sigue pendiente.',
                           v_names[3], v_names[4], v_names[4], v_names[1], v_names[2], v_names[3], v_names[4], v_names[5])
        else format('Al abrir el evento tiene que armarse el top 4 (semifinales) con %s, %s, %s y %s, con %s vs %s pendiente y jugable.',
                    v_names[1], v_names[2], v_names[3], v_names[4], v_names[5], v_names[6])
      end;
  end loop;
end
$sandbox$;

commit;

-- Resultado: qué evento es cuál y qué mirar.
select escenario, evento, event_id, pendientes as cruces_sin_jugar, que_mirar
from _sandbox_out
order by orden;
