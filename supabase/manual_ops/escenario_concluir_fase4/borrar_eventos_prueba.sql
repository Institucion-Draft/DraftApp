-- Borra las 4 Copas de prueba de la fase 4 (f4a5e700-…-0001 a 0004). No toca usuarios ni el grupo.
begin;
do $$
declare
  c_ev uuid[] := array['f4a5e700-0000-4000-8000-000000000001', 'f4a5e700-0000-4000-8000-000000000002',
                       'f4a5e700-0000-4000-8000-000000000003', 'f4a5e700-0000-4000-8000-000000000004']::uuid[];
begin
  delete from public.event_concluded_positions where event_id = any(c_ev);
  delete from public.knockout_slots where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_bracket_matches where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_group_participants where group_id in (select id from public.event_tiebreak_groups where event_id = any(c_ev));
  delete from public.event_tiebreak_groups where event_id = any(c_ev);
  delete from public.matches where pairing_id in (select id from public.pairings where event_id = any(c_ev));
  delete from public.pairings where event_id = any(c_ev);
  delete from public.event_participants where event_id = any(c_ev);
  delete from public.draft_events where id = any(c_ev);
end;
$$;
commit;
