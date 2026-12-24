-- 0179: Navidraft, fase 3. Backend del regalo (otorgamiento, expiración, apertura y premio pendiente). NO toca la inscripción: el premio
-- todavía no se consume (eso es la fase 5) ni hay interfaz (fase 4).
--
-- REGALO (navidraft_gifts)
--   * UNO por persona por año (unique(user_id, year)); NO por evento. El año es el de la fecha efectiva del evento en Buenos Aires.
--   * Se otorga cuando un evento OFICIAL navideño (is_navidraft_event, 0178: ventana 20-30/12 sobre coalesce(draft_started_at,
--     scheduled_for)) pasa draft_ended_at de nulo a no nulo. Los eventos sandbox NO lo otorgan.
--   * Lo recibe CADA persona que juega el evento y todavía no tiene regalo ese año: user_id y, en 2HG, también member_b_user_id (cada
--     uno cobra el suyo). Quien se fue del evento (left_event_at) o no es jugador no lo recibe. El primer evento navideño en que participa
--     una persona es el que se lo da; los siguientes del mismo año no (on conflict do nothing: idempotente y a prueba de carreras).
--   * granted_at = draft_ended_at; expires_at = granted_at + 24 h. Vencido sin abrir no genera nada (no hace falta barrido).
--   * Espejo de rollback (como special_unlock_release_for_event, 0157): si draft_ended_at vuelve a nulo (el cliente lo hace cuando falla
--     generar los cruces) se retira lo otorgado por ESE evento: el regalo y su premio pendiente sin consumir. Un premio ya CONSUMIDO no se
--     toca (la fase 5 lo marca). Si el draft vuelve a terminar, se otorga de nuevo con la fecha nueva.
--   * Cualquier error del trigger se registra con achievement_log_error (código 'navidraft_gift') y NUNCA frena el cierre del draft.
--
-- ABRIR (navidraft_open_gift)
--   * Solo el dueño, solo una vez, solo antes de expires_at. Sortea UNA recompensa (33,33 % cada una, excluyentes) EN ESE MOMENTO:
--     'shiny50' | 'pick_pokemon' | 'pick_festive'. Marca opened_at + revealed_reward y crea la fila de navidraft_pending_rewards.
--   * No hay chequeo previo de "premio pendiente sin consumir": ese estado no puede darse (recibir un regalo nuevo exige inscribirse a un
--     evento, la inscripción consume el pendiente, y hay tope de un regalo por año). Como última defensa a nivel DB, el índice único parcial
--     navidraft_pending_one_open_idx rechazaría una 2.ª pending sin consumir por (persona, grupo): abrir fallaría entero (sin dejar nada a medias).
--   * Si el evento que otorgó el regalo ya no existe (granted_event_id nulo) no se puede abrir (no hay grupo al que atar el premio).
--
-- PREMIO PENDIENTE (navidraft_pending_rewards)
--   * Una fila sin consumir por (persona, grupo): índice único parcial. offered_avatar_ids / chosen_avatar_id / consumed_* los llena la
--     fase 5 al inscribirse; acá quedan vacíos.
--
-- ACCESO: patrón de season_special_unlocks (0157): ambas tablas con RLS y SIN políticas, REVOKE explícito; el cliente solo usa
--   get_my_navidraft_gifts(), ack_navidraft_gift_seen(uuid), navidraft_open_gift(uuid) y get_my_navidraft_pending_rewards()
--   (SECURITY DEFINER, auth.uid(), solo authenticated). Los triggers y la liberación no son ejecutables por el cliente.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor y ejecutar (requiere 0178). Idempotente. El bloque de verificación del final
-- prueba permisos y restricciones y deshace todo si algo falla.
--
-- Rollback (NO CORRER salvo volver atrás; borra los regalos y premios):
--   drop trigger if exists navidraft_gift_on_draft_end on public.draft_events;
--   drop function if exists public.navidraft_gift_on_draft_end();
--   drop function if exists public.navidraft_gift_release_for_event(uuid);
--   drop function if exists public.navidraft_gift_grant_for_event(uuid);
--   drop function if exists public.navidraft_open_gift(uuid);
--   drop function if exists public.ack_navidraft_gift_seen(uuid);
--   drop function if exists public.get_my_navidraft_gifts();
--   drop function if exists public.get_my_navidraft_pending_rewards();
--   drop function if exists public.navidraft_gift_year(timestamptz);
--   drop table if exists public.navidraft_pending_rewards;   -- (backup antes)
--   drop table if exists public.navidraft_gifts;             -- (backup antes)

begin;

-- ===========================================================================
-- 1. Tablas
-- ===========================================================================
create table if not exists public.navidraft_gifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  year integer not null,
  granted_event_id uuid references public.draft_events(id) on delete set null,
  granted_at timestamptz not null,
  expires_at timestamptz not null,
  seen_at timestamptz,
  opened_at timestamptz,
  revealed_reward text,
  created_at timestamptz not null default now(),
  constraint navidraft_gifts_user_year_unique unique (user_id, year),
  constraint navidraft_gifts_reward_check check (revealed_reward is null or revealed_reward in ('shiny50', 'pick_pokemon', 'pick_festive')),
  constraint navidraft_gifts_open_consistency check ((opened_at is null) = (revealed_reward is null)),
  constraint navidraft_gifts_expiry_check check (expires_at > granted_at)
);

create index if not exists navidraft_gifts_event_idx on public.navidraft_gifts (granted_event_id);

create table if not exists public.navidraft_pending_rewards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  gift_year integer not null,
  granted_event_id uuid references public.draft_events(id) on delete set null,
  reward_kind text not null,
  offered_avatar_ids uuid[] not null default '{}',
  chosen_avatar_id uuid references public.default_avatars(id) on delete set null,
  consumed_event_id uuid references public.draft_events(id) on delete set null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint navidraft_pending_kind_check check (reward_kind in ('shiny50', 'pick_pokemon', 'pick_festive'))
);

-- No acumula: una sola sin consumir por persona y grupo.
create unique index if not exists navidraft_pending_one_open_idx
  on public.navidraft_pending_rewards (user_id, workspace_id) where consumed_at is null;
create index if not exists navidraft_pending_event_idx on public.navidraft_pending_rewards (granted_event_id);

alter table public.navidraft_gifts enable row level security;
alter table public.navidraft_pending_rewards enable row level security;
-- Sin políticas: nadie del cliente lee ni escribe; solo funciones SECURITY DEFINER.
revoke all on table public.navidraft_gifts from public, anon, authenticated;
revoke all on table public.navidraft_pending_rewards from public, anon, authenticated;

comment on table public.navidraft_gifts is
  'Regalo de Navidraft (0179): uno por persona por año. Sin acceso directo desde el cliente.';
comment on table public.navidraft_pending_rewards is
  'Premio sorteado al abrir el regalo de Navidraft, pendiente de usar en una inscripción (0179; el consumo es de la fase 5). Sin acceso directo desde el cliente.';

-- ===========================================================================
-- 2. Año del regalo y otorgamiento
-- ===========================================================================
create or replace function public.navidraft_gift_year(p_ts timestamptz)
returns integer
language sql
immutable
as $$
  select extract(year from (p_ts at time zone 'America/Argentina/Buenos_Aires'))::integer
$$;

-- Otorga el regalo de un evento a quienes todavía no lo tienen ese año. Devuelve cuántos regalos nuevos creó.
create or replace function public.navidraft_gift_grant_for_event(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ended timestamptz;
  v_eff timestamptz;
  v_year integer;
  v_n integer;
begin
  if not public.is_navidraft_event(p_event_id) then
    return 0; -- no navideño o sandbox
  end if;
  select de.draft_ended_at, coalesce(de.draft_started_at, de.scheduled_for)
  into v_ended, v_eff
  from public.draft_events de
  where de.id = p_event_id;
  if v_ended is null then
    return 0;
  end if;
  v_year := public.navidraft_gift_year(v_eff);

  insert into public.navidraft_gifts (user_id, year, granted_event_id, granted_at, expires_at)
  select p.uid, v_year, p_event_id, v_ended, v_ended + interval '24 hours'
  from (
    select ep.user_id as uid
    from public.event_participants ep
    where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null
    union
    select ep.member_b_user_id
    from public.event_participants ep
    where ep.event_id = p_event_id and ep.role = 'player' and ep.left_event_at is null and ep.member_b_user_id is not null
  ) p
  where p.uid is not null
  on conflict (user_id, year) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Espejo de rollback: retira lo otorgado por el evento (regalo y premio pendiente sin consumir). Lo ya consumido no se toca.
create or replace function public.navidraft_gift_release_for_event(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  delete from public.navidraft_pending_rewards r
  where r.granted_event_id = p_event_id and r.consumed_at is null;

  delete from public.navidraft_gifts g
  where g.granted_event_id = p_event_id
    and not exists (
      select 1 from public.navidraft_pending_rewards r
      where r.user_id = g.user_id and r.gift_year = g.year and r.granted_event_id = p_event_id and r.consumed_at is not null
    );
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.navidraft_gift_on_draft_end()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if old.draft_ended_at is null and new.draft_ended_at is not null then
      perform public.navidraft_gift_grant_for_event(new.id);
    elsif old.draft_ended_at is not null and new.draft_ended_at is null then
      perform public.navidraft_gift_release_for_event(new.id);
    end if;
  exception when others then
    perform public.achievement_log_error(new.id, 'navidraft_gift', sqlstate, sqlerrm);
  end;
  return new;
end;
$$;

drop trigger if exists navidraft_gift_on_draft_end on public.draft_events;
create trigger navidraft_gift_on_draft_end
  after update of draft_ended_at on public.draft_events
  for each row execute function public.navidraft_gift_on_draft_end();

-- ===========================================================================
-- 3. RPCs del cliente
-- ===========================================================================
-- Mis regalos (vigentes, vencidos o abiertos): el cliente decide qué mostrar. `expired` lo calcula el servidor con su reloj.
create or replace function public.get_my_navidraft_gifts()
returns table (
  id uuid, year integer, granted_event_id uuid, granted_at timestamptz, expires_at timestamptz,
  seen_at timestamptz, opened_at timestamptz, revealed_reward text, expired boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  return query
  select g.id, g.year, g.granted_event_id, g.granted_at, g.expires_at, g.seen_at, g.opened_at, g.revealed_reward,
         (g.opened_at is null and now() >= g.expires_at)
  from public.navidraft_gifts g
  where g.user_id = v_uid
  order by g.granted_at desc, g.id;
end;
$$;

-- Marca como visto el aviso "Feliz Navidraft" de MI regalo. true si marcó; false si no es mío, no existe o ya estaba visto.
create or replace function public.ack_navidraft_gift_seen(p_gift_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows integer;
begin
  if v_uid is null then
    return false;
  end if;
  update public.navidraft_gifts
  set seen_at = now()
  where id = p_gift_id and user_id = v_uid and seen_at is null;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- Abre mi regalo y sortea la recompensa (1 de 3, 33,33 % c/u). Devuelve el tipo sorteado.
create or replace function public.navidraft_open_gift(p_gift_id uuid)
returns table (reward_kind text, opened_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_g public.navidraft_gifts%rowtype;
  v_ws uuid;
  v_r double precision;
  v_kind text;
  v_now timestamptz := now();
begin
  if v_uid is null then
    raise exception 'navidraft_not_authenticated' using errcode = '28000';
  end if;

  select * into v_g from public.navidraft_gifts where id = p_gift_id and user_id = v_uid for update;
  if not found then
    raise exception 'navidraft_gift_not_found' using errcode = 'P0002';
  end if;
  if v_g.opened_at is not null then
    raise exception 'navidraft_gift_already_opened' using errcode = 'P0001';
  end if;
  if v_now >= v_g.expires_at then
    raise exception 'navidraft_gift_expired' using errcode = 'P0001';
  end if;
  if v_g.granted_event_id is null then
    raise exception 'navidraft_gift_without_event' using errcode = 'P0001';
  end if;

  select de.workspace_id into v_ws from public.draft_events de where de.id = v_g.granted_event_id;
  if v_ws is null then
    raise exception 'navidraft_gift_without_event' using errcode = 'P0001';
  end if;

  v_r := random();
  v_kind := case when v_r < 1.0 / 3 then 'shiny50' when v_r < 2.0 / 3 then 'pick_pokemon' else 'pick_festive' end;

  insert into public.navidraft_pending_rewards (user_id, workspace_id, gift_year, granted_event_id, reward_kind)
  values (v_uid, v_ws, v_g.year, v_g.granted_event_id, v_kind);

  update public.navidraft_gifts g set opened_at = v_now, revealed_reward = v_kind where g.id = v_g.id;

  return query select v_kind, v_now;
end;
$$;

-- Mis premios pendientes sin consumir.
create or replace function public.get_my_navidraft_pending_rewards()
returns table (
  id uuid, workspace_id uuid, gift_year integer, granted_event_id uuid, reward_kind text,
  offered_avatar_ids uuid[], chosen_avatar_id uuid
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  return query
  select r.id, r.workspace_id, r.gift_year, r.granted_event_id, r.reward_kind, r.offered_avatar_ids, r.chosen_avatar_id
  from public.navidraft_pending_rewards r
  where r.user_id = v_uid and r.consumed_at is null
  order by r.created_at, r.id;
end;
$$;

-- ===========================================================================
-- 4. Permisos
-- ===========================================================================
revoke all on function public.navidraft_gift_year(timestamptz) from public, anon;
grant execute on function public.navidraft_gift_year(timestamptz) to authenticated;

revoke all on function public.navidraft_gift_grant_for_event(uuid) from public, anon, authenticated;
revoke all on function public.navidraft_gift_release_for_event(uuid) from public, anon, authenticated;
revoke all on function public.navidraft_gift_on_draft_end() from public, anon, authenticated;

revoke all on function public.get_my_navidraft_gifts() from public, anon;
revoke all on function public.ack_navidraft_gift_seen(uuid) from public, anon;
revoke all on function public.navidraft_open_gift(uuid) from public, anon;
revoke all on function public.get_my_navidraft_pending_rewards() from public, anon;
grant execute on function public.get_my_navidraft_gifts() to authenticated;
grant execute on function public.ack_navidraft_gift_seen(uuid) to authenticated;
grant execute on function public.navidraft_open_gift(uuid) to authenticated;
grant execute on function public.get_my_navidraft_pending_rewards() to authenticated;

-- ===========================================================================
-- 5. Verificación
-- ===========================================================================
do $verify$
begin
  if not exists (select 1 from pg_class c where c.oid = 'public.navidraft_gifts'::regclass and c.relrowsecurity)
     or not exists (select 1 from pg_class c where c.oid = 'public.navidraft_pending_rewards'::regclass and c.relrowsecurity) then
    raise exception '0179: tablas sin RLS';
  end if;
  if has_table_privilege('anon', 'public.navidraft_gifts', 'select') or has_table_privilege('authenticated', 'public.navidraft_gifts', 'select')
     or has_table_privilege('authenticated', 'public.navidraft_gifts', 'insert') or has_table_privilege('authenticated', 'public.navidraft_gifts', 'update')
     or has_table_privilege('anon', 'public.navidraft_pending_rewards', 'select') or has_table_privilege('authenticated', 'public.navidraft_pending_rewards', 'select')
     or has_table_privilege('authenticated', 'public.navidraft_pending_rewards', 'insert') or has_table_privilege('authenticated', 'public.navidraft_pending_rewards', 'update') then
    raise exception '0179: tablas accesibles por anon/authenticated';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('navidraft_gifts', 'navidraft_pending_rewards')) then
    raise exception '0179: no debe haber políticas';
  end if;
  if not has_function_privilege('authenticated', 'public.navidraft_open_gift(uuid)', 'execute')
     or has_function_privilege('anon', 'public.navidraft_open_gift(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.navidraft_gift_grant_for_event(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.navidraft_gift_release_for_event(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.navidraft_gift_on_draft_end()', 'execute') then
    raise exception '0179: permisos de funciones incorrectos';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.draft_events'::regclass and tgname = 'navidraft_gift_on_draft_end' and not tgisinternal) then
    raise exception '0179: falta el trigger navidraft_gift_on_draft_end';
  end if;
  if public.navidraft_gift_year('2026-12-31 02:00:00+00'::timestamptz) <> 2026
     or public.navidraft_gift_year('2027-01-01 02:00:00+00'::timestamptz) <> 2026
     or public.navidraft_gift_year('2027-01-01 03:00:00+00'::timestamptz) <> 2027 then
    raise exception '0179: navidraft_gift_year no respeta America/Argentina/Buenos_Aires';
  end if;
end;
$verify$;

commit;
