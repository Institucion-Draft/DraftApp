-- 0192: Fase 3 de la auditoría del reglamento — 5 o más empatados por el 1º en un todos contra todos SIN top.
--
-- Qué cambia:
--   * Desempate JUGADO con 5+ empatados: disputan los 4 mejores de la cascada (semis + final, como hasta ahora). Los que quedaron afuera
--     del recorte (mismos ganados) cobraban POR ENCIMA del finalista (nivel 0 en la vista); ahora quedan por DEBAJO de los que disputaron
--     (nivel 3, después del perdedor de semi). Vistas v_rr_no_top_regular_rank y su copia _live.
--   * "Dar por concluido" con 5+ empatados (no se juega nada): el mejor de la cascada es 1º y TODO el resto de los empatados, también
--     los que quedaban afuera del recorte, comparte el 2º. conclude_round_robin_by_seed acepta ahora 5+ y crea un grupo resuelto sin
--     cruces (concluded_by_seed); rr_seed_dispute_tier le da nivel 1 a esos participantes. Con 2 a 4 empatados nada cambia.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción). Requiere 0174, 0185 y 0190.
-- Aplicar ANTES de publicar la app nueva (la app vieja sigue andando; sólo no usa el 5+ al concluir).
-- Rollback: volver a crear las dos vistas con la definición de la 0185, rr_seed_dispute_tier con la de la 0174 y
--   conclude_round_robin_by_seed con la de la 0174 + el cambio de la 0190 (champion_decided_by = 'conclude').
begin;

do $chk$
declare
  v_def text;
begin
  if to_regprocedure('public.rr_seed_dispute_tier(uuid,uuid)') is null then raise exception '0192: falta la 0174.'; end if;
  if to_regclass('public.v_rr_no_top_regular_rank') is null then raise exception '0192: falta la 0185 (v_rr_no_top_regular_rank).'; end if;
  v_def := pg_get_functiondef('public.conclude_round_robin_by_seed(uuid, jsonb, uuid[])'::regprocedure);
  if position('champion_decided_by = ''conclude''' in v_def) = 0 then
    raise exception '0192: falta la 0190 (conclude_round_robin_by_seed con champion_decided_by = conclude).';
  end if;
end;
$chk$;

-- 1) Nivel de los participantes de un grupo concluido por siembra SIN cruces (5+ empatados): todos comparten el 2º.
create or replace function public.rr_seed_dispute_tier(p_event_id uuid, p_participant_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select min(case bm.bracket_phase when 'final' then 1 else 2 end)
     from public.event_tiebreak_groups g
     join public.event_tiebreak_bracket_matches bm on bm.group_id = g.id
     where g.event_id = p_event_id
       and g.group_origin = 'round_robin_first_place'
       and g.status = 'resolved'
       and g.concluded_by_seed
       and bm.bracket_phase in ('semi', 'final')
       and bm.winner_participant_id is not null
       and p_participant_id in (bm.participant_a_id, bm.participant_b_id)
       and p_participant_id <> bm.winner_participant_id),
    (select 1
     from public.event_tiebreak_groups g
     join public.event_tiebreak_group_participants gp on gp.group_id = g.id
     where g.event_id = p_event_id
       and g.group_origin = 'round_robin_first_place'
       and g.status = 'resolved'
       and g.concluded_by_seed
       and not exists (select 1 from public.event_tiebreak_bracket_matches b2 where b2.group_id = g.id)
       and gp.participant_id = p_participant_id
     limit 1));
$$;

revoke all on function public.rr_seed_dispute_tier(uuid, uuid) from public;
grant execute on function public.rr_seed_dispute_tier(uuid, uuid) to anon, authenticated, service_role;

-- 2) Las dos vistas: igual que la 0185 + nivel 3 para los cortados del recorte a 4.
do $mig$
declare
  c_status_base constant text := 'de.status in (''completed'', ''concluded'')';
  c_status_live constant text := '(de.status in (''completed'', ''concluded'') or de.status = ''playing'' and de.competition_format = ''round_robin'' and de.champion_user_id is not null)';
  v_ctes constant text := $c$
with rr_no_top_stats as (
  select
    ep.id as participant_id,
    ep.user_id,
    de.id as event_id,
    de.workspace_id,
    de.match_format,
    count(distinct p.id) filter (where p.official_winner_participant_id = ep.id) as won,
    count(distinct p.id) filter (
      where p.official_winner_participant_id is not null or p.official_draw = true
    ) as played,
    count(distinct p.id) as scheduled,
    coalesce(sum(
      case
        when p.official_winner_participant_id = ep.id
          then (case when de.match_format = 'bo2' then 3 else 1 end)
        when p.official_winner_participant_id is null
          and p.official_draw = true
          and de.match_format = 'bo2'
          and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
          then 1
        else 0
      end
    ), 0) as bo2_points
  from public.event_participants ep
  join public.draft_events de
    on de.id = ep.event_id
   and de.competition_format = 'round_robin'
   and de.top_size is null
   and de.deleted_at is null
   and de.event_type <> 'two_headed_giant'
   and @@STATUS@@
   and de.champion_user_id is not null
  left join public.pairings p
    on p.event_id = de.id
   and (p.participant_a_id = ep.id or p.participant_b_id = ep.id)
  where ep.role = 'player'
    and ep.left_event_at is null
    and ep.user_id <> de.champion_user_id
  group by ep.id, ep.user_id, de.id, de.workspace_id, de.match_format
),
rr_no_top_dispute_groups as (
  -- Última disputa real de 1er puesto ya resuelta, por evento (un solo grupo relevante por
  -- evento en la práctica; distinct on por las dudas si hubiera más de uno histórico).
  select distinct on (event_id) event_id, group_id, kind, round_number
  from (
    select etg.event_id, etg.id as group_id, 'round_robin'::text as kind, etg.round_number
    from public.event_tiebreak_groups etg
    where etg.group_type = 'round_robin'
      and etg.status = 'resolved'
      and etg.champion_user_id is not null

    union all

    select etg.event_id, etg.id as group_id, 'bracket'::text as kind, etg.round_number
    from public.event_tiebreak_groups etg
    where etg.group_type = 'fourth_place'
      and etg.group_origin = 'round_robin_first_place'
      and etg.status = 'resolved'
  ) x
  order by event_id, round_number desc
),
dispute_tier_round_robin as (
  -- Formato viejo: orden real = wins dentro de la ronda que decidió la disputa, para todos
  -- menos el campeón (ya cubierto aparte por de.champion_user_id).
  select
    gp.participant_id,
    dg.event_id,
    dense_rank() over (
      partition by dg.event_id
      order by public.count_tiebreak_round_wins(dg.group_id, gp.participant_id, dg.round_number) desc
    ) as dispute_tier
  from rr_no_top_dispute_groups dg
  join public.event_tiebreak_groups etg on etg.id = dg.group_id
  join public.event_tiebreak_group_participants gp on gp.group_id = dg.group_id
  where dg.kind = 'round_robin'
    and gp.user_id <> etg.champion_user_id
),
dispute_tier_bracket_raw as (
  -- Formato actual: perdedor de 'final' = tier 1 (2° real); perdedor(es) de 'semi' = tier 2
  -- (3° real, compartido si hay 2 semis).
  select
    (case when bm.winner_participant_id = bm.participant_a_id then bm.participant_b_id else bm.participant_a_id end) as participant_id,
    dg.event_id,
    (case bm.bracket_phase when 'final' then 1 else 2 end) as dispute_tier
  from rr_no_top_dispute_groups dg
  join public.event_tiebreak_bracket_matches bm on bm.group_id = dg.group_id
  where dg.kind = 'bracket'
    and bm.bracket_phase in ('semi', 'final')
    and bm.winner_participant_id is not null
),
dispute_tier as (
  select participant_id, event_id, dispute_tier from dispute_tier_round_robin
  union all
  select participant_id, event_id, dispute_tier from dispute_tier_bracket_raw
),
rr_no_top_cut as (
  -- Fase 3: con 5 o más empatados en el 1º sólo disputan 4. Los que tenían los mismos ganados que quienes disputaron pero quedaron
  -- afuera del recorte NO cobran por encima de los que jugaron: van un escalón por debajo del perdedor de semi (nivel 3).
  select s.participant_id, s.event_id, 3 as dispute_tier
  from rr_no_top_stats s
  join (
    select d.event_id,
           max(case when st.match_format = 'bo2' then st.bo2_points else st.won end) as m
    from dispute_tier d
    join rr_no_top_stats st on st.participant_id = d.participant_id and st.event_id = d.event_id
    group by d.event_id
  ) x on x.event_id = s.event_id
     and (case when s.match_format = 'bo2' then s.bo2_points else s.won end) = x.m
  where not exists (select 1 from dispute_tier d2 where d2.participant_id = s.participant_id and d2.event_id = s.event_id)
)
$c$;
  v_name text;
  v_status text;
  v_opts text[];
  v_opt text;
begin
  foreach v_name in array array['v_rr_no_top_regular_rank', 'v_rr_no_top_regular_rank_live'] loop
    v_status := case when v_name like '%_live' then c_status_live else c_status_base end;
    select c.reloptions into v_opts from pg_class c where c.oid = ('public.' || v_name)::regclass;
    execute format(
      'create or replace view public.%I as
       select b.participant_id, b.user_id, b.event_id, b.workspace_id,
         dense_rank() over (
           partition by b.event_id
           order by t.tier asc nulls last, (case when t.tier is null then b.pos_rank else 0 end) asc
         ) as pos_rank
       from (
         %s
         select
           s.participant_id, s.user_id, s.event_id, s.workspace_id,
           dense_rank() over (
             partition by s.event_id
             order by
               (case
                 when s.match_format = ''bo2'' then s.bo2_points::numeric
                 else s.won::numeric
               end) desc,
               coalesce(dt.dispute_tier, ct.dispute_tier, 0) asc
           ) as pos_rank
         from rr_no_top_stats s
         left join dispute_tier dt on dt.participant_id = s.participant_id and dt.event_id = s.event_id
         left join rr_no_top_cut ct on ct.participant_id = s.participant_id and ct.event_id = s.event_id
         where s.scheduled > 0 and s.played >= least(3, s.scheduled)
       ) b
       cross join lateral (select public.rr_seed_dispute_tier(b.event_id, b.participant_id) as tier) t',
      v_name, replace(v_ctes, '@@STATUS@@', v_status));
    foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
      execute format('alter view public.%I set (%s)', v_name, v_opt);
    end loop;
  end loop;
end;
$mig$;

-- 3) conclude_round_robin_by_seed acepta 5+ empatados (sin cruces: el mejor de la cascada es 1º y el resto comparte el 2º).
do $fn$
declare
  v_def text;
  v_new text;
  v_part text;
  c_a constant text := 'v_size < 2 or v_size > 4';
  c_b constant text := 'if p_matches is null or jsonb_typeof(p_matches) <> ''array'' or jsonb_array_length(p_matches) = 0 then';
  c_c constant text := 'v_matches := p_matches;';
  c_d constant text := 'for v_i in 0 .. jsonb_array_length(v_matches) - 1 loop';
  v_branch constant text :=
    E'if coalesce(v_size, 0) >= 5 then\n'
    || E'    -- 5 o más empatados por el 1º (0192): no se juega ni se simula nada. El mejor de la cascada es el campeón y el resto de los\n'
    || E'    -- empatados (también los que quedaban afuera del recorte a 4) comparte el 2º (rr_seed_dispute_tier).\n'
    || E'    v_champion := p_tied_ordered[1];\n'
    || E'    select user_id into v_champion_user from public.event_participants where id = v_champion;\n'
    || E'    update public.event_tiebreak_groups\n'
    || E'    set pending_bracket_matches = ''[]''::jsonb, status = ''resolved'', resolved_at = now(), concluded_by_seed = true\n'
    || E'    where id = v_group_id;\n'
    || E'    update public.draft_events\n'
    || E'    set status = ''concluded'', champion_user_id = v_champion_user, champion_decided_by = ''conclude'',\n'
    || E'        event_ended_at = now(), final_pending = false\n'
    || E'    where id = p_event_id;\n'
    || E'    return v_champion_user;\n'
    || E'  end if;\n\n'
    || E'  ';
begin
  v_def := pg_get_functiondef('public.conclude_round_robin_by_seed(uuid, jsonb, uuid[])'::regprocedure);
  if position('coalesce(v_size, 0) >= 5' in v_def) > 0 then
    raise notice '0192: conclude_round_robin_by_seed ya estaba actualizada.';
    return;
  end if;
  foreach v_part in array array[c_a, c_b, c_c, c_d] loop
    if (length(v_def) - length(replace(v_def, v_part, ''))) / length(v_part) <> 1 then
      raise exception '0192: no se reconoció conclude_round_robin_by_seed (%); nada quedó aplicado.', v_part;
    end if;
  end loop;
  v_new := replace(v_def, c_a, 'v_size < 2');
  v_new := replace(v_new, c_b, 'if v_size <= 4 and (p_matches is null or jsonb_typeof(p_matches) <> ''array'' or jsonb_array_length(p_matches) = 0) then');
  v_new := replace(v_new, c_c, 'v_matches := coalesce(p_matches, ''[]''::jsonb);');
  v_new := replace(v_new, c_d, v_branch || c_d);
  execute v_new;
end;
$fn$;

revoke all on function public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]) to authenticated;

commit;
