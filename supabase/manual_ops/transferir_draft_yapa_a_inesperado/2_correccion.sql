-- ============================================================================================================================
-- 2 — CORRECCION: pasar el draft/predraft de "Draft de Yapa" (origen) a "Draft inesperado" (destino, 2HG) y borrar Yapa (borrado logico).
-- Pegar ENTERO en el SQL Editor de Supabase (como postgres) y correr. Es una sola transaccion: si algo no cuadra aborta con un mensaje y
-- no queda NADA aplicado (si el editor deja la transaccion abierta, correr:  rollback; ).
-- Antes correr 1_vista_previa.sql (solo lectura): la columna "estado" de los supuestos tiene que estar toda en OK.
--
-- QUE HACE
--   1. draft_events del DESTINO <- del ORIGEN:  draft_started_at, draft_ended_at, is_timed_draft, timer_packs   (SOBRESCRIBE el draft de relleno).
--   2. draft_timer_logs: COPIA las filas del origen al destino (el destino tiene que tener 0; las del origen quedan en Yapa).
--   3. event_seating: REEMPLAZA el sorteo vigente del destino por el de Yapa (n, sentido, quien/cuando sorteo, publicado). Cada asiento se
--      mapea por user_id a la inscripcion (equipo) del destino y conserva la designacion de miembro que YA tiene el destino
--      (miembro A = event_participants.user_id, miembro B = member_b_user_id). Orden fisico = el de Yapa.
--   4. cube_roulette_spins y event_cube_overrides: se MUEVEN del origen al destino (cambia event_id; no se duplican).
--   5. draft_events del ORIGEN: deleted_at = now() (borrado logico).
--
-- QUE NO TOCA: starting_life, venue_id, cube_id, scheduled_for, notes, event_type, is_official, giant_randomization_done, champion_*, status,
--   competition_format, match_format, random_seating_enabled, event_participants, participant_colors, event_color_predictions, diario,
--   pairings ni nada de juego. Tampoco el otro Yapa (92053ad7-...). event_seating_pending y los demas timer_* tampoco.
--
-- SUPUESTOS (si alguno falla, aborta): ids existentes, mismo workspace 804dbb96-..., origen sin borrar, no oficial y NO 2HG; destino oficial,
--   2HG, sin borrar ni cancelar, starting_life 30, con un draft de relleno de menos de 10 minutos; origen con 35 logs / 3 giros / 8 overrides
--   y destino con 0 de cada uno; sorteo del origen con n=4 y asientos 1..4; cada usuario del sorteo esta en UNA sola inscripcion activa
--   del destino y cubren a todas sus personas; mismo draft en la misma temporada.
--
-- TRIGGERS: trg_seating_enforce_before_start (exige sorteo vigente si el toggle esta ON; por eso el sorteo se reemplaza ANTES de tocar
--   draft_events); draft_events_seasons_sync_trg (por cambiar draft_started_at / deleted_at; por eso se exige la misma temporada);
--   trg_audit_draft_events / updated_at: esperado. Sin auth.uid() (SQL Editor) el guard de borrado no interviene.
-- ANALYTICS: no hay trigger; el proximo refresh_analytics() toma la nueva duracion/fecha de draft.
-- RESPALDO: admin_private.event_copy_backup (tabla 'yapa_inesperado/...'). El rollback esta en 3_rollback_NO_CORRER.sql.
-- ============================================================================================================================
begin;
set local lock_timeout = '10s';

create schema if not exists admin_private;
revoke all on schema admin_private from public, anon, authenticated;
create table if not exists admin_private.event_copy_backup (
  id           bigserial primary key,
  run_id       uuid        not null,
  backed_up_at timestamptz not null default now(),
  fallido      uuid        not null,
  bueno        uuid        not null,
  tabla        text        not null,
  fila         jsonb       not null
);
alter table admin_private.event_copy_backup enable row level security;
revoke all on admin_private.event_copy_backup from public, anon, authenticated, service_role;

do $transferir$
declare
  c_o constant uuid := '5033b42b-fc22-4c90-b678-844f130a4318';   -- ORIGEN: Draft de Yapa
  c_d constant uuid := 'e815e725-919e-4ca2-9f32-4daa98073957';   -- DESTINO: Draft inesperado
  c_ws constant uuid := '804dbb96-c97d-4be5-a017-691657d5ece0';
  v_run uuid := gen_random_uuid();
  o public.draft_events%rowtype;
  d public.draft_events%rowtype;
  s public.event_seating%rowtype;
  v_seats jsonb;
  v_n integer;
  v_personas integer;
  v_x integer;
  v_d_before jsonb;
  v_o_before jsonb;
  v_part_before text;
  v_logs integer;
  v_spins integer;
  v_ovr integer;
begin
  select * into o from public.draft_events where id = c_o;
  select * into d from public.draft_events where id = c_d;
  if o.id is null then raise exception 'ABORTADO: no existe el evento ORIGEN %.', c_o; end if;
  if d.id is null then raise exception 'ABORTADO: no existe el evento DESTINO %.', c_d; end if;
  if o.workspace_id <> c_ws or d.workspace_id <> c_ws then raise exception 'ABORTADO: los eventos no son del workspace %.', c_ws; end if;
  if o.deleted_at is not null or o.cancelled_at is not null then raise exception 'ABORTADO: el ORIGEN ya esta borrado o cancelado (¿ya se corrio?).'; end if;
  if o.is_official or o.event_type = 'two_headed_giant' then raise exception 'ABORTADO: el ORIGEN tendria que ser no oficial y no 2HG.'; end if;
  if d.deleted_at is not null or d.cancelled_at is not null then raise exception 'ABORTADO: el DESTINO esta borrado o cancelado.'; end if;
  if not d.is_official or d.event_type <> 'two_headed_giant' then raise exception 'ABORTADO: el DESTINO tendria que ser oficial y 2HG.'; end if;
  if d.starting_life is distinct from 30 then raise exception 'ABORTADO: el DESTINO tiene starting_life % (se esperaba 30).', d.starting_life; end if;
  if o.draft_started_at is null or o.draft_ended_at is null then raise exception 'ABORTADO: el ORIGEN no tiene draft_started_at/draft_ended_at.'; end if;
  if d.draft_started_at is null or d.draft_ended_at is null or d.draft_ended_at - d.draft_started_at > interval '10 minutes' then
    raise exception 'ABORTADO: el DESTINO no tiene un draft de relleno corto (inicio %, fin %): no se pisa un draft real.', d.draft_started_at, d.draft_ended_at;
  end if;
  if public.season_start_at(o.draft_started_at) is distinct from public.season_start_at(d.draft_started_at) then
    raise exception 'ABORTADO: copiar el draft movería el DESTINO a OTRA temporada (origen %, destino %). Revisar a mano.', o.draft_started_at, d.draft_started_at;
  end if;

  select count(*) into v_logs  from public.draft_timer_logs where event_id = c_o;
  select count(*) into v_spins from public.cube_roulette_spins where event_id = c_o;
  select count(*) into v_ovr   from public.event_cube_overrides where event_id = c_o;
  if v_logs <> 35 or v_spins <> 3 or v_ovr <> 8 then
    raise exception 'ABORTADO: el ORIGEN tiene % logs, % giros y % overrides (se esperaban 35, 3 y 8).', v_logs, v_spins, v_ovr;
  end if;
  if exists (select 1 from public.draft_timer_logs where event_id = c_d)
     or exists (select 1 from public.cube_roulette_spins where event_id = c_d)
     or exists (select 1 from public.event_cube_overrides where event_id = c_d) then
    raise exception 'ABORTADO: el DESTINO ya tiene logs de cronometro, giros de ruleta u overrides de cubo (se esperaban 0).';
  end if;

  -- Sorteo de Yapa -> asientos sobre las inscripciones (equipos) del destino, por user_id.
  select * into s from public.event_seating where event_id = c_o;
  if s.event_id is null then raise exception 'ABORTADO: el ORIGEN no tiene sorteo de lugares (event_seating).'; end if;
  if s.n <> 4 or jsonb_array_length(s.seats) <> 4 then raise exception 'ABORTADO: el sorteo del ORIGEN tiene n=% y % asientos (se esperaban 4).', s.n, jsonb_array_length(s.seats); end if;
  if (select count(distinct (e ->> 'seat')::integer) from jsonb_array_elements(s.seats) e where (e ->> 'seat')::integer between 1 and 4) <> 4 then
    raise exception 'ABORTADO: los asientos del ORIGEN no son 1..4 sin repetir.';
  end if;
  select count(*), sum(1 + (member_b_user_id is not null)::integer) into v_x, v_personas
  from public.event_participants where event_id = c_d and role = 'player' and left_event_at is null;
  if v_personas <> s.n then raise exception 'ABORTADO: el DESTINO tiene % personas activas y el sorteo del ORIGEN % asientos.', v_personas, s.n; end if;

  select count(*) into v_x
  from jsonb_array_elements(s.seats) e
  where (select count(*) from public.event_participants ep
         where ep.event_id = c_d and ep.role = 'player' and ep.left_event_at is null
           and (ep.user_id = (e ->> 'user_id')::uuid or ep.member_b_user_id = (e ->> 'user_id')::uuid)) <> 1;
  if v_x > 0 then raise exception 'ABORTADO: % asiento(s) del sorteo no tienen UNA sola inscripcion activa en el DESTINO (mapeo ambiguo o inexistente).', v_x; end if;

  select jsonb_agg(jsonb_build_object('seat', (e ->> 'seat')::integer, 'participant_id', t.id, 'member', t.member, 'user_id', e ->> 'user_id')
                   order by (e ->> 'seat')::integer)
  into v_seats
  from jsonb_array_elements(s.seats) e
  cross join lateral (
    select ep.id, case when ep.user_id = (e ->> 'user_id')::uuid then 'a' else 'b' end as member
    from public.event_participants ep
    where ep.event_id = c_d and ep.role = 'player' and ep.left_event_at is null
      and (ep.user_id = (e ->> 'user_id')::uuid or ep.member_b_user_id = (e ->> 'user_id')::uuid)
  ) t;

  -- Fotos para los controles finales.
  v_d_before := to_jsonb(d) - 'draft_started_at' - 'draft_ended_at' - 'is_timed_draft' - 'timer_packs' - 'updated_at';
  v_o_before := to_jsonb(o) - 'deleted_at' - 'updated_at';
  select md5(coalesce(string_agg(to_jsonb(ep)::text, '|' order by ep.id), '') || '#' ||
             coalesce((select string_agg(to_jsonb(pc)::text, '|' order by pc.id) from public.participant_colors pc
                       join public.event_participants e2 on e2.id = pc.participant_id where e2.event_id = c_d), ''))
  into v_part_before from public.event_participants ep where ep.event_id = c_d;

  -- ---------------- RESPALDO ----------------
  insert into admin_private.event_copy_backup (run_id, fallido, bueno, tabla, fila) values
    (v_run, c_o, c_d, 'yapa_inesperado/draft_events_destino', to_jsonb(d)),
    (v_run, c_o, c_d, 'yapa_inesperado/draft_events_origen',  to_jsonb(o));
  insert into admin_private.event_copy_backup (run_id, fallido, bueno, tabla, fila)
  select v_run, c_o, c_d, 'yapa_inesperado/event_seating_destino', to_jsonb(x) from public.event_seating x where x.event_id = c_d;
  insert into admin_private.event_copy_backup (run_id, fallido, bueno, tabla, fila)
  select v_run, c_o, c_d, 'yapa_inesperado/event_seating_origen', to_jsonb(x) from public.event_seating x where x.event_id = c_o;
  insert into admin_private.event_copy_backup (run_id, fallido, bueno, tabla, fila)
  select v_run, c_o, c_d, 'yapa_inesperado/cube_roulette_spins_origen', to_jsonb(x) from public.cube_roulette_spins x where x.event_id = c_o order by x.spun_at, x.id;
  insert into admin_private.event_copy_backup (run_id, fallido, bueno, tabla, fila)
  select v_run, c_o, c_d, 'yapa_inesperado/event_cube_overrides_origen', to_jsonb(x) from public.event_cube_overrides x where x.event_id = c_o order by x.cube_id;

  -- ---------------- CAMBIOS ----------------
  -- Sorteo primero: el trigger de draft_events exige un sorteo vigente si el toggle esta ON.
  delete from public.event_seating where event_id = c_d;
  insert into public.event_seating (event_id, n, direction, seats, drawn_by, drawn_at, published_at, is_current, invalidated_at)
  values (c_d, s.n, s.direction, v_seats, s.drawn_by, s.drawn_at, s.published_at, true, null);

  update public.draft_events
  set draft_started_at = o.draft_started_at,
      draft_ended_at   = o.draft_ended_at,
      is_timed_draft   = o.is_timed_draft,
      timer_packs      = o.timer_packs
  where id = c_d;

  insert into public.draft_timer_logs (event_id, global_pick, pack_index, pick_in_pack, estimated_seconds, actual_seconds, created_at)
  select c_d, l.global_pick, l.pack_index, l.pick_in_pack, l.estimated_seconds, l.actual_seconds, l.created_at
  from public.draft_timer_logs l where l.event_id = c_o order by l.id;

  update public.cube_roulette_spins set event_id = c_d where event_id = c_o;
  update public.event_cube_overrides set event_id = c_d where event_id = c_o;

  update public.draft_events set deleted_at = now() where id = c_o;

  -- ---------------- CONTROLES (si algo no coincide, falla y se deshace todo) ----------------
  select * into d from public.draft_events where id = c_d;
  select * into o from public.draft_events where id = c_o;
  if (to_jsonb(d) - 'draft_started_at' - 'draft_ended_at' - 'is_timed_draft' - 'timer_packs' - 'updated_at') is distinct from v_d_before then
    raise exception 'ABORTADO (control): el DESTINO cambio algun campo fuera de los cuatro del draft.';
  end if;
  if (to_jsonb(o) - 'deleted_at' - 'updated_at') is distinct from v_o_before or o.deleted_at is null then
    raise exception 'ABORTADO (control): el ORIGEN cambio algo ademas de deleted_at.';
  end if;
  if d.draft_started_at is distinct from o.draft_started_at
     or d.draft_ended_at is distinct from o.draft_ended_at or d.is_timed_draft is distinct from o.is_timed_draft
     or d.timer_packs is distinct from o.timer_packs then
    raise exception 'ABORTADO (control): los datos de draft del DESTINO no quedaron iguales a los del ORIGEN.';
  end if;
  if (select count(*) from public.draft_timer_logs where event_id = c_d) <> 35 or (select count(*) from public.draft_timer_logs where event_id = c_o) <> 35
     or exists (
       (select global_pick, pack_index, pick_in_pack, estimated_seconds, actual_seconds, created_at from public.draft_timer_logs where event_id = c_o
        except select global_pick, pack_index, pick_in_pack, estimated_seconds, actual_seconds, created_at from public.draft_timer_logs where event_id = c_d)) then
    raise exception 'ABORTADO (control): los logs del cronometro no son identicos en origen y destino (35 y 35).';
  end if;
  if (select count(*) from public.cube_roulette_spins where event_id = c_d) <> 3 or exists (select 1 from public.cube_roulette_spins where event_id = c_o)
     or (select count(*) from public.event_cube_overrides where event_id = c_d) <> 8 or exists (select 1 from public.event_cube_overrides where event_id = c_o) then
    raise exception 'ABORTADO (control): los giros (3) u overrides (8) no quedaron todos en el DESTINO.';
  end if;
  if (select count(*) from public.event_seating where event_id = c_d and is_current and n = 4) <> 1
     or exists (select 1 from public.event_seating es, jsonb_array_elements(es.seats) e
                where es.event_id = c_d and not exists (select 1 from public.event_participants ep
                  where ep.id = (e ->> 'participant_id')::uuid and ep.event_id = c_d
                    and ((e ->> 'member' = 'a' and ep.user_id = (e ->> 'user_id')::uuid) or (e ->> 'member' = 'b' and ep.member_b_user_id = (e ->> 'user_id')::uuid)))) then
    raise exception 'ABORTADO (control): el sorteo del DESTINO no quedo vigente o algun asiento no apunta a su persona.';
  end if;
  if (select md5(coalesce(string_agg(to_jsonb(ep)::text, '|' order by ep.id), '') || '#' ||
             coalesce((select string_agg(to_jsonb(pc)::text, '|' order by pc.id) from public.participant_colors pc
                       join public.event_participants e2 on e2.id = pc.participant_id where e2.event_id = c_d), ''))
      from public.event_participants ep where ep.event_id = c_d) is distinct from v_part_before then
    raise exception 'ABORTADO (control): cambiaron inscripciones o colores del DESTINO.';
  end if;

  raise notice 'TRANSFERENCIA OK (run_id %): draft, 35 logs copiados, sorteo reemplazado, 3 giros y 8 overrides movidos, Yapa borrado (logico).', v_run;
end;
$transferir$;

commit;
