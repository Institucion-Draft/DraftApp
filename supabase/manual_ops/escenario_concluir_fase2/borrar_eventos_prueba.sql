-- Borra el evento de prueba de la fase 2 (f2a5e700-…-0001) y sus cruces/partidas. No toca usuarios ni el grupo.
begin;
do $$
declare
  c_ev uuid[] := array['f2a5e700-0000-4000-8000-000000000001']::uuid[];
begin
  delete from public.event_concluded_positions where event_id = any(c_ev);
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  delete from public.event_participants where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);
end;
$$;
commit;
