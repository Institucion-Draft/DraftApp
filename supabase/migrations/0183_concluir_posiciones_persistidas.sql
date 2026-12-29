-- 0183: concluir un evento CONGELA sus posiciones y cierra la carga de resultados.
--
-- Fase 1 de docs/concluir-posiciones-plan.md. No cambia ninguna regla de posiciones: las que hoy salen de
-- v_event_final_positions al concluir se guardan tal cual en event_concluded_positions, y desde ahí se leen.
--
--   * draft_events.positions_frozen_at: marca "las posiciones de este evento ya están congeladas".
--   * event_concluded_positions: una fila por (evento, jugador, posición) pagable. Un evento concluido SIN filas
--     está truncado (nadie suma); por eso la marca es la columna y no la existencia de filas.
--   * v_event_final_positions: para un evento congelado lee de la tabla; para el resto sigue como antes, desde la
--     copia v_event_final_positions_computed (la definición vigente, sin tocarla). Las vistas que leen
--     v_event_final_positions (temporada, ranking global, resumen) no se enteran.
--   * Trigger sobre draft_events.status: al pasar a 'concluded' congela; al volver a otro estado (corrección a mano
--     desde Supabase) descongela y borra las filas. Los eventos ya concluidos se congelan acá con lo que hoy pagan.
--   * Candado: en un evento 'concluded' no se puede cargar ni cambiar un resultado (matches completados, ganador
--     oficial del pairing, ganador de un cruce de llave/desempate). Para corregir hay que volver el evento a
--     'playing' a mano; eso descongela las posiciones.
--   * conclude_event(evento, campeón): RPC atómica (candado de fila + permiso + estado) para las Copas y para el
--     todos contra todos con campeón ya definido; reemplaza al UPDATE del cliente.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
-- Aplicar ANTES de publicar la app nueva (la app vieja sigue andando: su UPDATE directo también congela, por el trigger).
-- No excluye datos: 2HG queda afuera (no se congela, igual que no puntúa).
--
-- Rollback (NO CORRER salvo que se quiera volver atrás): restaurar la vista con
--   create or replace view public.v_event_final_positions as select * from public.v_event_final_positions_computed;
-- y después: drop trigger trg_lock_pairings_concluded on public.pairings; (ídem matches, event_tiebreak_bracket_matches),
-- drop trigger trg_freeze_positions_before / _after on public.draft_events; drop function conclude_event(uuid, uuid);
-- drop table event_concluded_positions; alter table draft_events drop column positions_frozen_at;

begin;

alter table public.draft_events add column if not exists positions_frozen_at timestamptz;

create table if not exists public.event_concluded_positions (
  event_id uuid not null references public.draft_events(id) on delete cascade,
  user_id uuid not null,
  participant_id uuid references public.event_participants(id) on delete cascade,
  position integer not null check (position >= 1),
  reason text,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id, position)
);

create index if not exists idx_event_concluded_positions_user on public.event_concluded_positions (user_id);

alter table public.event_concluded_positions enable row level security;

drop policy if exists "select_event_concluded_positions" on public.event_concluded_positions;
create policy "select_event_concluded_positions" on public.event_concluded_positions
  for select to anon, authenticated using (true);

revoke all on public.event_concluded_positions from public, anon, authenticated;
grant select on public.event_concluded_positions to anon, authenticated, service_role;

-- Congela: copia lo que hoy pagaría la vista "calculada" del evento.
create or replace function public._snapshot_event_positions(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.event_concluded_positions where event_id = p_event_id;
  insert into public.event_concluded_positions (event_id, user_id, participant_id, position, reason)
  select c.event_id, c.user_id,
         (select ep.id from public.event_participants ep
          where ep.event_id = c.event_id and ep.user_id = c.user_id and ep.role = 'player' limit 1),
         c.position, 'snapshot'
  from public.v_event_final_positions_computed c
  where c.event_id = p_event_id
  on conflict do nothing;
end;
$$;

revoke all on function public._snapshot_event_positions(uuid) from public, anon, authenticated;

-- La vista: la definición vigente pasa a ser "_computed" y la pública la envuelve.
do $mig$
declare
  v_def text;
  v_opts text[];
  v_opt text;
begin
  if to_regclass('public.v_event_final_positions_computed') is not null then
    raise notice '0183: v_event_final_positions ya estaba envuelta; sin cambios.';
    return;
  end if;

  v_def := regexp_replace(pg_get_viewdef('public.v_event_final_positions'::regclass, true), ';\s*$', '');
  select c.reloptions into v_opts from pg_class c where c.oid = 'public.v_event_final_positions'::regclass;

  execute 'create view public.v_event_final_positions_computed as ' || v_def;
  foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
    execute format('alter view public.v_event_final_positions_computed set (%s)', v_opt);
  end loop;
  grant select on public.v_event_final_positions_computed to authenticated, service_role;

  execute $v$
    create or replace view public.v_event_final_positions as
    select c.user_id, c.workspace_id, c.event_id, c.player_count, c.position
    from public.v_event_final_positions_computed c
    where not exists (
      select 1 from public.draft_events d where d.id = c.event_id and d.positions_frozen_at is not null
    )
    union all
    select p.user_id, de.workspace_id, p.event_id, epc.player_count::integer, p.position
    from public.event_concluded_positions p
    join public.draft_events de
      on de.id = p.event_id
     and de.deleted_at is null
     and de.is_official = true
     and de.event_type <> 'two_headed_giant'
     and de.status = 'concluded'
     and de.positions_frozen_at is not null
    join (
      select event_id, count(*)::integer as player_count
      from public.event_participants where role = 'player' group by event_id
    ) epc on epc.event_id = p.event_id
  $v$;
  foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
    execute format('alter view public.v_event_final_positions set (%s)', v_opt);
  end loop;
end;
$mig$;

grant select on public.v_event_final_positions to authenticated;

-- Congelar / descongelar al cambiar el estado.
create or replace function public.trg_freeze_positions_before()
returns trigger
language plpgsql
as $$
begin
  if new.event_type = 'two_headed_giant' then
    return new;
  end if;
  if new.status = 'concluded' and old.status is distinct from 'concluded' then
    new.positions_frozen_at := now();
  elsif old.status = 'concluded' and new.status is distinct from 'concluded' then
    new.positions_frozen_at := null;
  end if;
  return new;
end;
$$;

create or replace function public.trg_freeze_positions_after()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.event_type = 'two_headed_giant' then
    return new;
  end if;
  if new.status = 'concluded' and old.status is distinct from 'concluded' then
    perform public._snapshot_event_positions(new.id);
  elsif old.status = 'concluded' and new.status is distinct from 'concluded' then
    delete from public.event_concluded_positions where event_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_freeze_positions_before on public.draft_events;
create trigger trg_freeze_positions_before
  before update of status on public.draft_events
  for each row execute function public.trg_freeze_positions_before();

drop trigger if exists trg_freeze_positions_after on public.draft_events;
create trigger trg_freeze_positions_after
  after update of status on public.draft_events
  for each row execute function public.trg_freeze_positions_after();

-- Eventos ya concluidos: se congelan con lo que hoy pagan.
do $backfill$
declare
  v_id uuid;
begin
  for v_id in
    select id from public.draft_events
    where status = 'concluded' and positions_frozen_at is null and event_type <> 'two_headed_giant'
  loop
    perform public._snapshot_event_positions(v_id);
    update public.draft_events set positions_frozen_at = now() where id = v_id;
  end loop;
end;
$backfill$;

-- Candado: sin resultados nuevos en un evento concluido.
create or replace function public._event_is_concluded(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.draft_events where id = p_event_id and status = 'concluded');
$$;

revoke all on function public._event_is_concluded(uuid) from public, anon, authenticated;

create or replace function public.trg_lock_pairings_concluded()
returns trigger
language plpgsql
as $$
begin
  if (new.official_winner_participant_id is distinct from old.official_winner_participant_id
      or new.official_draw is distinct from old.official_draw)
     and public._event_is_concluded(new.event_id) then
    raise exception 'El evento está concluido: no se pueden cargar ni modificar resultados.' using errcode = '55000';
  end if;
  return new;
end;
$$;

create or replace function public.trg_lock_matches_concluded()
returns trigger
language plpgsql
as $$
declare
  v_event_id uuid;
begin
  if new.pairing_id is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status is distinct from 'completed' then return new; end if;
  else
    if new.winner_participant_id is not distinct from old.winner_participant_id
       and not (new.status = 'completed' and old.status is distinct from 'completed') then
      return new;
    end if;
  end if;
  select event_id into v_event_id from public.pairings where id = new.pairing_id;
  if v_event_id is not null and public._event_is_concluded(v_event_id) then
    raise exception 'El evento está concluido: no se pueden cargar ni modificar resultados.' using errcode = '55000';
  end if;
  return new;
end;
$$;

create or replace function public.trg_lock_bracket_matches_concluded()
returns trigger
language plpgsql
as $$
declare
  v_event_id uuid;
begin
  if tg_op = 'UPDATE' and new.winner_participant_id is not distinct from old.winner_participant_id then
    return new;
  end if;
  if new.winner_participant_id is null then
    return new;
  end if;
  select event_id into v_event_id from public.event_tiebreak_groups where id = new.group_id;
  if v_event_id is not null and public._event_is_concluded(v_event_id) then
    raise exception 'El evento está concluido: no se pueden cargar ni modificar resultados.' using errcode = '55000';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_lock_pairings_concluded on public.pairings;
create trigger trg_lock_pairings_concluded
  before update of official_winner_participant_id, official_draw on public.pairings
  for each row execute function public.trg_lock_pairings_concluded();

drop trigger if exists trg_lock_matches_concluded on public.matches;
create trigger trg_lock_matches_concluded
  before insert or update of status, winner_participant_id on public.matches
  for each row execute function public.trg_lock_matches_concluded();

drop trigger if exists trg_lock_bracket_matches_concluded on public.event_tiebreak_bracket_matches;
create trigger trg_lock_bracket_matches_concluded
  before insert or update of winner_participant_id on public.event_tiebreak_bracket_matches
  for each row execute function public.trg_lock_bracket_matches_concluded();

-- Concluir (Copas y todos contra todos con campeón ya definido). Las fases siguientes agregan los demás formatos.
create or replace function public.conclude_event(p_event_id uuid, p_champion_user_id uuid default null)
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
    -- Campeón = ganador de la final de la copa principal, si ya está resuelta.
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
    v_champion := coalesce(p_champion_user_id, v_event.champion_user_id);
    if v_champion is null then
      raise exception 'Falta el campeón: usá conclude_round_robin_by_seed.';
    end if;
    if not exists (select 1 from public.event_participants ep
                   where ep.event_id = p_event_id and ep.user_id = v_champion and ep.role = 'player') then
      raise exception 'El campeón no participa del evento.';
    end if;
  else
    raise exception 'Este formato todavía no se puede concluir por acá.';
  end if;

  update public.draft_events
  set status = 'concluded', champion_user_id = v_champion, event_ended_at = now()
  where id = p_event_id;

  return v_champion;
end;
$$;

revoke all on function public.conclude_event(uuid, uuid) from public, anon;
grant execute on function public.conclude_event(uuid, uuid) to authenticated;

commit;
