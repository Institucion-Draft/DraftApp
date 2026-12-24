-- PRUEBA "Dar por concluido" con la lógica de 0174: crea 2 eventos SANDBOX (is_official = false) en juego.
--
-- Pegar el archivo entero en el SQL Editor de Supabase y ejecutar. Es una transacción: si algo falla, no queda nada.
-- Requiere la migración 0174 aplicada. No toca ningún evento existente.
-- Inscribe a To y a otros miembros del workspace (organizadores primero; hacen falta 6). To queda como creador y
-- organizador de los eventos. Las partidas se cargan como las juega la app (se insertan en curso y se completan).
-- No crea el desempate: lo arma la app al abrir el evento 1.
--
-- No correrlo de nuevo sin antes limpiar (2_limpiar_NO_CORRER.sql).

begin;

drop table if exists pg_temp._sandbox_out;
create temp table _sandbox_out (orden int, evento text, event_id uuid, al_abrir text, al_concluir text, cruces_sin_jugar text);

do $sandbox$
declare
  c_ws constant uuid := '804dbb96-c97d-4be5-a017-691657d5ece0';
  c_to constant uuid := '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
  -- Jugadores por letra: A=1 (To), B=2, C=3, D=4, E=5, F=6.
  v_users uuid[];
  v_names text[];
  v_p uuid[];
  v_event uuid;
  v_pairing uuid;
  v_match uuid;
  v_n int;
  v_inicio timestamptz := now() - interval '10 days';
  s record;
  r text;
  w int;
  l int;
  g int;
begin
  if to_regprocedure('public.conclude_round_robin_by_seed(uuid,jsonb,uuid[])') is null then
    raise exception 'Falta aplicar la migración 0174.';
  end if;
  if exists (select 1 from public.draft_events
             where workspace_id = c_ws and name like 'SANDBOX concluir%' and deleted_at is null) then
    raise exception 'Ya hay eventos "SANDBOX concluir" sin borrar. Correr primero 2_limpiar_NO_CORRER.sql.';
  end if;

  select array_agg(x.user_id order by x.rn), array_agg(x.nombre order by x.rn)
  into v_users, v_names
  from (
    select wm.user_id, coalesce(u.display_name, u.username, 'Jugador') as nombre,
           row_number() over (order by (wm.user_id = c_to) desc, (wm.role = 'organizer') desc, wm.joined_at, wm.user_id) as rn
    from public.workspace_members wm
    join public.users u on u.id = wm.user_id
    where wm.workspace_id = c_ws
  ) x
  where x.rn <= 6;

  if coalesce(array_length(v_users, 1), 0) < 6 then
    raise exception 'El workspace % tiene % miembro(s) y hacen falta 6.', c_ws, coalesce(array_length(v_users, 1), 0);
  end if;
  if v_users[1] <> c_to then
    raise exception 'El usuario % (To) no es miembro del workspace.', c_to;
  end if;

  for s in
    select * from (values
      -- orden, nombre, jugadores, resultados "ganador-perdedor" (lo que no figura queda sin jugar)
      -- 1: A, B, C y D quedan con 3 cruces ganados. Entre ellos: A>B, A>C, B>C, B>D, C>D, D>A.
      (1, 'SANDBOX concluir 1 - empate de 4', 6,
         array['12','13','23','24','34','41','15','61','25','62','35','36','45','46','56']),
      -- 2: A líder solo (3 ganados); B 2 de 3, C 2 de 4. Faltan A-E, B-E y D-E.
      (2, 'SANDBOX concluir 2 - lider unico', 5,
         array['12','13','14','23','24','34','35'])
    ) as v(orden, nombre, jugadores, resultados)
    order by 1
  loop
    insert into public.draft_events
      (workspace_id, name, scheduled_for, created_by, event_organizer_user_id, competition_format, match_format,
       top_size, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
    values
      (c_ws, s.nombre, v_inicio - interval '1 hour', c_to, c_to, 'round_robin', 'bo3',
       null, 'playing', false, v_inicio - interval '1 hour', v_inicio, false)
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
        values (v_pairing, g, 'draft', 'in_progress', v_inicio + v_n * interval '5 minutes')
        returning id into v_match;
        update public.matches
        set status = 'completed', winner_participant_id = v_p[w], ended_at = v_inicio + v_n * interval '5 minutes' + interval '4 minutes'
        where id = v_match;
      end loop;
    end loop;

    if exists (select 1 from public.draft_events
               where id = v_event and (status <> 'playing' or champion_user_id is not null
                                       or coalesce(final_pending, false) <> (s.orden = 1)))
       or exists (select 1 from public.event_tiebreak_groups where event_id = v_event) then
      raise exception '% no quedó en el estado esperado.', s.nombre;
    end if;

    insert into _sandbox_out
    select s.orden, s.nombre, v_event,
      case s.orden
        when 1 then format('Aparece el desempate de 1er puesto: semis %s vs %s y %s vs %s. Tabla: 1º %s, 2º %s, 3º %s, 4º %s.',
                           v_names[1], v_names[4], v_names[2], v_names[3], v_names[1], v_names[2], v_names[3], v_names[4])
        else format('No hay desempate. %s lidera solo. Botón "Dar por concluido" visible.', v_names[1])
      end,
      case s.orden
        when 1 then format('Sin jugar el desempate: 1º %s, 2º %s, co-terceros %s y %s (dos en el escalón 3, sin 4º).',
                           v_names[1], v_names[2], v_names[3], v_names[4])
        else format('Corona directo: 1º %s, 2º %s, 3º %s. Un solo tercero y no se crea ningún desempate.',
                    v_names[1], v_names[2], v_names[3])
      end,
      (select string_agg(v_names[array_position(v_p, p.participant_a_id)] || ' vs ' || v_names[array_position(v_p, p.participant_b_id)], ' · ')
       from public.pairings p where p.event_id = v_event and p.official_winner_participant_id is null);
  end loop;
end
$sandbox$;

commit;

-- Resultado: qué evento es cuál y qué mirar.
select evento, event_id, al_abrir, al_concluir, coalesce(cruces_sin_jugar, 'ninguno') as cruces_sin_jugar
from _sandbox_out
order by orden;
