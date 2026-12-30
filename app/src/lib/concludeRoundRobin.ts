/**
 * "Dar por concluido" de un todos contra todos sin top (0174). Usa el mismo orden que la tabla y la siembra del
 * desempate (computeFirstPlaceStanding → resolveTieGroup). Con el 1er puesto empatado reparte como si el desempate
 * se jugara completo y en cada cruce ganara el mejor sembrado (RPC conclude_round_robin_by_seed). Con 5 o más empatados no se
 * simula: el mejor de la cascada es el campeón y el resto comparte el 2º.
 */
import { supabase } from './supabase';
import { computeFourthPlaceTiebreakBracket } from './podium';
import { computeFirstPlaceStanding } from './roundRobinFirstPlaceTiebreak';

export type ConcludeRoundRobinOutcome =
  /** El evento ya quedó concluido por el RPC (desempate resuelto por siembra). */
  | { kind: 'concluded' }
  /** Líder único: el llamador concluye con ese campeón. */
  | { kind: 'leader'; championUserId: string }
  | { kind: 'error'; title: string; message: string };

const fail = (message: string, title = 'Error'): ConcludeRoundRobinOutcome => ({ kind: 'error', title, message });

export async function concludeRoundRobin(
  eventId: string,
  isBo2: boolean,
  participants: { id: string; user_id: string; left_event_at: string | null }[]
): Promise<ConcludeRoundRobinOutcome> {
  const bySeed = async (matches: unknown[], tied: string[]): Promise<ConcludeRoundRobinOutcome> => {
    const res = await supabase.rpc('conclude_round_robin_by_seed', {
      p_event_id: eventId,
      p_matches: matches,
      p_tied_ordered: tied,
    });
    return res.error ? fail(res.error.message ?? 'No se pudo concluir el evento.') : { kind: 'concluded' };
  };

  // Con un desempate ya armado manda su siembra, aunque la tabla haya cambiado después.
  const groupRes = await supabase
    .from('event_tiebreak_groups')
    .select('id')
    .eq('event_id', eventId)
    .eq('group_origin', 'round_robin_first_place')
    .eq('status', 'active')
    .maybeSingle();
  if (groupRes.error) return fail(groupRes.error.message ?? 'No se pudo cargar el desempate.');
  if (groupRes.data) return bySeed([], []);

  const standing = await computeFirstPlaceStanding(eventId, isBo2, participants);
  if ('error' in standing) return fail(standing.error);
  const { standings, cutoffTieGroup, pairingResults, gameWinrateMap } = standing;

  const anyResult = pairingResults.some((pr) => pr.winnerParticipantId != null || pr.isDraw);
  if (!anyResult || standings.length === 0) {
    return fail('Todavía no hay enfrentamientos resueltos para armar el podio.', 'Sin datos suficientes');
  }

  if (cutoffTieGroup.length <= 1) {
    const champion = participants.find((p) => p.id === standings[0]);
    return champion ? { kind: 'leader', championUserId: champion.user_id } : fail('No se pudo resolver el campeón.');
  }

  // 5 o más empatados por el 1º: no se simula nada. El mejor de la cascada es el campeón y TODOS los demás empatados (también los que
  // el desempate jugado dejaría afuera del recorte a 4) comparten el 2º (0192).
  if (cutoffTieGroup.length >= 5) return bySeed([], cutoffTieGroup);

  // 2 a 4 empatados: se reparte como si el desempate se jugara completo y en cada cruce ganara el mejor sembrado.
  const { matches } = computeFourthPlaceTiebreakBracket(cutoffTieGroup, pairingResults, gameWinrateMap);
  return bySeed(matches, cutoffTieGroup);
}
