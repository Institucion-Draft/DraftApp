-- 0180: Navidraft, fase 4. Estado de los regalos de un evento para mostrar al lado del nombre de cada participante (cerrado/abierto).
--
--   get_event_navidraft_gifts(p_event_id): una fila por persona cuyo regalo fue otorgado POR ESE evento, con solo `user_id` y `opened`
--   (true si ya lo abrió). NO devuelve la recompensa, ni fechas, ni ids del regalo, ni el premio pendiente: lo que se ve de los demás es
--   únicamente si el regalo está abierto o cerrado. Un regalo vencido sin abrir sigue figurando como cerrado.
--   * Solo para miembros del workspace del evento (is_workspace_member, SECURITY DEFINER, auth.uid()); cualquier otro recibe vacío.
--   * Solo authenticated (anon sin acceso). No toca tablas: las tablas de la 0179 siguen sin acceso directo desde el cliente.
--   * Con 2HG el regalo es por persona: el cliente cruza user_id con el miembro A y el B de cada equipo.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor (requiere la 0179). Idempotente.
-- Rollback: drop function if exists public.get_event_navidraft_gifts(uuid);

begin;

create or replace function public.get_event_navidraft_gifts(p_event_id uuid)
returns table (user_id uuid, opened boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ws uuid;
begin
  if v_uid is null then
    return;
  end if;
  select de.workspace_id into v_ws from public.draft_events de where de.id = p_event_id;
  if v_ws is null or not public.is_workspace_member(v_ws) then
    return;
  end if;
  return query
  select g.user_id, (g.opened_at is not null)
  from public.navidraft_gifts g
  where g.granted_event_id = p_event_id
  order by g.user_id;
end;
$$;

revoke all on function public.get_event_navidraft_gifts(uuid) from public, anon;
grant execute on function public.get_event_navidraft_gifts(uuid) to authenticated;

do $verify$
begin
  if not has_function_privilege('authenticated', 'public.get_event_navidraft_gifts(uuid)', 'execute')
     or has_function_privilege('anon', 'public.get_event_navidraft_gifts(uuid)', 'execute') then
    raise exception '0180: permisos de get_event_navidraft_gifts incorrectos';
  end if;
end;
$verify$;

commit;
