/**
 * Entradas de la tabla de un todos contra todos (fase 2 de docs/concluir-posiciones.md):
 *  - Orden primario por NÚMERO de enfrentamientos ganados (conteo absoluto). En BO2, por PUNTOS (3 por victoria, 1 por
 *    empate). Quienes igualan comparten escalón; en un todos contra todos todos juegan lo mismo, así que el conteo es justo.
 *  - Un walkover cuenta como completado (el cruce queda con ganador oficial). Un cruce sin resolver no cuenta.
 *  - Umbral de elegibilidad al podio: al menos MIN_COMPLETED_FOR_PODIUM enfrentamientos completados. Para no dejar sin
 *    podio a los eventos chicos, el mínimo nunca supera la cantidad de cruces que tiene el jugador (min(3, cruces)).
 */
import type { RoundRobinStandingInput } from './podium';

export const MIN_COMPLETED_FOR_PODIUM = 3;

export type RrPairingRow = {
  participant_a_id: string;
  participant_b_id: string;
  official_winner_participant_id: string | null;
  official_draw?: boolean | null;
};

/** Mínimo de completados para entrar al podio de alguien que tiene `scheduled` cruces en el evento. */
export function minCompletedFor(scheduled: number): number {
  return Math.min(MIN_COMPLETED_FOR_PODIUM, scheduled);
}

export function buildRoundRobinStandingInputs(
  participants: { id: string; left_event_at: string | null }[],
  pairings: RrPairingRow[],
  isBo2: boolean
): RoundRobinStandingInput[] {
  const perWin = isBo2 ? 3 : 1;
  const points = new Map<string, number>();
  const completed = new Map<string, number>();
  const scheduled = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

  for (const pr of pairings) {
    bump(scheduled, pr.participant_a_id);
    bump(scheduled, pr.participant_b_id);
    const w = pr.official_winner_participant_id;
    if (w != null) {
      bump(points, w, perWin);
      bump(completed, pr.participant_a_id);
      bump(completed, pr.participant_b_id);
    } else if (pr.official_draw) {
      if (isBo2) {
        bump(points, pr.participant_a_id);
        bump(points, pr.participant_b_id);
      }
      bump(completed, pr.participant_a_id);
      bump(completed, pr.participant_b_id);
    }
  }

  return participants.map((part) => {
    const done = completed.get(part.id) ?? 0;
    const sched = scheduled.get(part.id) ?? 0;
    const pts = points.get(part.id) ?? 0;
    return {
      participantId: part.id,
      points: pts,
      leftEventAt: part.left_event_at,
      excluded: sched > 0 && done < minCompletedFor(sched),
    };
  });
}
