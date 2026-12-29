-- 0188: fase 4 de docs/concluir-posiciones-plan.md — dar por concluida una Copa (Copa directa y Grupos + Copa).
--
-- Reglas (docs/concluir-posiciones.md §6). La Copa NO simula nada: concluir no arma llaves, las series sin resolver
-- quedan como están. Cada copa (la principal 'knockout_bracket' y la Consuelo 'knockout_second_chance') se resuelve
-- por separado con la misma función, _copa_positions:
--
--   * Si la copa PRINCIPAL no tiene a nadie en semis: nadie suma, tampoco la Consuelo.
--   * Una copa sin nadie en semis (la Consuelo en ese caso): no suma.
--   * Nadie jugó una semi: se posiciona a los que ya están en semis (1 a 4) por su tabla del día. El 1º es único (cascada);
--     los demás empatados comparten escalón (denso). Con uno solo en semis, ese es el 1º. El 3º se asigna: no queda huérfano.
--   * Una semi jugada y otra no: 1º ganador de la jugada, 2º el mejor de la no jugada, 3º el perdedor de la jugada.
--   * Semis jugadas: la final vale por su resultado; si no se jugó, 1º el mejor de los dos finalistas. El partido por el
--     3º vale por su resultado; si no se jugó, el 3º queda vacío (huérfano).
--   * El bye no suma ni resta (no es enfrentamiento) y el umbral de 3 enfrentamientos NO aplica a la copa.
--
-- "Tabla del día" = enfrentamientos GANADOS del evento (BO2: puntos 3/1/0): las rondas de la fase de grupos
-- (pairings stage 'zone' / 'interzonal') más los cruces de llave ganados (un walkover cuenta). Empate de ganados: la siembra
-- de la llave (en Grupos + Copa, el orden de clasificación de las zonas) y, por último, un hash por participante.
--
-- La Copa Consuelo da puntos fijos 3 / 1 / 1 (posiciones 1001 / 1002 / 1003, ver 0141); no cambia.
--
-- Cambia:
--   * _copa_metric, _copa_rank, _copa_has_semis, _copa_positions (nuevas, internas).
--   * _snapshot_event_positions: las copas congelan con _copa_positions (principal 1..3, Consuelo 1001..1003).
--   * conclude_event: la Copa se concluye desde 'playing'; el campeón es el 1º de la copa principal (null si no hay semis).
--
-- Rollback: volver a aplicar 0186 (redefine _snapshot_event_positions y conclude_event) y
--   drop function public._copa_positions(uuid, text), public._copa_rank(uuid, uuid, uuid[]), public._copa_has_semis(uuid, text),
--   public._copa_metric(uuid, uuid), public._is_copa_event(uuid);

begin;

create or replace function public._is_copa_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.draft_events de
    where de.id = p_event_id
      and de.competition_format in ('knockout', 'zones_knockout')
      and de.event_type <> 'two_headed_giant'
  )
$$;

revoke all on function public._is_copa_event(uuid) from public, anon, authenticated;

-- Tabla del día de un jugador: ganados (BO2: puntos) en la fase de grupos + cruces de llave ganados.
create or replace function public._copa_metric(p_event_id uuid, p_participant_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  with ev as (
    select (case when match_format = 'bo2' then 3 else 1 end) as w, (match_format = 'bo2') as is_bo2
    from public.draft_events where id = p_event_id
  )
  select (
    coalesce((
      select sum(case
        when p.official_winner_participant_id = p_participant_id then ev.w
        when p.official_winner_participant_id is null and p.official_draw and ev.is_bo2 then 1
        else 0 end)
      from public.pairings p, ev
      where p.event_id = p_event_id
        and p.stage in ('zone', 'interzonal')
        and (p.participant_a_id = p_participant_id or p.participant_b_id = p_participant_id)
    ), 0)
    +
    coalesce((
      select count(*) * (select w from ev)
      from public.event_tiebreak_bracket_matches bm
      join public.event_tiebreak_groups g on g.id = bm.group_id
      where g.event_id = p_event_id
        and g.group_origin in ('knockout_bracket', 'knockout_second_chance')
        and g.status <> 'superseded'
        and bm.winner_participant_id = p_participant_id
    ), 0)
  )::integer
$$;

revoke all on function public._copa_metric(uuid, uuid) from public, anon, authenticated;

-- Los participantes ordenados del mejor al peor: tabla del día, luego siembra de la llave, luego hash.
create or replace function public._copa_rank(p_event_id uuid, p_group_id uuid, p_pids uuid[])
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(x.pid order by x.pts desc, x.seed asc nulls last, md5(x.pid::text)), '{}'::uuid[])
  from (
    select u.pid,
           public._copa_metric(p_event_id, u.pid) as pts,
           (select gp.seed from public.event_tiebreak_group_participants gp
             where gp.group_id = p_group_id and gp.participant_id = u.pid limit 1) as seed
    from unnest(p_pids) as u(pid)
  ) x
$$;

revoke all on function public._copa_rank(uuid, uuid, uuid[]) from public, anon, authenticated;

create or replace function public._copa_has_semis(p_event_id uuid, p_origin text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.knockout_slots s
    join public.event_tiebreak_groups g on g.id = s.group_id
    where g.event_id = p_event_id
      and g.group_origin = p_origin
      and g.status <> 'superseded'
      and s.round_key = 'semi'
      and (s.participant_a_id is not null or s.participant_b_id is not null)
  )
  -- Una llave sin estructura (knockout_slots) pero con cruces de semi / final / 3º también cuenta: ya hay semis.
  or exists (
    select 1
    from public.event_tiebreak_bracket_matches bm
    join public.event_tiebreak_groups g on g.id = bm.group_id
    where g.event_id = p_event_id
      and g.group_origin = p_origin
      and g.status <> 'superseded'
      and bm.bracket_phase in ('semi', 'final', 'third_place')
  )
$$;

revoke all on function public._copa_has_semis(uuid, text) from public, anon, authenticated;

create or replace function public._copa_positions(p_event_id uuid, p_origin text)
returns table (participant_id uuid, "position" integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_group uuid;
  v_semis uuid[];
  v_winners uuid[];
  v_losers uuid[];
  v_pending uuid[];
  v_final record;
  v_third record;
  v_order uuid[];
  v_first uuid;
  v_i integer;
begin
  -- Sin nadie en semis en la copa principal, nadie suma (tampoco la Consuelo); y la copa pedida necesita las suyas.
  if not public._copa_has_semis(p_event_id, 'knockout_bracket') or not public._copa_has_semis(p_event_id, p_origin) then
    return;
  end if;

  select g.id into v_group
  from public.event_tiebreak_groups g
  where g.event_id = p_event_id and g.group_origin = p_origin and g.status <> 'superseded'
  order by g.created_at desc
  limit 1;
  if v_group is null then return; end if;

  select coalesce(array_agg(x.pid), '{}'::uuid[]) into v_semis
  from (
    select unnest(array[s.participant_a_id, s.participant_b_id]) as pid
    from public.knockout_slots s where s.group_id = v_group and s.round_key = 'semi'
  ) x
  where x.pid is not null;

  select * into v_final from public.event_tiebreak_bracket_matches where group_id = v_group and bracket_phase = 'final' limit 1;
  select * into v_third from public.event_tiebreak_bracket_matches where group_id = v_group and bracket_phase = 'third_place' limit 1;

  -- Ganadores y perdedores de las semis ya resueltas.
  select coalesce(array_agg(bm.winner_participant_id), '{}'::uuid[]),
         coalesce(array_agg(case when bm.winner_participant_id = bm.participant_a_id then bm.participant_b_id else bm.participant_a_id end), '{}'::uuid[])
  into v_winners, v_losers
  from public.event_tiebreak_bracket_matches bm
  where bm.group_id = v_group and bm.bracket_phase = 'semi' and bm.winner_participant_id is not null;

  -- Final armada: las dos semis están jugadas.
  if v_final.id is not null then
    if v_final.winner_participant_id is not null then
      participant_id := v_final.winner_participant_id; "position" := 1; return next;
      participant_id := case when v_final.winner_participant_id = v_final.participant_a_id then v_final.participant_b_id else v_final.participant_a_id end;
      "position" := 2; return next;
    else
      v_order := public._copa_rank(p_event_id, v_group, array[v_final.participant_a_id, v_final.participant_b_id]);
      participant_id := v_order[1]; "position" := 1; return next;
      participant_id := v_order[2]; "position" := 2; return next;
    end if;
    if v_third.id is not null and v_third.winner_participant_id is not null then
      participant_id := v_third.winner_participant_id; "position" := 3; return next;
    end if;
    return;
  end if;

  -- Ninguna semi jugada: los que ya están en semis, por la tabla del día. 1º único; el resto comparte escalón (denso).
  if cardinality(v_winners) = 0 then
    v_order := public._copa_rank(p_event_id, v_group, v_semis);
    v_first := v_order[1];
    participant_id := v_first; "position" := 1; return next;
    return query
      select r.pid, (1 + r.rk)::integer
      from (
        select s.pid, dense_rank() over (order by public._copa_metric(p_event_id, s.pid) desc) as rk
        from unnest(v_semis) as s(pid)
        where s.pid <> v_first
      ) r
      where 1 + r.rk <= 3;
    return;
  end if;

  -- Alguna semi jugada y la final todavía sin armar: ganador(es), luego los de las semis no jugadas (por la tabla), luego el perdedor.
  select coalesce(array_agg(s.pid), '{}'::uuid[]) into v_pending
  from unnest(v_semis) as s(pid)
  where s.pid <> all (v_winners) and s.pid <> all (v_losers);

  -- Igual que el top 4: 1º ganador, 2º el mejor de la no jugada, 3º el perdedor de la jugada, 4º el otro de la no jugada.
  v_pending := public._copa_rank(p_event_id, v_group, v_pending);
  v_order := public._copa_rank(p_event_id, v_group, v_winners)
          || coalesce(v_pending[1:1], '{}'::uuid[])
          || public._copa_rank(p_event_id, v_group, v_losers)
          || coalesce(v_pending[2:], '{}'::uuid[]);
  for v_i in 1..least(cardinality(v_order), 3) loop
    participant_id := v_order[v_i]; "position" := v_i; return next;
  end loop;
  return;
end;
$$;

revoke all on function public._copa_positions(uuid, text) from public, anon, authenticated;

-- ===========================================================================
-- El congelado y conclude_event usan _copa_positions para las copas
-- ===========================================================================
create or replace function public._snapshot_event_positions(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.event_concluded_positions where event_id = p_event_id;
  if public._is_topcut_event(p_event_id) then
    insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
    select p_event_id, ep.user_id, t.participant_id, t.position, 'topcut'
    from public._topcut_positions(p_event_id) t
    join public.event_participants ep on ep.id = t.participant_id
    where t.position between 1 and 3
    on conflict do nothing;
    return;
  end if;
  if public._is_copa_event(p_event_id) then
    insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
    select p_event_id, ep.user_id, t.participant_id, t.position, 'copa'
    from public._copa_positions(p_event_id, 'knockout_bracket') t
    join public.event_participants ep on ep.id = t.participant_id
    where t.position between 1 and 3
    on conflict do nothing;
    insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
    select p_event_id, ep.user_id, t.participant_id, 1000 + t.position, 'copa_consuelo'
    from public._copa_positions(p_event_id, 'knockout_second_chance') t
    join public.event_participants ep on ep.id = t.participant_id
    where t.position between 1 and 3
    on conflict do nothing;
    return;
  end if;
  insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
  select c.event_id, c.user_id,
         (select ep.id from public.event_participants ep
          where ep.event_id = c.event_id and ep.user_id = c.user_id and ep.role = 'player' limit 1),
         c.position, 'snapshot'
  from public.v_event_final_positions_computed c
  where c.event_id = p_event_id
  on conflict do nothing;
end;
$$;

revoke all on function public._snapshot_event_positions(uuid) from public, anon, authenticated;

do $mig$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.conclude_event(uuid, uuid, boolean)'::regprocedure);
  -- Campeón de la Copa: el 1º de la copa principal (null si no hay nadie en semis).
  v_new := regexp_replace(
    v_def,
    'select id into v_group_id from public\.event_tiebreak_groups\s+where event_id = p_event_id and group_origin = ''knockout_bracket'' and status <> ''superseded''\s+limit 1;\s+if v_group_id is not null then\s+select winner_participant_id into v_winner from public\.event_tiebreak_bracket_matches\s+where group_id = v_group_id and bracket_phase = ''final'' limit 1;\s+if v_winner is not null then\s+select user_id into v_champion from public\.event_participants where id = v_winner;\s+end if;\s+end if;',
    E'select ep.user_id into v_champion\n    from public._copa_positions(p_event_id, ''knockout_bracket'') t\n    join public.event_participants ep on ep.id = t.participant_id\n    where t.position = 1;'
  );
  if v_new = v_def then
    raise exception '0188: no se reconoció la rama de Copa de conclude_event; nada quedó aplicado.';
  end if;
  execute v_new;
end;
$mig$;

revoke all on function public.conclude_event(uuid, uuid, boolean) from public, anon;
grant execute on function public.conclude_event(uuid, uuid, boolean) to authenticated;

commit;
