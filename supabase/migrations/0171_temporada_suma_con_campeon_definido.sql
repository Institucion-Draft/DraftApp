-- 0171_temporada_suma_con_campeon_definido.sql
--
-- La tabla de temporada suma un evento round robin apenas tiene campeón, aunque siga 'playing' porque quedan cruces
-- sin jugar (0170). Los puntos salen de las posiciones ACTUALES de la tabla del evento: son vistas, así que se
-- recalculan solas cada vez que se juega uno de esos cruces.
--
-- "Cuenta para la temporada" = completed / concluded, o bien playing + round_robin + champion_user_id no nulo.
--
-- Qué cambia:
--   * v_rr_no_top_regular_rank_live (nueva): copia de v_rr_no_top_regular_rank con ese criterio.
--   * v_event_final_positions: mismo criterio (y lee la copia de arriba). De ella leen v_season_positions,
--     v_season_points y v_season_points_breakdown, y season_recap.
--   * v_season_player_stats.completed_events_as_player (#PE, denominador de Pts/PE): mismo criterio.
--   * season_recap, sólo la página de rédito por draft (per_draft.drafts): mismo criterio.
-- Qué NO cambia: el cierre de temporada (season_unfinished_events sigue contando como inconcluso todo evento
-- 'playing'), los logros y analytics. El Ranking Global se cambia aparte, en la 0172.
--
-- Se parte de las definiciones VIVAS y se cuenta cada texto a reemplazar: si algo no cuadra, aborta entera.
-- No toca datos. No depende de 0170 (sin 0170 casi no hay eventos 'playing' con campeón).
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
--
-- Rollback (NO CORRER salvo que se quiera volver al comportamiento anterior): volver a crear
-- v_event_final_positions, v_season_player_stats y season_recap con sus definiciones previas (guardarlas antes con
-- pg_get_viewdef / pg_get_functiondef) y después: drop view if exists public.v_rr_no_top_regular_rank_live;

begin;

do $mig$
declare
  -- Así devuelve pg_get_viewdef el filtro de estado.
  c_old constant text := 'de.status = ANY (ARRAY[''completed''::text, ''concluded''::text])';
  c_new constant text := '(de.status = ANY (ARRAY[''completed''::text, ''concluded''::text]) OR de.status = ''playing''::text AND de.competition_format = ''round_robin''::text AND de.champion_user_id IS NOT NULL)';
  v_def text;
  v_n integer;
  v_opts text[];
  v_opt text;
begin
  if to_regclass('public.v_rr_no_top_regular_rank_live') is not null then
    raise notice '0171: ya estaba aplicada; sin cambios.';
    return;
  end if;

  -- 1. Ranking de fase regular (2º y 3º sin top) para la temporada.
  v_def := regexp_replace(pg_get_viewdef('public.v_rr_no_top_regular_rank'::regclass, true), ';\s*$', '');
  v_n := (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old);
  if v_n <> 1 then
    raise exception '0171: v_rr_no_top_regular_rank tiene % filtro(s) de estado reconocidos y se esperaba 1.', v_n;
  end if;
  execute 'create view public.v_rr_no_top_regular_rank_live as ' || replace(v_def, c_old, c_new);
  grant select on public.v_rr_no_top_regular_rank_live to anon, authenticated;

  -- 2. Posiciones finales: top del bracket + campeón sin top (2 filtros) + 2º/3º de la copia.
  v_def := regexp_replace(pg_get_viewdef('public.v_event_final_positions'::regclass, true), ';\s*$', '');
  v_n := (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old);
  if v_n <> 2 then
    raise exception '0171: v_event_final_positions tiene % filtro(s) de estado reconocidos y se esperaban 2.', v_n;
  end if;
  select count(*) into v_n from regexp_matches(v_def, '\mv_rr_no_top_regular_rank\M', 'g');
  if v_n <> 1 then
    raise exception '0171: v_event_final_positions lee % vez/veces v_rr_no_top_regular_rank y se esperaba 1.', v_n;
  end if;
  v_def := replace(v_def, c_old, c_new);
  v_def := regexp_replace(v_def, '\mv_rr_no_top_regular_rank\M', 'v_rr_no_top_regular_rank_live');
  execute 'create or replace view public.v_event_final_positions as ' || v_def;

  -- 3. #PE de la tabla de temporada.
  v_def := regexp_replace(pg_get_viewdef('public.v_season_player_stats'::regclass, true), ';\s*$', '');
  v_n := (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old);
  if v_n <> 1 then
    raise exception '0171: v_season_player_stats tiene % filtro(s) de estado reconocidos y se esperaba 1.', v_n;
  end if;
  -- create or replace view reinicia las opciones (security_invoker): se guardan y se reponen.
  select c.reloptions into v_opts from pg_class c where c.oid = 'public.v_season_player_stats'::regclass;
  execute 'create or replace view public.v_season_player_stats as ' || replace(v_def, c_old, c_new);
  foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
    execute format('alter view public.v_season_player_stats set (%s)', v_opt);
  end loop;

  -- 4. season_recap: drafts de la página de rédito.
  v_def := pg_get_functiondef('public.season_recap(uuid,boolean)'::regprocedure);
  select count(*) into v_n from regexp_matches(v_def, 'where de\.status in \(''completed'', ''concluded''\)', 'g');
  if v_n <> 1 then
    raise exception '0171: season_recap tiene % filtro(s) de drafts reconocidos y se esperaba 1.', v_n;
  end if;
  execute replace(v_def,
    'where de.status in (''completed'', ''concluded'')',
    'where (de.status in (''completed'', ''concluded'')
             or de.status = ''playing'' and de.competition_format = ''round_robin'' and de.champion_user_id is not null)');
end;
$mig$;

commit;
