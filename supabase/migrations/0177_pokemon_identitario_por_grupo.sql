-- 0177: Pokémon identitario POR GRUPO (workspace), en lugar del Pokémon "de cuenta" global.
--
-- QUÉ HACE
--   1. Tabla nueva workspace_member_avatars: un Pokémon FIJO por (grupo, jugador), con is_shiny y la "vuelta" (cycle) en que se sorteó.
--      Unicidad por (workspace_id, cycle, default_avatar_id): dentro de una vuelta no se repite ningún Pokémon del grupo.
--   2. Sorteo al unirse: trigger AFTER INSERT en workspace_members (cubre las 3 rutas de alta: creación del grupo, aprobación de solicitud
--      y redeem_invite_code). Pool = igual que el "de cuenta" de 0142: activos, Gen 1-2, y de Unown solo la forma 'a'. Sin Gen 3.
--      Shiny: solo la probabilidad base (shiny_chance_basal_pct, 0146), sin aumento por cumpleaños.
--   3. Reinicio al agotarse el pool: cuando en la vuelta actual ya no queda ningún Pokémon libre, el siguiente miembro abre la vuelta
--      siguiente, donde todos vuelven a estar disponibles (puede repetir uno de una vuelta anterior; dentro de la nueva sigue siendo único).
--   4. El miembro que se va CONSERVA su fila (y su Pokémon sigue "tomado"); si vuelve, recupera el mismo. La tabla no depende de workspace_members.
--   5. Backfill de los miembros actuales en dos pasadas: (a) cada uno HEREDA su users.default_avatar_id (sin shiny); si dos del mismo grupo
--      tienen el mismo, se queda el de menor workspace_members.joined_at (desempate por user_id); (b) los que perdieron la colisión, los que no
--      tenían Pokémon de cuenta y cualquiera sin fila se sortean entre los libres, en orden de joined_at. Idempotente.
--   6. handle_new_user deja de asignar un Pokémon de cuenta: users.default_avatar_id queda null en las cuentas nuevas.
--      La columna users.default_avatar_id NO se borra (es la fuente del backfill y el respaldo); se borrará en una migración posterior.
--   7. ensure_workspace_member_avatars(workspace_id | null): reparación idempotente (da Pokémon a los miembros sin fila). Interna.
--
-- NO TOCA: el Pokémon rotado por evento (assign_rotated_avatar, 0157), el historial de avatares, ni la recompensa de la partida 420.
--
-- REEMPLAZA UNA FUNCIÓN EXISTENTE (respaldarla antes):
--   handle_new_user   [0142 sección 7]  ->  b7c7304d9f7337aa57f982f5c74d5c49  (2013 caracteres con LF; con CRLF: 6c0f15782a5023c1cffe0a5c561aefc5, 2087)
--   Respaldo:   select pg_get_functiondef('public.handle_new_user()'::regprocedure);   -- guardar el resultado
--   Comparar:   select md5(prosrc), length(prosrc) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'handle_new_user';
--   NO reemplaza ninguna vista. Objetos nuevos: tabla workspace_member_avatars; funciones workspace_avatar_pool, assign_workspace_avatar,
--   workspace_members_assign_avatar, ensure_workspace_member_avatars; trigger workspace_members_assign_avatar (workspace_members).
--
-- ANTES DE APLICAR
--   1. CONFIRMAR EL CONTEO REAL DEL POOL (Gen 1-2) EN PRODUCCIÓN (se esperan unos 251):
--        select count(*) as pool from public.default_avatars
--        where is_active and coalesce(generation, 1) <= 2 and (unown_form is null or unown_form = 'a');
--      Si hay grupos con más miembros que el pool, el backfill abre vueltas siguientes (es lo previsto).
--   2. Correr la vista previa del backfill: supabase/manual_ops/pokemon_por_grupo_vista_previa/vista_previa_backfill.sql (solo lee).
--   3. Aplicar ESTA migración antes de publicar la app nueva. Con la app vieja, las cuentas nuevas (sin Pokémon de cuenta) se ven con la
--      inicial en los 4 lugares que mostraban el Pokémon de cuenta; con la app nueva y sin migración, esos avatares también muestran la inicial.
--
-- CÓMO APLICAR: pegar el archivo completo en el SQL Editor de Supabase y ejecutar. Se puede correr más de una vez (idempotente). El bloque
-- de verificación del final falla (y deshace todo) si queda algún miembro sin Pokémon pudiendo haberlo, o si el backfill no respeta la herencia.
--
-- ROLLBACK (NO CORRER salvo que se quiera volver atrás; borra la identidad por grupo, que no se puede reconstruir si ya hay altas nuevas):
--   begin;
--   drop trigger if exists workspace_members_assign_avatar on public.workspace_members;
--   drop function if exists public.workspace_members_assign_avatar();
--   drop function if exists public.ensure_workspace_member_avatars(uuid);
--   drop function if exists public.assign_workspace_avatar(uuid, uuid);
--   drop function if exists public.workspace_avatar_pool();
--   drop table if exists public.workspace_member_avatars;
--   -- y volver handle_new_user a la versión de 0142: ejecutar la sección 7 de 0142_gen3_unown.sql
--   -- (las cuentas creadas mientras tanto quedaron con default_avatar_id null: sortearles uno con
--   --  update public.users set default_avatar_id = (select id from public.default_avatars where is_active
--   --  and coalesce(generation,1) <= 2 and (unown_form is null or unown_form = 'a') order by random() limit 1) where default_avatar_id is null;)
--   commit;

begin;

-- ===========================================================================
-- 1. Tabla
-- ===========================================================================
create table if not exists public.workspace_member_avatars (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  default_avatar_id uuid not null references public.default_avatars(id),
  is_shiny boolean not null default false,
  cycle integer not null default 1 check (cycle >= 1),
  assigned_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  constraint workspace_member_avatars_unique_per_cycle unique (workspace_id, cycle, default_avatar_id)
);

create index if not exists idx_workspace_member_avatars_user on public.workspace_member_avatars (user_id);

comment on table public.workspace_member_avatars is
  'Pokémon identitario fijo por (grupo, jugador) (0177). cycle = vuelta del sorteo: único por (grupo, vuelta, Pokémon). Sin escritura desde el cliente.';

alter table public.workspace_member_avatars enable row level security;

drop policy if exists "workspace_member_avatars_select_members" on public.workspace_member_avatars;
create policy "workspace_member_avatars_select_members"
  on public.workspace_member_avatars for select to authenticated
  using (public.is_workspace_member(workspace_id));

-- Solo lectura para miembros; toda escritura pasa por funciones security definer.
revoke all on table public.workspace_member_avatars from public, anon, authenticated;
grant select on table public.workspace_member_avatars to authenticated;

-- ===========================================================================
-- 2. Pool y sorteo
-- ===========================================================================
-- Mismo pool que el Pokémon "de cuenta" de 0142: activos, Gen 1-2, y de Unown solo la forma 'a'.
create or replace function public.workspace_avatar_pool()
returns setof uuid
language sql
stable
as $$
  select da.id
  from public.default_avatars da
  where da.is_active = true
    and coalesce(da.generation, 1) <= 2
    and (da.unown_form is null or da.unown_form = 'a')
$$;

-- Sortea el Pokémon de un miembro en un grupo. Idempotente: si ya tiene fila no hace nada. Devuelve true si creó la fila.
create or replace function public.assign_workspace_avatar(p_workspace_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cycle integer;
  v_pick uuid;
  v_shiny boolean;
  v_rows integer;
begin
  if p_workspace_id is null or p_user_id is null then
    return false;
  end if;

  -- Un solo sorteo por grupo a la vez: dos altas simultáneas no reciben el mismo Pokémon. El lock vive hasta el fin de la transacción.
  perform pg_advisory_xact_lock(hashtext('workspace_member_avatar'), hashtext(p_workspace_id::text));

  if exists (
    select 1 from public.workspace_member_avatars a
    where a.workspace_id = p_workspace_id and a.user_id = p_user_id
  ) then
    return false;
  end if;

  select coalesce(max(a.cycle), 1) into v_cycle
  from public.workspace_member_avatars a
  where a.workspace_id = p_workspace_id;

  select p.id into v_pick
  from public.workspace_avatar_pool() as p(id)
  where not exists (
    select 1 from public.workspace_member_avatars t
    where t.workspace_id = p_workspace_id and t.cycle = v_cycle and t.default_avatar_id = p.id
  )
  order by random()
  limit 1;

  if v_pick is null then
    -- Pool agotado en la vuelta actual: vuelta nueva, todos disponibles.
    v_cycle := v_cycle + 1;
    select p.id into v_pick
    from public.workspace_avatar_pool() as p(id)
    order by random()
    limit 1;
  end if;

  if v_pick is null then
    return false; -- pool vacío: el miembro queda sin Pokémon (se ve la inicial) hasta que haya pool y se corra la reparación
  end if;

  v_shiny := random() < public.shiny_chance_basal_pct() / 100.0;

  insert into public.workspace_member_avatars (workspace_id, user_id, default_avatar_id, is_shiny, cycle)
  values (p_workspace_id, p_user_id, v_pick, v_shiny, v_cycle)
  on conflict (workspace_id, user_id) do nothing;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- Trigger de alta: nunca bloquea el alta del miembro. Un fallo se registra (achievement_eval_errors) y lo repara ensure_workspace_member_avatars.
create or replace function public.workspace_members_assign_avatar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.assign_workspace_avatar(new.workspace_id, new.user_id);
  exception when others then
    perform public.achievement_log_error(null, 'workspace_avatar', sqlstate, sqlerrm);
  end;
  return null;
end;
$$;

-- Reparación: da Pokémon a los miembros sin fila, en orden de joined_at. p_workspace_id null = todos los grupos. Devuelve cuántos asignó.
create or replace function public.ensure_workspace_member_avatars(p_workspace_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_total integer := 0;
begin
  for r in
    select wm.workspace_id, wm.user_id
    from public.workspace_members wm
    where (p_workspace_id is null or wm.workspace_id = p_workspace_id)
      and not exists (
        select 1 from public.workspace_member_avatars a
        where a.workspace_id = wm.workspace_id and a.user_id = wm.user_id
      )
    order by wm.workspace_id, wm.joined_at, wm.user_id
  loop
    if public.assign_workspace_avatar(r.workspace_id, r.user_id) then
      v_total := v_total + 1;
    end if;
  end loop;
  return v_total;
end;
$$;

drop trigger if exists workspace_members_assign_avatar on public.workspace_members;
create trigger workspace_members_assign_avatar
  after insert on public.workspace_members
  for each row execute function public.workspace_members_assign_avatar();

revoke all on function public.workspace_avatar_pool() from public, anon, authenticated;
revoke all on function public.assign_workspace_avatar(uuid, uuid) from public, anon, authenticated;
revoke all on function public.workspace_members_assign_avatar() from public, anon, authenticated;
revoke all on function public.ensure_workspace_member_avatars(uuid) from public, anon, authenticated;

-- ===========================================================================
-- 3. Backfill (dos pasadas)
-- ===========================================================================
-- Pasada 1 - herencia: cada miembro conserva su Pokémon de cuenta actual (sin shiny, vuelta 1). Ante un duplicado dentro del grupo gana
-- el de menor joined_at (desempate por user_id). Se hereda aunque el Pokémon ya no esté activo: no se le cambia a nadie.
insert into public.workspace_member_avatars (workspace_id, user_id, default_avatar_id, is_shiny, cycle)
select distinct on (wm.workspace_id, u.default_avatar_id)
       wm.workspace_id, wm.user_id, u.default_avatar_id, false, 1
from public.workspace_members wm
join public.users u on u.id = wm.user_id
where u.default_avatar_id is not null
  and not exists (
    select 1 from public.workspace_member_avatars a
    where a.workspace_id = wm.workspace_id and a.user_id = wm.user_id
  )
order by wm.workspace_id, u.default_avatar_id, wm.joined_at, wm.user_id
on conflict do nothing;

-- Pasada 2 - re-sorteo: los perdedores de una colisión, los sin Pokémon de cuenta y cualquiera sin fila, entre los libres (abre vueltas si hace falta).
select public.ensure_workspace_member_avatars(null);

-- ===========================================================================
-- 4. handle_new_user: ya no asigna Pokémon de cuenta (cuerpo de 0142 sin el sorteo; default_avatar_id queda null)
-- ===========================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
as $function$

declare
  generated_username text;
  meta_display text;
  email_local text;
  chosen_display text;
  meta_gender text;
  chosen_gender text;
  meta_birth_date date;
begin
  -- 0177: el Pokémon identitario nace al unirse a un grupo (workspace_member_avatars). Acá no se asigna ninguno.

  generated_username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 12);

  meta_display := nullif(
    trim(
      coalesce(
        new.raw_user_meta_data->>'display_name',
        new.raw_user_meta_data->>'full_name',
        ''
      )
    ),
    ''
  );
  if meta_display is not null then
    chosen_display := meta_display;
  elsif new.email is not null and position('@' in new.email) > 1 then
    email_local := trim(split_part(new.email, '@', 1));
    if length(email_local) > 0 then
      chosen_display := email_local;
    else
      chosen_display := generated_username;
    end if;
  else
    chosen_display := generated_username;
  end if;

  -- Resolver gender desde metadata, validar que sea uno de los valores permitidos
  meta_gender := nullif(trim(coalesce(new.raw_user_meta_data->>'gender', '')), '');
  if meta_gender in ('male', 'female', 'other', 'prefer_not_to_say') then
    chosen_gender := meta_gender;
  else
    chosen_gender := 'prefer_not_to_say';
  end if;

  -- Resolver birth_date desde metadata
  begin
    meta_birth_date := (new.raw_user_meta_data->>'birth_date')::date;
  exception when others then
    meta_birth_date := null;
  end;

  insert into public.users (id, username, display_name, gender, birth_date)
  values (
    new.id,
    generated_username,
    chosen_display,
    chosen_gender,
    meta_birth_date
  );

  return new;
end;
$function$;

-- ===========================================================================
-- 5. Verificación
-- ===========================================================================
do $verify$
declare
  v_pool integer;
  v_members integer;
  v_filas integer;
  v_sin_fila integer;
  v_heredados integer;
  v_resorteados integer;
  v_vueltas integer;
begin
  select count(*) into v_pool from public.workspace_avatar_pool();
  select count(*) into v_members from public.workspace_members;
  select count(*) into v_filas from public.workspace_member_avatars;

  select count(*) into v_sin_fila
  from public.workspace_members wm
  where not exists (
    select 1 from public.workspace_member_avatars a where a.workspace_id = wm.workspace_id and a.user_id = wm.user_id
  );
  if v_pool > 0 and v_sin_fila > 0 then
    raise exception '0177: % miembro(s) quedaron sin Pokémon de grupo con el pool disponible (%)', v_sin_fila, v_pool;
  end if;

  -- Herencia: nadie con Pokémon de cuenta único en su grupo lo perdió.
  select count(*) into v_heredados
  from public.workspace_member_avatars a
  join public.users u on u.id = a.user_id
  where a.default_avatar_id = u.default_avatar_id;

  select count(*) into v_resorteados
  from public.workspace_member_avatars a
  join public.users u on u.id = a.user_id
  where u.default_avatar_id is not null and a.default_avatar_id <> u.default_avatar_id;

  if exists (
    select 1
    from public.workspace_members wm
    join public.users u on u.id = wm.user_id
    join public.workspace_member_avatars a on a.workspace_id = wm.workspace_id and a.user_id = wm.user_id
    where u.default_avatar_id is not null
      and a.default_avatar_id <> u.default_avatar_id
      and a.assigned_at >= now()  -- solo las filas de esta corrida (los que se unieron después sortean sin herencia)
      and not exists (
        -- solo es válido re-sortear a quien perdió una colisión: otro miembro del grupo con el mismo Pokémon de cuenta y menor joined_at
        select 1
        from public.workspace_members wm2
        join public.users u2 on u2.id = wm2.user_id
        where wm2.workspace_id = wm.workspace_id
          and u2.default_avatar_id = u.default_avatar_id
          and wm2.user_id <> wm.user_id
          and (wm2.joined_at, wm2.user_id) < (wm.joined_at, wm.user_id)
      )
  ) then
    raise exception '0177: se le cambió el Pokémon a alguien que no perdió ninguna colisión';
  end if;

  select count(*) into v_vueltas from (select 1 from public.workspace_member_avatars where cycle > 1 group by workspace_id) x;

  raise notice '0177: pool=% | miembros=% | filas=% | sin fila=% | heredaron su Pokémon=% | re-sorteados por colisión=% | grupos con más de una vuelta=%',
    v_pool, v_members, v_filas, v_sin_fila, v_heredados, v_resorteados, v_vueltas;
end;
$verify$;

commit;
