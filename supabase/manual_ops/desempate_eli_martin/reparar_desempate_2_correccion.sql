-- 2 de 3 · CORRECCIÓN. Pegar el archivo entero en el SQL Editor de Supabase y ejecutar. Antes: la vista previa (1).
--
-- Las 2 partidas que figuran como venganza Eli vs Martín se jugaron como desempate: las MISMAS filas pasan a
-- match_type 'tiebreak' (no se crea ni borra nada; horas, ganador, quién empezó, número, vidas y turnos quedan igual,
-- y se verifica antes de confirmar). Con eso corren los mismos triggers que cuando la app termina un desempate
-- (llave, grupo, campeón, evento concluido, desempate del pairing, logros). Después se ajustan las fechas de cierre
-- (los triggers ponen "ahora") y la Súper Copa, que las dos venganzas seguidas le habían dado a Eli.
-- Fecha de cierre elegida: cuando se resolvió el último cruce oficial (o el fin de la 2da partida, si fue después).
--
-- Es una transacción: si algo no coincide con lo esperado, falla y no cambia nada.
-- No depende de la migración 0170 ni de la 0171: se puede correr antes o después.
-- Deja un respaldo en manual_backup.desempate_eli_martin (lo usa el rollback).

begin;

create schema if not exists manual_backup;
revoke all on schema manual_backup from public;
create table manual_backup.desempate_eli_martin (tipo text not null, fila jsonb not null);

do $fix$
declare
  v_n integer;
  c record;
  m record;
  v_eli_user uuid;
  v_end timestamptz;
  v_super uuid;
  v_super_at timestamptz;
  v_before jsonb;
  v_extra text;
begin
  create temp table _cand on commit drop as
  select e.id as event_id, g.id as group_id, g.round_number, pr.id as pairing_id,
         eli.id as eli_pid, eli.user_id as eli_user, bm.id as bm_id
  from public.draft_events e
  join public.event_tiebreak_groups g
    on g.event_id = e.id and g.group_origin = 'round_robin_first_place' and g.status = 'active'
  join public.event_tiebreak_group_participants geli on geli.group_id = g.id
  join public.event_participants eli on eli.id = geli.participant_id
  join public.users ueli on ueli.id = eli.user_id and (ueli.display_name ilike 'eli%' or ueli.username ilike 'eli%')
  join public.event_tiebreak_group_participants gmar on gmar.group_id = g.id and gmar.participant_id <> eli.id
  join public.event_participants mar on mar.id = gmar.participant_id
  join public.users umar on umar.id = mar.user_id and (umar.display_name ilike 'mart%' or umar.username ilike 'mart%')
  join public.pairings pr on pr.event_id = e.id
    and ((pr.participant_a_id = eli.id and pr.participant_b_id = mar.id)
      or (pr.participant_a_id = mar.id and pr.participant_b_id = eli.id))
  join public.event_tiebreak_bracket_matches bm
    on bm.group_id = g.id and bm.bracket_phase = 'final' and bm.winner_participant_id is null
  where e.is_official and e.deleted_at is null and e.competition_format = 'round_robin' and e.top_size is null
    and e.match_format = 'bo3' and e.status = 'playing' and e.champion_user_id is null
    and (select count(*) from public.event_tiebreak_group_participants x where x.group_id = g.id) = 2
    and (select count(*) from public.matches mm where mm.pairing_id = pr.id and mm.match_type = 'revenge'
           and mm.status = 'completed') = 2
    and (select count(*) from public.matches mm where mm.pairing_id = pr.id and mm.match_type = 'revenge'
           and mm.status = 'completed' and mm.winner_participant_id = eli.id) = 2
    and not exists (select 1 from public.matches mm where mm.pairing_id = pr.id
           and (mm.match_type = 'tiebreak' or mm.status = 'in_progress'));

  select count(*) into v_n from _cand;
  if v_n <> 1 then
    raise exception 'Se esperaba exactamente 1 evento candidato y hay %. No se cambió nada.', v_n;
  end if;
  select * into c from _cand;
  v_eli_user := c.eli_user;

  select string_agg(con.conrelid::regclass::text, ', ') into v_extra
  from pg_constraint con
  where con.contype = 'f' and con.confrelid = 'public.matches'::regclass
    and con.conrelid::regclass::text !~ '(^|\.)(life_events|match_turns|season_special_unlocks)$';
  if v_extra is not null then
    raise exception 'Hay tablas que referencian matches y no están contempladas: %. No se cambió nada.', v_extra;
  end if;

  -- Foto de todo lo que NO puede cambiar: las partidas (salvo tipo y ronda), sus vidas, sus turnos y los colores.
  create temp view _foto as
  select jsonb_build_object(
    'matches', (select jsonb_agg(to_jsonb(x) - 'match_type' - 'tiebreak_round' order by x.id)
                from public.matches x, _cand k where x.pairing_id = k.pairing_id),
    'life_events', (select jsonb_agg(to_jsonb(le) order by le.id) from public.life_events le
                    join public.matches x on x.id = le.match_id join _cand k on k.pairing_id = x.pairing_id),
    'match_turns', (select jsonb_agg(to_jsonb(t) order by t.id) from public.match_turns t
                    join public.matches x on x.id = t.match_id join _cand k on k.pairing_id = x.pairing_id),
    'colors', (select jsonb_agg(to_jsonb(pc) order by pc.id) from public.participant_colors pc
               join public.event_participants ep on ep.id = pc.participant_id join _cand k on k.event_id = ep.event_id)
  ) as f;
  select f into v_before from _foto;

  insert into manual_backup.desempate_eli_martin
  select 'event', to_jsonb(x) from public.draft_events x where x.id = c.event_id
  union all select 'group', to_jsonb(x) from public.event_tiebreak_groups x where x.id = c.group_id
  union all select 'bracket_match', to_jsonb(x) from public.event_tiebreak_bracket_matches x where x.group_id = c.group_id
  union all select 'pairing', to_jsonb(x) from public.pairings x where x.id = c.pairing_id
  union all select 'match', to_jsonb(x) from public.matches x
    where x.pairing_id = c.pairing_id and x.match_type = 'revenge' and x.status = 'completed';

  -- De a una y en orden: es la misma secuencia que jugar el BO3 (con la 2da se resuelve).
  for m in
    select id from public.matches
    where pairing_id = c.pairing_id and match_type = 'revenge' and status = 'completed'
    order by match_number
  loop
    update public.matches set match_type = 'tiebreak', tiebreak_round = c.round_number where id = m.id;
  end loop;

  if not exists (
    select 1 from public.draft_events
    where id = c.event_id and status in ('completed', 'playing') and champion_user_id = v_eli_user and champion_decided_by = 'tiebreak'
  ) or not exists (
    select 1 from public.event_tiebreak_groups where id = c.group_id and status = 'resolved'
  ) or not exists (
    select 1 from public.event_tiebreak_bracket_matches where id = c.bm_id and winner_participant_id = c.eli_pid
  ) then
    raise exception 'El desempate no quedó resuelto como se esperaba. No se cambió nada.';
  end if;

  select greatest(
    (select max(official_resolved_at) from public.pairings where event_id = c.event_id),
    (select max(ended_at) from public.matches where pairing_id = c.pairing_id and match_type = 'tiebreak')
  ) into v_end;

  update public.draft_events set event_ended_at = v_end where id = c.event_id and status = 'completed';
  update public.event_tiebreak_groups set resolved_at = v_end where id = c.group_id;
  update public.event_tiebreak_bracket_matches set resolved_at = v_end where id = c.bm_id;

  -- Súper Copa: primera vez que alguien ganó 2 venganzas seguidas, con las venganzas que quedan (criterio 0011).
  select s.winner, s.ended_at into v_super, v_super_at
  from (
    select winner_participant_id as winner, ended_at, match_number,
           lag(winner_participant_id) over (order by match_number) as previous
    from public.matches
    where pairing_id = c.pairing_id and match_type = 'revenge' and status = 'completed'
      and winner_participant_id is not null
  ) s
  where s.winner = s.previous
  order by s.match_number
  limit 1;

  update public.pairings
  set super_cup_winner_participant_id = v_super,
      super_cup_resolved_at = v_super_at,
      tiebreak_resolved_at = v_end
  where id = c.pairing_id;

  if (select f from _foto) is distinct from v_before then
    raise exception 'Cambió algo que tenía que quedar igual (partidas, vidas, turnos o colores). No se cambió nada.';
  end if;
  if exists (select 1 from public.matches where pairing_id = c.pairing_id and match_type = 'revenge' and status = 'completed') then
    raise exception 'Quedó una venganza jugada entre ellos. No se cambió nada.';
  end if;
  drop view _foto;

  raise notice 'Listo. Evento %', c.event_id;
end
$fix$;

commit;

-- Analytics es materializado; posiciones, puntos y resumen de temporada se calculan al vuelo.
do $$
begin
  if to_regprocedure('analytics_private.refresh_analytics()') is not null then
    perform analytics_private.refresh_analytics();
  end if;
end
$$;

-- Resultado.
select e.name as evento, e.status, coalesce(u.display_name, u.username) as campeon, e.champion_decided_by,
       m.match_number, m.match_type, m.tiebreak_round, m.started_at, m.ended_at
from manual_backup.desempate_eli_martin b
join public.matches m on m.id = (b.fila->>'id')::uuid
join public.pairings p on p.id = m.pairing_id
join public.draft_events e on e.id = p.event_id
left join public.users u on u.id = e.champion_user_id
where b.tipo = 'match'
order by m.match_number;
