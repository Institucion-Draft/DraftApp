-- 0175: agrega Otoño 2026 e Invierno 2026, anteriores a Primavera 2026.
--
--   * Cortes fijos a las 00:00 de Buenos Aires, como el resto del calendario (0118): Otoño 2026 desde el 21/03,
--     Invierno 2026 desde el 21/06. Invierno termina donde arranca Primavera (21/09). Antes del 21/03: sin temporada.
--   * Filas de seasons para cada grupo con algún draft oficial iniciado entre el 21/03 y el 21/09/2026 (las dos
--     temporadas, aunque los eventos caigan en una sola).
--   * Config de puntos: copia propia de la de Primavera 2026 del grupo (si no tiene, de la eterna).
--   * Nacen cerradas, con closed_at = fin de la temporada (así no se abre ahora la ventana de 21 días del resumen).
--     Excepción: si a una le quedan eventos oficiales sin terminar, queda abierta ("Pendiente"), como cualquiera.
--
-- El Ranking Global no cambia: ya contaba estos eventos. No toca eventos, partidas ni resultados.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar. La última consulta muestra
-- cómo quedó cada temporada por grupo. Se puede correr más de una vez.
--
-- Rollback (NO CORRER salvo que se quiera volver atrás; borra también logros/desbloqueos de esas dos temporadas):
--   begin;
--   create temporary table _cfg_0175 on commit drop as
--     select point_config_id as id from public.seasons
--     where starts_at in ('2026-03-21 00:00:00-03', '2026-06-21 00:00:00-03');
--   delete from public.seasons where starts_at in ('2026-03-21 00:00:00-03', '2026-06-21 00:00:00-03');
--   delete from public.point_config_tiers where config_id in (select id from _cfg_0175);
--   delete from public.point_configs where id in (select id from _cfg_0175);
--   delete from public.season_calendar where starts_at in ('2026-03-21 00:00:00-03', '2026-06-21 00:00:00-03');
--   commit;

begin;

insert into public.season_calendar (starts_at, name, kind)
values
  ('2026-03-21 00:00:00-03', 'Otoño 2026', 'autumn'),
  ('2026-06-21 00:00:00-03', 'Invierno 2026', 'winter')
on conflict (starts_at) do nothing;

do $$
declare
  v_ws uuid;
  v_cal record;
  v_source uuid;
  v_config uuid;
  v_season uuid;
begin
  for v_ws in
    select distinct de.workspace_id
    from public.draft_events de
    where de.deleted_at is null
      and de.is_official = true
      and de.draft_started_at >= '2026-03-21 00:00:00-03'
      and de.draft_started_at < '2026-09-21 00:00:00-03'
  loop
    -- Mismo candado que ensure_workspace_seasons, para no cruzarse con un cliente abriendo el grupo.
    perform pg_advisory_xact_lock(hashtext('ensure_workspace_seasons:' || v_ws::text));

    select s.point_config_id into v_source
    from public.seasons s
    where s.workspace_id = v_ws and s.starts_at = '2026-09-21 00:00:00-03';
    if v_source is null then
      select id into v_source from public.point_configs where is_default;
    end if;

    for v_cal in
      select c.starts_at, c.name
      from public.season_calendar c
      where c.starts_at in ('2026-03-21 00:00:00-03', '2026-06-21 00:00:00-03')
        and not exists (select 1 from public.seasons s where s.workspace_id = v_ws and s.starts_at = c.starts_at)
      order by c.starts_at
    loop
      -- La config y sus tramos van antes que la temporada: una vez usada queda inmutable.
      insert into public.point_configs (name) values ('Temporada ' || v_cal.name) returning id into v_config;
      insert into public.point_config_tiers (config_id, min_players, points)
      select v_config, t.min_players, t.points from public.point_config_tiers t where t.config_id = v_source;

      insert into public.seasons (workspace_id, starts_at, point_config_id)
      values (v_ws, v_cal.starts_at, v_config)
      returning id into v_season;

      update public.seasons
      set closed_at = public.season_end_at(starts_at)
      where id = v_season
        and not exists (select 1 from public.season_unfinished_events(v_season));
    end loop;
  end loop;
end;
$$;

commit;

-- Verificación.
select
  w.name as grupo,
  c.name as temporada,
  s.closed_at,
  (select count(*) from public.v_event_season es
     join public.draft_events de on de.id = es.event_id
     where es.season_id = s.id and de.is_official and de.event_type <> 'two_headed_giant') as eventos,
  (select string_agg(u.event_name, ', ') from public.season_unfinished_events(s.id) u) as sin_terminar,
  (select string_agg(t.min_players || ':' || t.points::text, ' | ' order by t.min_players)
     from public.point_config_tiers t where t.config_id = s.point_config_id) as puntos,
  (select count(*) from public.draft_events de
     where de.workspace_id = s.workspace_id and de.deleted_at is null and de.is_official
       and de.draft_started_at is null and de.status in ('completed', 'concluded')
       and de.scheduled_for < '2026-09-21 00:00:00-03') as terminados_sin_fecha_de_inicio
from public.seasons s
join public.season_calendar c on c.starts_at = s.starts_at
join public.workspaces w on w.id = s.workspace_id
where s.starts_at <= '2026-09-21 00:00:00-03'
order by w.name, s.starts_at;
