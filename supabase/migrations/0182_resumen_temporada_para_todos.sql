-- 0182_resumen_temporada_para_todos.sql
--
-- Release del "Resumen de temporada" (wrap) a todos los miembros.
--
--   * season_recap: una temporada CERRADA (closed_at no nulo) devuelve available:true SIEMPRE, sin preview. Se saca el
--     tope de c_window_days (21 días desde el cierre). Una temporada sin cerrar sigue devolviendo available:false
--     (salvo preview de la organización, igual que antes). El resto del contenido y las claves del payload no cambian
--     ('closes_at' sigue en el payload, el cliente ya no lo usa).
--   * season_recap_seen (user_id, season_id, seen_at): quién ya vio el wrap de qué temporada. Alimenta la notificación
--     (puntito violeta) del cliente, que solo aplica dentro de los 21 días posteriores al cierre.
--   * mark_season_recap_seen(p_season_id): upsert del "visto" para auth.uid(). Espejo de mark_achievements_seen (0121).
--
-- season_recap se parchea sobre su definición VIVA (pg_get_functiondef), como la 0171: así conserva los cambios de las
-- migraciones 0166-0171 sin copiar el cuerpo. Se cuenta el texto a reemplazar y, si no cuadra, aborta entera.
-- Idempotente: si el tope ya no está, no toca la función. No toca datos existentes.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
--
-- Rollback (NO CORRER salvo marcha atrás deliberada): volver a crear season_recap con el tope (re-aplicar la 0169 y
-- después la 0171) y:
--   drop function if exists public.mark_season_recap_seen(uuid);
--   drop table if exists public.season_recap_seen;

begin;

-- ===========================================================================
-- 1. Quién vio el wrap de qué temporada
-- ===========================================================================
create table if not exists public.season_recap_seen (
  user_id uuid not null references public.users(id) on delete cascade,
  season_id uuid not null references public.seasons(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (user_id, season_id)
);

alter table public.season_recap_seen enable row level security;

drop policy if exists "season_recap_seen_select_own" on public.season_recap_seen;
create policy "season_recap_seen_select_own"
  on public.season_recap_seen for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "season_recap_seen_insert_own" on public.season_recap_seen;
create policy "season_recap_seen_insert_own"
  on public.season_recap_seen for insert to authenticated
  with check (user_id = auth.uid());

revoke all on table public.season_recap_seen from public, anon;
grant select, insert on table public.season_recap_seen to authenticated;

-- ===========================================================================
-- 2. mark_season_recap_seen
-- ===========================================================================
-- Solo para miembros del workspace de la temporada. No pisa un "visto" anterior (queda la primera vez).
create or replace function public.mark_season_recap_seen(p_season_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
begin
  if auth.uid() is null then
    raise exception 'No autenticado';
  end if;

  select workspace_id into v_ws from public.seasons where id = p_season_id;
  if v_ws is null or not public.is_workspace_member(v_ws) then
    raise exception 'Sin permiso';
  end if;

  insert into public.season_recap_seen (user_id, season_id)
  values (auth.uid(), p_season_id)
  on conflict (user_id, season_id) do nothing;
end;
$$;

revoke execute on function public.mark_season_recap_seen(uuid) from public, anon;
grant execute on function public.mark_season_recap_seen(uuid) to authenticated;

-- ===========================================================================
-- 3. season_recap: disponible siempre para una temporada cerrada
-- ===========================================================================
do $mig$
declare
  -- Dos usos del tope: el chequeo de disponibilidad y la marca 'preview' del payload (una temporada cerrada ya no
  -- es "vista previa" por pasarse de la ventana: solo lo es la que todavía no cerró).
  c_old_gate constant text := 'if not v_preview and (v_closed_at is null or now() >= v_closes_at) then';
  c_new_gate constant text := 'if not v_preview and v_closed_at is null then';
  c_old_flag constant text := '''preview'', v_preview and (v_closed_at is null or now() >= v_closes_at),';
  c_new_flag constant text := '''preview'', v_preview and v_closed_at is null,';
  v_def text;
  v_gate integer;
  v_flag integer;
begin
  v_def := pg_get_functiondef('public.season_recap(uuid,boolean)'::regprocedure);
  v_gate := (length(v_def) - length(replace(v_def, c_old_gate, ''))) / length(c_old_gate);
  v_flag := (length(v_def) - length(replace(v_def, c_old_flag, ''))) / length(c_old_flag);
  if v_gate = 0 and v_flag = 0 and position(c_new_gate in v_def) > 0 then
    raise notice '0182: season_recap ya no tiene el tope de 21 días; sin cambios.';
    return;
  end if;
  if v_gate <> 1 or v_flag <> 1 then
    raise exception '0182: season_recap tiene % chequeo(s) de ventana y % marca(s) de preview reconocidos y se esperaba 1 de cada uno.', v_gate, v_flag;
  end if;
  execute replace(replace(v_def, c_old_gate, c_new_gate), c_old_flag, c_new_flag);
end;
$mig$;

-- ===========================================================================
-- 4. Verificación
-- ===========================================================================
do $$
begin
  if pg_get_functiondef('public.season_recap(uuid,boolean)'::regprocedure) ~ 'now\(\) >= v_closes_at' then
    raise exception '0182: season_recap sigue con el tope de 21 días. Migración abortada, nada quedó aplicado.';
  end if;
  if to_regclass('public.season_recap_seen') is null then
    raise exception '0182: falta season_recap_seen. Migración abortada, nada quedó aplicado.';
  end if;
end;
$$;

commit;
