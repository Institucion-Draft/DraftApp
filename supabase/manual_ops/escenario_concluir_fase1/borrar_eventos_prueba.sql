-- Fase 1 (concluir/congelar/candado) — BORRA los 2 eventos de prueba (ids fijos) del "Grupo de prueba". Pegar entero y ejecutar.
-- No toca usuarios ni ningún otro evento. Se puede correr aunque no existan.
do $$
declare
  c_ev uuid[] := array['f1a5e700-0000-4000-8000-000000000001', 'f1a5e700-0000-4000-8000-000000000002']::uuid[];
begin
  -- Las partidas y los cruces se sacan antes que los inscriptos (las partidas referencian al ganador).
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);   -- se llevan inscriptos, zonas, llaves y posiciones congeladas
end;
$$;

select count(*) as eventos_que_quedan_esperado_0 from public.draft_events
where id in ('f1a5e700-0000-4000-8000-000000000001', 'f1a5e700-0000-4000-8000-000000000002');
