-- 0172_ranking_global_suma_con_campeon_definido.sql
--
-- El Ranking Global usa la misma regla que la tabla de temporada (0171): un evento round robin cuenta apenas tiene
-- campeón, aunque siga 'playing'. Puntos y puestos salen de la tabla actual del evento; son vistas, así que se
-- recalculan solas con cada cruce que se juega.
--
-- Qué cambia (mismo criterio en las cuatro):
--   * v_workspace_points                 puntos del Ranking Global
--   * v_workspace_points_breakdown       detalle de puntos por evento
--   * v_workspace_placements             conteo de 2º y 3º
--   * v_player_workspace_stats           completed_events_as_player (#PE, denominador de Pts/PE)
-- Qué NO cambia: el cierre de temporada, los logros (siguen leyendo v_rr_no_top_regular_rank) y analytics.
--
-- Se parte de las definiciones VIVAS y se cuenta cada texto a reemplazar: si algo no cuadra, aborta entera.
-- Conserva las opciones de cada vista (security_invoker). No toca datos.
--
-- Requiere 0171 (usa v_rr_no_top_regular_rank_live).
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
--
-- Rollback (NO CORRER salvo que se quiera volver al comportamiento anterior): volver a crear las cuatro vistas con
-- sus definiciones previas (guardarlas antes con pg_get_viewdef; v_player_workspace_stats con security_invoker).

begin;

do $mig$
declare
  c_old constant text := 'de.status = ANY (ARRAY[''completed''::text, ''concluded''::text])';
  c_new constant text := '(de.status = ANY (ARRAY[''completed''::text, ''concluded''::text]) OR de.status = ''playing''::text AND de.competition_format = ''round_robin''::text AND de.champion_user_id IS NOT NULL)';
  t record;
  v_def text;
  v_opts text[];
  v_opt text;
  v_n integer;
begin
  if to_regclass('public.v_rr_no_top_regular_rank_live') is null then
    raise exception '0172: falta aplicar antes la 0171.';
  end if;

  for t in
    select * from (values
      -- vista, filtros de estado, lecturas (FROM) del ranking sin top
      ('v_workspace_points', 2, 1),
      ('v_workspace_points_breakdown', 2, 1),
      ('v_workspace_placements', 2, 2),
      ('v_player_workspace_stats', 1, 0)
    ) as x(vista, estados, rankings)
  loop
    v_def := regexp_replace(pg_get_viewdef(('public.' || t.vista)::regclass, true), ';\s*$', '');
    -- pg_get_viewdef reescribe los paréntesis: el criterio ya aplicado se reconoce por este tramo.
    if position('de.status = ''playing''::text AND de.competition_format' in v_def) > 0 then
      raise notice '0172: % ya tenía el criterio nuevo; sin cambios.', t.vista;
      continue;
    end if;

    v_n := (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old);
    if v_n <> t.estados then
      raise exception '0172: % tiene % filtro(s) de estado reconocidos y se esperaban %.', t.vista, v_n, t.estados;
    end if;
    select count(*) into v_n from regexp_matches(v_def, 'FROM (public\.)?v_rr_no_top_regular_rank\M', 'g');
    if v_n <> t.rankings then
      raise exception '0172: % lee % vez/veces v_rr_no_top_regular_rank y se esperaban %.', t.vista, v_n, t.rankings;
    end if;

    v_def := replace(v_def, c_old, c_new);
    v_def := regexp_replace(v_def, '\mv_rr_no_top_regular_rank\M', 'v_rr_no_top_regular_rank_live', 'g');

    -- create or replace view reinicia las opciones (security_invoker): se guardan y se reponen.
    select c.reloptions into v_opts from pg_class c where c.oid = ('public.' || t.vista)::regclass;
    execute format('create or replace view public.%I as %s', t.vista, v_def);
    foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
      execute format('alter view public.%I set (%s)', t.vista, v_opt);
    end loop;
  end loop;
end;
$mig$;

commit;
