-- ███████████████████████████████████████████████████████████████████████████████████████
-- ███  3 de 3 · ROLLBACK · NO CORRER                                                  ███
-- ███  Sólo si hay que DESHACER la corrección (2). Si se pega y ejecuta, DESHACE.     ███
-- ███████████████████████████████████████████████████████████████████████████████████████
--
-- Vuelve las 2 partidas a venganza y el desempate a pendiente, desde manual_backup.desempate_eli_martin (que borra al
-- terminar). No revoca logros que se hayan otorgado al resolver el desempate.

begin;

update public.matches m
set match_type = b.fila->>'match_type', tiebreak_round = (b.fila->>'tiebreak_round')::integer
from manual_backup.desempate_eli_martin b
where b.tipo = 'match' and m.id = (b.fila->>'id')::uuid;

update public.pairings p
set tiebreak_winner_participant_id = (b.fila->>'tiebreak_winner_participant_id')::uuid,
    tiebreak_resolved_at = (b.fila->>'tiebreak_resolved_at')::timestamptz,
    super_cup_winner_participant_id = (b.fila->>'super_cup_winner_participant_id')::uuid,
    super_cup_resolved_at = (b.fila->>'super_cup_resolved_at')::timestamptz
from manual_backup.desempate_eli_martin b
where b.tipo = 'pairing' and p.id = (b.fila->>'id')::uuid;

update public.event_tiebreak_bracket_matches x
set winner_participant_id = (b.fila->>'winner_participant_id')::uuid,
    pairing_id = (b.fila->>'pairing_id')::uuid,
    resolved_at = (b.fila->>'resolved_at')::timestamptz
from manual_backup.desempate_eli_martin b
where b.tipo = 'bracket_match' and x.id = (b.fila->>'id')::uuid;

update public.event_tiebreak_groups g
set status = b.fila->>'status',
    champion_user_id = (b.fila->>'champion_user_id')::uuid,
    resolved_at = (b.fila->>'resolved_at')::timestamptz,
    pending_bracket_matches = b.fila->'pending_bracket_matches'
from manual_backup.desempate_eli_martin b
where b.tipo = 'group' and g.id = (b.fila->>'id')::uuid;

update public.draft_events e
set status = b.fila->>'status',
    champion_user_id = (b.fila->>'champion_user_id')::uuid,
    champion_decided_by = b.fila->>'champion_decided_by',
    event_ended_at = (b.fila->>'event_ended_at')::timestamptz,
    final_pending = (b.fila->>'final_pending')::boolean
from manual_backup.desempate_eli_martin b
where b.tipo = 'event' and e.id = (b.fila->>'id')::uuid;

drop table manual_backup.desempate_eli_martin;

commit;

do $$
begin
  if to_regprocedure('analytics_private.refresh_analytics()') is not null then
    perform analytics_private.refresh_analytics();
  end if;
end
$$;
