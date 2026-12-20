/**
 * Consulta el estado actual de un todos contra todos y decide si la fase siguiente ya se puede armar, aunque
 * queden cruces pendientes irrelevantes (0170). La lógica pura está en `evaluatePendingRelease` (podium.ts).
 */
import { supabase } from './supabase';
import { evaluatePendingRelease, type ReleasePairing, type ReleaseResult } from './podium';

export async function fetchPendingRelease(
  eventId: string,
  participants: { id: string; left_event_at: string | null }[],
  cutoffPosition: 0 | 3
): Promise<ReleaseResult | { released: false; error: string }> {
  const [eventRes, pairingsRes] = await Promise.all([
    supabase.from('draft_events').select('match_format').eq('id', eventId).maybeSingle(),
    supabase
      .from('pairings')
      .select('id, participant_a_id, participant_b_id, official_winner_participant_id, official_draw')
      .eq('event_id', eventId),
  ]);
  if (eventRes.error || !eventRes.data || pairingsRes.error || !pairingsRes.data) {
    return {
      released: false,
      error: eventRes.error?.message ?? pairingsRes.error?.message ?? 'No se pudieron cargar los enfrentamientos.',
    };
  }
  const pairings = pairingsRes.data as {
    id: string;
    participant_a_id: string;
    participant_b_id: string;
    official_winner_participant_id: string | null;
    official_draw: boolean;
  }[];
  if (pairings.length === 0) return { released: false };

  const matchesRes = await supabase
    .from('matches')
    .select('pairing_id, winner_participant_id, is_walkover')
    .in('pairing_id', pairings.map((p) => p.id))
    .in('match_type', ['draft', 'final'])
    .eq('status', 'completed');
  if (matchesRes.error || !matchesRes.data) {
    return { released: false, error: matchesRes.error?.message ?? 'No se pudieron cargar las partidas.' };
  }
  const matches = matchesRes.data as {
    pairing_id: string;
    winner_participant_id: string | null;
    is_walkover: boolean | null;
  }[];

  const input: ReleasePairing[] = pairings.map((pr) => {
    const own = matches.filter((m) => m.pairing_id === pr.id && !m.is_walkover);
    return {
      participantAId: pr.participant_a_id,
      participantBId: pr.participant_b_id,
      winnerParticipantId: pr.official_winner_participant_id,
      isDraw: pr.official_winner_participant_id == null && pr.official_draw === true,
      gamesA: own.filter((m) => m.winner_participant_id === pr.participant_a_id).length,
      gamesB: own.filter((m) => m.winner_participant_id === pr.participant_b_id).length,
    };
  });
  return evaluatePendingRelease(
    participants.map((p) => ({ participantId: p.id, leftEventAt: p.left_event_at })),
    input,
    String((eventRes.data as { match_format: string | null }).match_format ?? 'bo3'),
    cutoffPosition
  );
}
