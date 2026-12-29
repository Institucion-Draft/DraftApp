-- Borra el evento viejo "Navidraft premio" del "Grupo de prueba", respetando las FK. Pegar entero y ejecutar.
-- Sólo toca eventos con ese nombre EXACTO dentro de ese workspace (no toca ningún otro evento ni usuarios). Re-corrible.
-- Orden: premios consumidos en ese evento → partidas → cruces → historial de avatares → inscriptos → evento
-- (llaves, desempates, zonas y posiciones congeladas se van en cascada con el evento).
do $$
declare
  v_ev uuid;
  v_n integer := 0;
begin
  for v_ev in
    select de.id
    from public.draft_events de
    join public.workspaces w on w.id = de.workspace_id
    where w.name = 'Grupo de prueba' and w.deleted_at is null and de.name = 'Navidraft premio'
  loop
    if to_regclass('public.navidraft_pending_rewards') is not null then
      delete from public.navidraft_pending_rewards where consumed_event_id = v_ev;
    end if;
    delete from public.matches where pairing_id in (select id from public.pairings where event_id = v_ev);
    delete from public.pairings where event_id = v_ev;
    if to_regclass('public.event_participant_avatar_history') is not null then
      delete from public.event_participant_avatar_history where event_id = v_ev;
    end if;
    delete from public.event_participants where event_id = v_ev;
    delete from public.draft_events where id = v_ev;
    v_n := v_n + 1;
  end loop;
  raise notice 'Eventos "Navidraft premio" borrados: %', v_n;
end;
$$;

select count(*) as navidraft_premio_que_quedan_esperado_0
from public.draft_events de
join public.workspaces w on w.id = de.workspace_id
where w.name = 'Grupo de prueba' and de.name = 'Navidraft premio';
