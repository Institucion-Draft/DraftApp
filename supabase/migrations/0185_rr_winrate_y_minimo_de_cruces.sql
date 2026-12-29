-- 0185: fase 2 de docs/concluir-posiciones-plan.md — 2.º y 3.º del todos contra todos sin top por NÚMERO DE
-- ENFRENTAMIENTOS GANADOS (BO2: por puntos), con mínimo de enfrentamientos completados, y conclusión TRUNCA.
--
--   * v_rr_no_top_regular_rank y su copia _live (0171): reescritas sobre la definición de la 0111 + la capa de la 0174
--     (disputa por siembra primero). Cambios:
--       - La métrica es el conteo de enfrentamientos ganados (BO1/BO3) o de puntos (BO2: 3 por victoria, 1 por empate),
--         ya no el winrate: en un todos contra todos todos juegan lo mismo, y quien ganó lo mismo comparte escalón.
--       - Sólo entra al ranking quien completó al menos min(3, sus cruces) enfrentamientos (un walkover cuenta como
--         completado). Quien no llega no ocupa posición ni "corre" a los demás.
--       - Quien se fue sigue fuera del ranking (no cobra), pero sus cruces sin jugar ya figuran como derrotas suyas y
--         victorias de sus rivales (walkover), que es lo que cuentan los demás.
--       - Los empatados en winrate comparten escalón (dense_rank), como antes.
--   * conclude_event(evento, campeón, truncado): con p_truncated = true concluye sin campeón y SIN posiciones (nadie
--     suma). Reemplaza a la versión de 2 parámetros de la 0183.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
-- Requiere 0174 y 0183 (y 0184). Aplicar ANTES de publicar la app nueva.
-- Rollback: volver a crear las dos vistas con sus definiciones previas (guardarlas antes con pg_get_viewdef) y
--   drop function public.conclude_event(uuid, uuid, boolean); más la función de 2 parámetros de la 0183.

begin;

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
)
$c$;
  v_name text;
  v_status text;
  v_opts text[];
  v_opt text;
begin
  if to_regprocedure('public.rr_seed_dispute_tier(uuid,uuid)') is null then
    raise exception '0185: falta la 0174 (rr_seed_dispute_tier).';
  end if;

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
               coalesce(dt.dispute_tier, 0) asc
           ) as pos_rank
         from rr_no_top_stats s
         left join dispute_tier dt on dt.participant_id = s.participant_id and dt.event_id = s.event_id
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

drop function if exists public.conclude_event(uuid, uuid);

create or replace function public.conclude_event(p_event_id uuid, p_champion_user_id uuid default null, p_truncated boolean default false)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event record;
  v_group_id uuid;
  v_winner uuid;
  v_champion uuid;
begin
  select id, workspace_id, competition_format, top_size, status, champion_user_id, event_type
  into v_event
  from public.draft_events where id = p_event_id and deleted_at is null
  for update;

  if not found then raise exception 'Evento no encontrado.'; end if;
  if not public.can_manage_event(v_event.workspace_id, v_event.id) then
    raise exception 'No tenés permiso para concluir este evento.' using errcode = '42501';
  end if;
  if v_event.event_type = 'two_headed_giant' then
    raise exception 'Gigante de dos cabezas no se concluye por acá.';
  end if;
  if v_event.status <> 'playing' then
    raise exception 'El evento ya no está en juego.';
  end if;

  if v_event.competition_format in ('knockout', 'zones_knockout') then
    select id into v_group_id from public.event_tiebreak_groups
    where event_id = p_event_id and group_origin = 'knockout_bracket' and status <> 'superseded'
    limit 1;
    if v_group_id is not null then
      select winner_participant_id into v_winner from public.event_tiebreak_bracket_matches
      where group_id = v_group_id and bracket_phase = 'final' limit 1;
      if v_winner is not null then
        select user_id into v_champion from public.event_participants where id = v_winner;
      end if;
    end if;
  elsif v_event.competition_format = 'round_robin' and v_event.top_size is null then
    if p_truncated then
      v_champion := null;  -- Trunco: nadie llegó al mínimo de enfrentamientos; concluye sin campeón ni posiciones.
    else
      v_champion := coalesce(p_champion_user_id, v_event.champion_user_id);
      if v_champion is null then
        raise exception 'Falta el campeón: usá conclude_round_robin_by_seed.';
      end if;
      if not exists (select 1 from public.event_participants ep
                     where ep.event_id = p_event_id and ep.user_id = v_champion and ep.role = 'player') then
        raise exception 'El campeón no participa del evento.';
      end if;
    end if;
  else
    raise exception 'Este formato todavía no se puede concluir por acá.';
  end if;

  update public.draft_events
  set status = 'concluded', champion_user_id = v_champion, event_ended_at = now()
  where id = p_event_id;

  if p_truncated then
    delete from public.event_concluded_positions where event_id = p_event_id;
  end if;

  return v_champion;
end;
$$;

revoke all on function public.conclude_event(uuid, uuid, boolean) from public, anon;
grant execute on function public.conclude_event(uuid, uuid, boolean) to authenticated;

commit;
