-- 0189: el Ranking Global (v_workspace_points, v_workspace_points_breakdown, v_workspace_placements) lee las posiciones
-- de v_event_final_positions, igual que la Temporada.
--
-- Hallazgo de la fase 4: estas tres vistas tenían su PROPIA copia de la lógica de posiciones (final / 3º de la llave, campeón
-- y 2º/3º del todos contra todos sin top, Copa Consuelo) y no leían v_event_final_positions. Por eso lo que se congela al
-- concluir (0183 y siguientes: semis sin jugar, 3º huérfano, empates compartidos, copa por tabla del día) llegaba a la
-- Temporada pero NO al Ranking Global. Con esta migración las dos coinciden: los puntos y las medallas del Ranking Global
-- salen de las mismas posiciones que ya usa la Temporada (v_season_positions).
--
-- Mientras ningún evento se concluya con reglas nuevas, el resultado es el mismo de antes (0116 ya verificaba que
-- v_event_final_positions y v_workspace_points coincidieran). Las columnas y sus tipos no cambian; ProDeC no se toca.
--
-- Rollback: reponer las definiciones de 0173 (v_workspace_placements) y 0141 (v_workspace_points y
-- v_workspace_points_breakdown).

begin;

do $mig$
declare
  v_name text;
  v_opts text[];
  v_opt text;
  v_all jsonb := '{}'::jsonb;
begin
  -- Guardo las opciones (security_invoker, etc.) para reponerlas después del create or replace.
  foreach v_name in array array['v_workspace_points', 'v_workspace_points_breakdown', 'v_workspace_placements'] loop
    select c.reloptions into v_opts from pg_class c where c.oid = ('public.' || v_name)::regclass;
    v_all := v_all || jsonb_build_object(v_name, to_jsonb(coalesce(v_opts, '{}'::text[])));
  end loop;

  create or replace view public.v_workspace_points as
  select coalesce(b.user_id, pd.user_id) as user_id,
         coalesce(b.workspace_id, pd.workspace_id) as workspace_id,
         coalesce(b.points, 0) as points,
         coalesce(pd.prodec_points, 0) as prodec_points,
         coalesce(pd.prodec_first, 0) as prodec_first,
         coalesce(pd.prodec_second, 0) as prodec_second,
         coalesce(pd.prodec_third, 0) as prodec_third
  from (
    select fp.user_id, fp.workspace_id,
           sum(public.workspace_ranking_points(fp.player_count, fp."position"))::integer as points
    from public.v_event_final_positions fp
    group by fp.user_id, fp.workspace_id
  ) b
  full join (
    select pp.workspace_id, pp.user_id,
           sum(public.workspace_ranking_points(pp.player_count, pp."position"))::integer as prodec_points,
           count(*) filter (where pp."position" = 1)::integer as prodec_first,
           count(*) filter (where pp."position" = 2)::integer as prodec_second,
           count(*) filter (where pp."position" = 3)::integer as prodec_third
    from public.v_event_prodec_positions pp
    group by pp.workspace_id, pp.user_id
  ) pd on pd.user_id = b.user_id and pd.workspace_id = b.workspace_id;

  create or replace view public.v_workspace_points_breakdown as
  select fp.user_id,
         fp.workspace_id,
         fp.event_id,
         de.name as event_name,
         fp.player_count,
         fp."position",
         public.workspace_ranking_points(fp.player_count, fp."position") as points,
         de.scheduled_for,
         de.competition_format,
         de.top_size,
         v.name as venue_name,
         c.name as cube_name,
         de.draft_started_at,
         de.draft_ended_at
  from public.v_event_final_positions fp
  join public.draft_events de on de.id = fp.event_id
  left join public.venues v on v.id = de.venue_id
  left join public.cubes c on c.id = de.cube_id;

  create or replace view public.v_workspace_placements as
  select fp.user_id,
         fp.workspace_id,
         count(*) filter (where fp."position" = 2) as second_places,
         count(*) filter (where fp."position" = 3) as third_places
  from public.v_event_final_positions fp
  where fp."position" in (2, 3)
  group by fp.user_id, fp.workspace_id;

  foreach v_name in array array['v_workspace_points', 'v_workspace_points_breakdown', 'v_workspace_placements'] loop
    for v_opt in select jsonb_array_elements_text(v_all -> v_name) loop
      execute format('alter view public.%I set (%s)', v_name, v_opt);
    end loop;
  end loop;
end;
$mig$;

commit;
