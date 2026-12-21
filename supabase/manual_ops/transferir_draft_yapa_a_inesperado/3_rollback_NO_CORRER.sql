-- ============================================================================================================================
-- #####  NO CORRER  #####  NO CORRER  #####  NO CORRER  #####  NO CORRER  #####  NO CORRER  #####  NO CORRER  #####
-- 3 — ROLLBACK de 2_correccion.sql. Solo para marcha atras DELIBERADA; correrlo deshace la transferencia Yapa -> Inesperado.
-- Es ejecutable tal cual (una transaccion). Restaura desde admin_private.event_copy_backup (tabla 'yapa_inesperado/...'), usando la
-- corrida mas reciente que tenga respaldo para estos dos eventos:
--   * DESTINO: draft_started_at, draft_ended_at, is_timed_draft, timer_packs (el draft de relleno), sorteo vigente previo (o ninguno),
--     y borra los logs que se copiaron.
--   * ORIGEN: vuelve a deleted_at = null, recupera sus giros de ruleta y overrides de cubo (se mueven de vuelta).
-- Si despues de la correccion se jugo algo que dependa de lo nuevo (nuevos giros de ruleta en el destino, etc.), eso NO se toca: aborta si
-- el destino tiene mas giros/overrides que los movidos. El respaldo queda en admin_private.event_copy_backup (no se borra).
-- ============================================================================================================================
begin;
set local lock_timeout = '10s';

do $rollback$
declare
  c_o constant uuid := '5033b42b-fc22-4c90-b678-844f130a4318';
  c_d constant uuid := 'e815e725-919e-4ca2-9f32-4daa98073957';
  v_run uuid;
  bd public.draft_events%rowtype;
  v_n integer;
begin
  select run_id into v_run from admin_private.event_copy_backup
  where fallido = c_o and bueno = c_d and tabla = 'yapa_inesperado/draft_events_destino'
  order by backed_up_at desc, id desc limit 1;
  if v_run is null then raise exception 'ABORTADO: no hay respaldo de la transferencia Yapa -> Inesperado.'; end if;

  select (jsonb_populate_record(null::public.draft_events, fila)).* into bd
  from admin_private.event_copy_backup where run_id = v_run and tabla = 'yapa_inesperado/draft_events_destino';

  -- Lo que se movio tiene que seguir en el destino tal cual (si no, hay datos nuevos: revisar a mano).
  select count(*) into v_n from admin_private.event_copy_backup b
  where b.run_id = v_run and b.tabla = 'yapa_inesperado/cube_roulette_spins_origen'
    and exists (select 1 from public.cube_roulette_spins s where s.id = (b.fila ->> 'id')::uuid and s.event_id = c_d);
  if v_n <> (select count(*) from admin_private.event_copy_backup where run_id = v_run and tabla = 'yapa_inesperado/cube_roulette_spins_origen')
     or (select count(*) from public.cube_roulette_spins where event_id = c_d) <> v_n then
    raise exception 'ABORTADO: los giros de ruleta del DESTINO no son exactamente los movidos; revisar a mano.';
  end if;
  select count(*) into v_n from admin_private.event_copy_backup b
  where b.run_id = v_run and b.tabla = 'yapa_inesperado/event_cube_overrides_origen'
    and exists (select 1 from public.event_cube_overrides x where x.cube_id = (b.fila ->> 'cube_id')::uuid and x.event_id = c_d);
  if v_n <> (select count(*) from admin_private.event_copy_backup where run_id = v_run and tabla = 'yapa_inesperado/event_cube_overrides_origen')
     or (select count(*) from public.event_cube_overrides where event_id = c_d) <> v_n then
    raise exception 'ABORTADO: los overrides de cubo del DESTINO no son exactamente los movidos; revisar a mano.';
  end if;

  -- Sorteo del destino (antes que draft_events: el trigger exige un sorteo vigente si el toggle esta ON).
  delete from public.event_seating where event_id = c_d;
  insert into public.event_seating
  select (jsonb_populate_record(null::public.event_seating, fila)).* from admin_private.event_copy_backup
  where run_id = v_run and tabla = 'yapa_inesperado/event_seating_destino';

  update public.draft_events
  set draft_started_at = bd.draft_started_at, draft_ended_at = bd.draft_ended_at, is_timed_draft = bd.is_timed_draft, timer_packs = bd.timer_packs
  where id = c_d;

  -- Logs: se borran los copiados (la correccion exige que el destino tuviera 0; los del origen nunca se movieron).
  delete from public.draft_timer_logs where event_id = c_d;

  update public.cube_roulette_spins set event_id = c_o
  where id in (select (fila ->> 'id')::uuid from admin_private.event_copy_backup where run_id = v_run and tabla = 'yapa_inesperado/cube_roulette_spins_origen');
  update public.event_cube_overrides set event_id = c_o
  where event_id = c_d and cube_id in (select (fila ->> 'cube_id')::uuid from admin_private.event_copy_backup where run_id = v_run and tabla = 'yapa_inesperado/event_cube_overrides_origen');

  update public.draft_events set deleted_at = null where id = c_o;

  -- Controles
  select * into bd from public.draft_events where id = c_d;
  if bd.draft_started_at is distinct from ((select fila from admin_private.event_copy_backup where run_id = v_run and tabla = 'yapa_inesperado/draft_events_destino') ->> 'draft_started_at')::timestamptz then
    raise exception 'ABORTADO (control): draft_started_at del destino no volvio al original.';
  end if;
  if exists (select 1 from public.draft_events where id = c_o and deleted_at is not null)
     or (select count(*) from public.cube_roulette_spins where event_id = c_o) <> 3
     or (select count(*) from public.event_cube_overrides where event_id = c_o) <> 8
     or exists (select 1 from public.cube_roulette_spins where event_id = c_d) or exists (select 1 from public.event_cube_overrides where event_id = c_d) then
    raise exception 'ABORTADO (control): el origen no recupero todo (giros 3 / overrides 8 / sin borrar).';
  end if;
  raise notice 'ROLLBACK OK (run_id %).', v_run;
end;
$rollback$;

commit;
