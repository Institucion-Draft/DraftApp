-- 0178: Navidraft, fase 0. La ventana de fechas del evento navideño (solo funciones; no toca tablas, triggers ni datos).
--
--   * Un evento es "navideño" si su fecha efectiva cae entre el 20 y el 30 de diciembre INCLUSIVE, hora America/Argentina/Buenos_Aires,
--     de CUALQUIER año (regla "mes 12 y día 20..30", sin año fijo). Rango [20/12 00:00, 31/12 00:00): el 30 entero adentro, el 31 00:00 afuera.
--   * Fecha efectiva = coalesce(draft_started_at, scheduled_for). Antes del draft (ruleta de mesa, adorno) vale scheduled_for; con el
--     draft arrancado vale draft_started_at (es la misma fecha que usa v_event_season, 0116, para la temporada).
--   * navidraft_window_contains(timestamptz): solo la ventana, sin mirar el evento. Estilo de 0118/0176: make_timestamptz + rango [).
--   * is_navidraft_event(uuid): la ventana + is_official (el regalo es solo de eventos OFICIALES). El adorno y la ruleta navideña
--     también valen para sandbox: esos los decide el cliente con la ventana sola (lib/navidraft.ts), no esta función.
--   * Un evento sin fecha efectiva, o un id que no existe, da false (nunca null).
--   * Permisos: sin acceso para anon; authenticated puede ejecutarlas (la lectura de draft_events respeta su RLS).
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar. Se puede correr más de una vez. El bloque de
-- verificación del final prueba los bordes y falla (deshaciendo todo) si algo no da lo esperado.
--
-- Rollback (NO CORRER salvo que se quiera volver atrás; nada depende todavía de estas funciones):
--   drop function if exists public.is_navidraft_event(uuid);
--   drop function if exists public.navidraft_window_contains(timestamptz);

begin;

create or replace function public.navidraft_window_contains(p_ts timestamptz)
returns boolean
language sql
stable
as $$
  select case
    when p_ts is null then false
    else (
      select p_ts >= make_timestamptz(s.y, 12, 20, 0, 0, 0, 'America/Argentina/Buenos_Aires')
         and p_ts <  make_timestamptz(s.y, 12, 31, 0, 0, 0, 'America/Argentina/Buenos_Aires')
      from (
        select extract(year from (p_ts at time zone 'America/Argentina/Buenos_Aires'))::integer as y
      ) s
    )
  end
$$;

create or replace function public.is_navidraft_event(p_event_id uuid)
returns boolean
language sql
stable
as $$
  select coalesce(
    (
      select de.is_official is true
         and public.navidraft_window_contains(coalesce(de.draft_started_at, de.scheduled_for))
      from public.draft_events de
      where de.id = p_event_id
    ),
    false
  )
$$;

revoke all on function public.navidraft_window_contains(timestamptz) from public, anon;
revoke all on function public.is_navidraft_event(uuid) from public, anon;
grant execute on function public.navidraft_window_contains(timestamptz) to authenticated;
grant execute on function public.is_navidraft_event(uuid) to authenticated;

do $verify$
declare
  v_bad text;
begin
  select string_agg(t.etiqueta, ' | ') into v_bad
  from (
    values
      ('19/12 23:59:59 afuera', make_timestamptz(2026, 12, 19, 23, 59, 59, 'America/Argentina/Buenos_Aires'), false),
      ('20/12 00:00 adentro', make_timestamptz(2026, 12, 20, 0, 0, 0, 'America/Argentina/Buenos_Aires'), true),
      ('30/12 23:59:59 adentro', make_timestamptz(2026, 12, 30, 23, 59, 59, 'America/Argentina/Buenos_Aires'), true),
      ('31/12 00:00 afuera', make_timestamptz(2026, 12, 31, 0, 0, 0, 'America/Argentina/Buenos_Aires'), false),
      ('otro año (2031) 25/12 adentro', make_timestamptz(2031, 12, 25, 12, 0, 0, 'America/Argentina/Buenos_Aires'), true),
      ('otro año (2027) 19/12 afuera', make_timestamptz(2027, 12, 19, 23, 59, 59, 'America/Argentina/Buenos_Aires'), false),
      ('noviembre afuera', make_timestamptz(2026, 11, 25, 12, 0, 0, 'America/Argentina/Buenos_Aires'), false)
  ) as t(etiqueta, ts, esperado)
  where public.navidraft_window_contains(t.ts) is distinct from t.esperado;
  if v_bad is not null then
    raise exception '0178: bordes de la ventana incorrectos: %', v_bad;
  end if;
  if public.navidraft_window_contains(null) is distinct from false then
    raise exception '0178: una fecha nula tiene que dar false';
  end if;
  if public.is_navidraft_event('00000000-0000-0000-0000-000000000000') is distinct from false then
    raise exception '0178: un evento inexistente tiene que dar false';
  end if;
  raise notice '0178: ventana Navidraft OK (20/12 00:00 a 31/12 00:00 hora de Buenos Aires, cualquier año)';
end;
$verify$;

commit;
