-- 0176: los logros actuales siguen activos durante Verano 2026/27.
--
--   * achievement_window() (0121) pasa de [21/09/2026, 21/12/2026) a [21/09/2026, 21/03/2027) hora de Buenos Aires: Primavera 2026
--     más Verano 2026/27. El fin es el inicio de Otoño 2027 (corte fijo del calendario, 0118) y es exclusivo. El borde inferior no
--     cambia, así que Otoño 2026 e Invierno 2026 siguen SIN logros.
--   * Es lo único que se redefine: no toca vistas, triggers, tablas ni permisos (create or replace conserva los privilegios de
--     la función: sin acceso para anon/authenticated desde 0121, con el grant de 0151). La ventana la consumen
--     achievement_event_eligible, grant_achievement, evaluate_achievements, sync_workspace_achievements y los conteos
--     de sospechoso y fanatico_del_registro, todos vía achievement_event_eligible.
--   * Sin re-evaluación retrospectiva: todavía no hay eventos de Verano. Si los hubiera, sync_workspace_achievements los
--     evaluaría solo al abrir el grupo.
--   * En Otoño 2027 los logros actuales se reemplazan por otros: ahí se vuelve a redefinir la ventana.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar. Se puede correr más de una vez. El bloque de
-- verificación del final compara los logros desbloqueados por temporada antes y después, y falla (deshaciendo todo) si algo cambia;
-- el aviso muestra el conteo por temporada y los bordes de la ventana.
--
-- Rollback (NO CORRER salvo que se quiera volver atrás; los logros ya otorgados en Verano quedan en achievement_unlocks):
--   create or replace function public.achievement_window()
--   returns tstzrange
--   language sql
--   stable
--   as $fn$
--     select tstzrange(
--       timestamp '2026-09-21 00:00:00' at time zone 'America/Argentina/Buenos_Aires',
--       timestamp '2026-12-21 00:00:00' at time zone 'America/Argentina/Buenos_Aires',
--       '[)'
--     );
--   $fn$;

begin;

-- Foto de los desbloqueos por temporada ANTES del cambio.
create temporary table _logros_antes_0176 on commit drop as
select au.season_id, count(*)::integer as n
from public.achievement_unlocks au
group by au.season_id;

create or replace function public.achievement_window()
returns tstzrange
language sql
stable
as $$
  select tstzrange(
    timestamp '2026-09-21 00:00:00' at time zone 'America/Argentina/Buenos_Aires',
    timestamp '2027-03-21 00:00:00' at time zone 'America/Argentina/Buenos_Aires',
    '[)'
  );
$$;

do $verify$
declare
  v_ventana tstzrange := public.achievement_window();
  v_cambios integer;
  v_resumen text;
begin
  -- Bordes: [21/09/2026 00:00, 21/03/2027 00:00) hora de Buenos Aires.
  if lower(v_ventana) is distinct from make_timestamptz(2026, 9, 21, 0, 0, 0, 'America/Argentina/Buenos_Aires')
     or upper(v_ventana) is distinct from make_timestamptz(2027, 3, 21, 0, 0, 0, 'America/Argentina/Buenos_Aires')
     or not lower_inc(v_ventana) or upper_inc(v_ventana) then
    raise exception '0176: la ventana no es [2026-09-21, 2027-03-21) hora de Buenos Aires: %', v_ventana;
  end if;
  if v_ventana @> make_timestamptz(2026, 9, 20, 23, 59, 59, 'America/Argentina/Buenos_Aires')
     or not (v_ventana @> make_timestamptz(2026, 9, 21, 0, 0, 0, 'America/Argentina/Buenos_Aires'))
     or not (v_ventana @> make_timestamptz(2026, 12, 21, 0, 0, 0, 'America/Argentina/Buenos_Aires'))
     or not (v_ventana @> make_timestamptz(2027, 3, 20, 23, 59, 59, 'America/Argentina/Buenos_Aires'))
     or v_ventana @> make_timestamptz(2027, 3, 21, 0, 0, 0, 'America/Argentina/Buenos_Aires') then
    raise exception '0176: bordes de la ventana incorrectos';
  end if;

  -- Los desbloqueos existentes no cambian (esta migración no escribe en achievement_unlocks).
  select count(*) into v_cambios
  from (
    select coalesce(a.season_id, d.season_id) as season_id, a.n as antes, d.n as despues
    from _logros_antes_0176 a
    full join (
      select au.season_id, count(*)::integer as n from public.achievement_unlocks au group by au.season_id
    ) d on d.season_id = a.season_id
  ) x
  where x.antes is distinct from x.despues;
  if v_cambios > 0 then
    raise exception '0176: cambió el conteo de achievement_unlocks en % temporada(s)', v_cambios;
  end if;

  select coalesce(string_agg(format('%s: %s', t.name, t.n), ' | ' order by t.starts_at), 'sin desbloqueos') into v_resumen
  from (
    select c.starts_at, c.name, sum(a.n)::integer as n
    from _logros_antes_0176 a
    join public.seasons se on se.id = a.season_id
    join public.season_calendar c on c.starts_at = se.starts_at
    group by c.starts_at, c.name
  ) t;

  raise notice '0176: ventana de logros = % | desbloqueos por temporada (antes = después): %', v_ventana, v_resumen;
end;
$verify$;

commit;
