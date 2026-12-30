import type { RuleStandingsRow } from './RuleStandingsTable';
import type { BracketRound } from './RuleBracketCard';
import type { RuleMatchup } from './RuleMatchupSection';

/** Sección 1 — un torneo chico de ejemplo por cada formato. */
export const SECTION1_BO1_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Nico', pg: 3, pj: 3 },
  { id: '2', name: 'Fede', pg: 2, pj: 3 },
  { id: '3', name: 'Male', pg: 1, pj: 3 },
  { id: '4', name: 'Juli', pg: 0, pj: 3 },
];

export const SECTION1_BO3_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Cami', pg: 3, pj: 3 },
  { id: '2', name: 'Tobi', pg: 2, pj: 3 },
  { id: '3', name: 'Fran', pg: 1, pj: 3 },
  { id: '4', name: 'Vale', pg: 0, pj: 3 },
];

export const SECTION1_POINTS_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Nico', pg: 2, pe: 1, pp: 0, pts: 7 },
  { id: '2', name: 'Fede', pg: 1, pe: 2, pp: 0, pts: 5 },
  { id: '3', name: 'Male', pg: 1, pe: 0, pp: 2, pts: 3 },
  { id: '4', name: 'Juli', pg: 0, pe: 1, pp: 2, pts: 1 },
];

/** Sección 2: fase liga de 5 jugadores, sin empates, para mostrar el mecanismo del Top 4. */
export const SECTION2_TOP4_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Nico', pg: 4, pj: 4 },
  { id: '2', name: 'Fede', pg: 3, pj: 4 },
  { id: '3', name: 'Male', pg: 2, pj: 4 },
  { id: '4', name: 'Juli', pg: 1, pj: 4 },
  { id: '5', name: 'Santi', pg: 0, pj: 4 },
];

export const SECTION2_BRACKET_ROUNDS: BracketRound[] = [
  {
    title: 'Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Nico (1°)' }, b: { kind: 'player', name: 'Juli (4°)' } },
      { a: { kind: 'player', name: 'Fede (2°)' }, b: { kind: 'player', name: 'Male (3°)' } },
    ],
  },
];

export const SECTION2_SEMIS_MATCHUPS: RuleMatchup[] = [
  { id: 'semi1', phaseLabel: 'Semifinal', a: 'Nico', b: 'Juli' },
  { id: 'semi2', phaseLabel: 'Semifinal', a: 'Fede', b: 'Male' },
];

export const SECTION2_FINAL_MATCHUPS: RuleMatchup[] = [
  { id: 'final', phaseLabel: 'Final', a: 'Nico', b: 'Fede' },
  { id: 'third', phaseLabel: '3er/4to puesto', a: 'Juli', b: 'Male' },
];

/**
 * Sección 5 — desempate real por el 1er puesto (Liga sin top). Cada tabla sale de un todos contra todos real (BO1):
 * N jugadores, N(N-1)/2 cruces, cada uno juega N-1 y la suma de ganados es igual a la cantidad de cruces.
 * 2 empatados: 4 jugadores (6 cruces). 3 empatados: 4 jugadores en ciclo (6 cruces). 4 empatados: 6 jugadores (15 cruces).
 * 5 empatados: 5 jugadores, todos con 2 (10 cruces).
 */
export const SECTION5_CASE2_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 2, pj: 3, rank: 1, highlight: true },
  { id: '2', name: 'Bruno', pg: 2, pj: 3, rank: 1, highlight: true },
  { id: '3', name: 'Carla', pg: 1, pj: 3, rank: 3 },
  { id: '4', name: 'Diego', pg: 1, pj: 3, rank: 4 },
];

export const SECTION5_CASE2_BRACKET: BracketRound[] = [
  {
    title: 'Final',
    matches: [{ a: { kind: 'player', name: 'Ana' }, b: { kind: 'player', name: 'Bruno' }, format: 'BO3' }],
  },
];

export const SECTION5_CASE3_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 2, pj: 3, rank: 1, highlight: true },
  { id: '2', name: 'Bruno', pg: 2, pj: 3, rank: 1, highlight: true },
  { id: '3', name: 'Carla', pg: 2, pj: 3, rank: 1, highlight: true },
  { id: '4', name: 'Diego', pg: 0, pj: 3, rank: 4 },
];

export const SECTION5_CASE3_BRACKET: BracketRound[] = [
  {
    title: 'Semifinal',
    matches: [{ a: { kind: 'player', name: 'Bruno' }, b: { kind: 'player', name: 'Carla' }, format: 'BO1' }],
  },
  {
    title: 'Final',
    matches: [{ a: { kind: 'player', name: 'Ana' }, b: { kind: 'winnerOf', label: 'la SF' }, format: 'BO3' }],
  },
];

export const SECTION5_CASE4_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 3, pj: 5, rank: 1, highlight: true },
  { id: '2', name: 'Bruno', pg: 3, pj: 5, rank: 1, highlight: true },
  { id: '3', name: 'Carla', pg: 3, pj: 5, rank: 1, highlight: true },
  { id: '4', name: 'Diego', pg: 3, pj: 5, rank: 1, highlight: true },
  { id: '5', name: 'Elena', pg: 2, pj: 5, rank: 5 },
  { id: '6', name: 'Facu', pg: 1, pj: 5, rank: 6 },
];

export const SECTION5_CASE4_BRACKET: BracketRound[] = [
  {
    title: 'Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Ana' }, b: { kind: 'player', name: 'Diego' }, format: 'BO1' },
      { a: { kind: 'player', name: 'Bruno' }, b: { kind: 'player', name: 'Carla' }, format: 'BO1' },
    ],
  },
  {
    title: 'Final',
    matches: [
      { a: { kind: 'winnerOf', label: 'SF1' }, b: { kind: 'winnerOf', label: 'SF2' }, format: 'BO3' },
    ],
  },
];

/** 5+: los 5 jugadores terminan con 2 ganados (cada uno le ganó a los dos siguientes de la ronda). El grupo se recorta a los
 *  4 primeros de la cascada de la sección 3; Elena queda afuera, no juega nada y queda por debajo de los que disputaron. */
export const SECTION5_CASE5PLUS_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 2, pj: 4, rank: 1, highlight: true },
  { id: '2', name: 'Bruno', pg: 2, pj: 4, rank: 1, highlight: true },
  { id: '3', name: 'Carla', pg: 2, pj: 4, rank: 1, highlight: true },
  { id: '4', name: 'Diego', pg: 2, pj: 4, rank: 1, highlight: true },
  { id: '5', name: 'Elena', pg: 2, pj: 4, rank: 1, highlight: true },
];

export const SECTION5_CASE5PLUS_BRACKET: BracketRound[] = [
  {
    title: 'Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Ana' }, b: { kind: 'player', name: 'Diego' }, format: 'BO1' },
      { a: { kind: 'player', name: 'Bruno' }, b: { kind: 'player', name: 'Carla' }, format: 'BO1' },
    ],
  },
  {
    title: 'Final',
    matches: [
      { a: { kind: 'winnerOf', label: 'SF1' }, b: { kind: 'winnerOf', label: 'SF2' }, format: 'BO3' },
    ],
  },
];

/**
 * Sección 6 — desempate real por el 4to puesto (Liga + Top 4). Cada tabla sale de un todos contra todos real (BO1) y los primeros
 * 3 puestos quedan limpios (sin compartir ganados con el grupo de abajo) para mostrar cada caso de forma aislada. Para que eso sea
 * posible hacen falta más jugadores que en otros ejemplos:
 * 2 empatados: 7 jugadores (21 cruces, ganados 6+5+4+2+2+1+1). 3 empatados: 6 jugadores (15 cruces, 5+4+3+1+1+1).
 * 4 empatados: 7 jugadores (21 cruces, 6+4+3+2+2+2+2). 5+: 8 jugadores (28 cruces, 7+6+5+2+2+2+2+2).
 */
export const SECTION6_CASE2_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 6, pj: 6, rank: 1 },
  { id: '2', name: 'Bruno', pg: 5, pj: 6, rank: 2 },
  { id: '3', name: 'Carla', pg: 4, pj: 6, rank: 3 },
  { id: '4', name: 'Diego', pg: 2, pj: 6, rank: 4, highlight: true },
  { id: '5', name: 'Elena', pg: 2, pj: 6, rank: 4, highlight: true },
  { id: '6', name: 'Facu', pg: 1, pj: 6, rank: 6 },
  { id: '7', name: 'Gaby', pg: 1, pj: 6, rank: 7 },
];

export const SECTION6_CASE2_BRACKET: BracketRound[] = [
  {
    title: 'Desempate',
    matches: [{ a: { kind: 'player', name: 'Diego' }, b: { kind: 'player', name: 'Elena' }, format: 'BO1' }],
  },
];

export const SECTION6_CASE3_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 5, pj: 5, rank: 1 },
  { id: '2', name: 'Bruno', pg: 4, pj: 5, rank: 2 },
  { id: '3', name: 'Carla', pg: 3, pj: 5, rank: 3 },
  { id: '4', name: 'Diego', pg: 1, pj: 5, rank: 4, highlight: true },
  { id: '5', name: 'Elena', pg: 1, pj: 5, rank: 4, highlight: true },
  { id: '6', name: 'Facu', pg: 1, pj: 5, rank: 4, highlight: true },
];

export const SECTION6_CASE3_BRACKET: BracketRound[] = [
  {
    title: 'Semifinal',
    matches: [{ a: { kind: 'player', name: 'Elena' }, b: { kind: 'player', name: 'Facu' }, format: 'BO1' }],
  },
  {
    title: 'Desempate',
    matches: [{ a: { kind: 'player', name: 'Diego' }, b: { kind: 'winnerOf', label: 'la SF' }, format: 'BO1' }],
  },
];

export const SECTION6_CASE4_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 6, pj: 6, rank: 1 },
  { id: '2', name: 'Bruno', pg: 4, pj: 6, rank: 2 },
  { id: '3', name: 'Carla', pg: 3, pj: 6, rank: 3 },
  { id: '4', name: 'Diego', pg: 2, pj: 6, rank: 4, highlight: true },
  { id: '5', name: 'Elena', pg: 2, pj: 6, rank: 4, highlight: true },
  { id: '6', name: 'Facu', pg: 2, pj: 6, rank: 4, highlight: true },
  { id: '7', name: 'Gaby', pg: 2, pj: 6, rank: 4, highlight: true },
];

export const SECTION6_CASE4_BRACKET: BracketRound[] = [
  {
    title: 'Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Diego' }, b: { kind: 'player', name: 'Gaby' }, format: 'BO1' },
      { a: { kind: 'player', name: 'Elena' }, b: { kind: 'player', name: 'Facu' }, format: 'BO1' },
    ],
  },
  {
    title: 'Desempate',
    matches: [{ a: { kind: 'winnerOf', label: 'SF1' }, b: { kind: 'winnerOf', label: 'SF2' }, format: 'BO1' }],
  },
];

/** 5+: 8 jugadores, 5 empatados con 2 ganados; juegan los 4 mejor ordenados por la sección 3. */
export const SECTION6_CASE5PLUS_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 7, pj: 7, rank: 1 },
  { id: '2', name: 'Bruno', pg: 6, pj: 7, rank: 2 },
  { id: '3', name: 'Carla', pg: 5, pj: 7, rank: 3 },
  { id: '4', name: 'Diego', pg: 2, pj: 7, rank: 4, highlight: true },
  { id: '5', name: 'Elena', pg: 2, pj: 7, rank: 4, highlight: true },
  { id: '6', name: 'Facu', pg: 2, pj: 7, rank: 4, highlight: true },
  { id: '7', name: 'Gaby', pg: 2, pj: 7, rank: 4, highlight: true },
  { id: '8', name: 'Hugo', pg: 2, pj: 7, rank: 4, highlight: true },
];

/** 5+: juegan los 4 primeros de la cascada (Diego, Elena, Facu, Gaby), igual que con 4 empatados; Hugo queda afuera sin jugar. */
export const SECTION6_CASE5PLUS_BRACKET: BracketRound[] = SECTION6_CASE4_BRACKET;

/** Caso especial: 6 jugadores (15 cruces, ganados 5+4+2+2+2+0). Carla comparte ganados con el grupo de abajo, pero ya quedó 3ra por la sección 3. */
export const SECTION6_THIRD_PLACE_TIE_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 5, pj: 5, rank: 1 },
  { id: '2', name: 'Bruno', pg: 4, pj: 5, rank: 2 },
  { id: '3', name: 'Carla', pg: 2, pj: 5, rank: 3 },
  { id: '4', name: 'Diego', pg: 2, pj: 5, rank: 4, highlight: true },
  { id: '5', name: 'Elena', pg: 2, pj: 5, rank: 4, highlight: true },
  { id: '6', name: 'Facu', pg: 0, pj: 5, rank: 6 },
];

/**
 * SUIZO — Sección 1: 5 jugadores (Nico, Fede, Santi, Juli, Male), 3 rondas, con un bye por ronda (a quien aún no tuvo uno).
 * Cada ronda son 2 cruces y 1 bye: 6 partidas en total, 3 byes.
 * BO1/BO3 (bye = 3, igual que una victoria):
 *   R1 Nico>Male, Fede>Juli, bye Santi. R2 Nico>Fede, Santi>Male, bye Juli. R3 Nico>Santi, Fede>Juli, bye Male.
 * PG/PP cuentan solo partidas jugadas: el bye no es un "partido ganado", por eso Santi llega a 6 con 1 ganada y 1 perdida.
 */
export const SWISS_SECTION1_BO13_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Nico', pg: 3, pe: 0, pp: 0, pts: 9 },
  { id: '2', name: 'Fede', pg: 2, pe: 0, pp: 1, pts: 6 },
  { id: '3', name: 'Santi', pg: 1, pe: 0, pp: 1, pts: 6 },
  { id: '4', name: 'Juli', pg: 0, pe: 0, pp: 2, pts: 3 },
  { id: '5', name: 'Male', pg: 0, pe: 0, pp: 2, pts: 3 },
];

/**
 * BO2 (bye = 2, victoria 3, empate 1). R1: Nico 2-0 Male, Fede 1-1 Juli, bye Santi. R2: Nico gana a Santi, Fede gana a Juli, bye Male.
 * R3: Nico gana a Fede, Santi gana a Male, bye Juli. Puntos: Nico 9; Santi bye 2 + 0 + 3 = 5; Fede 1 + 3 + 0 = 4; Juli 1 + 0 + bye 2 = 3;
 * Male 0 + bye 2 + 0 = 2. Victorias = derrotas (5 y 5) y los 2 empates son entre Fede y Juli.
 */
export const SWISS_SECTION1_BO2_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Nico', pg: 3, pe: 0, pp: 0, pts: 9 },
  { id: '2', name: 'Santi', pg: 1, pe: 0, pp: 1, pts: 5 },
  { id: '3', name: 'Fede', pg: 1, pe: 1, pp: 1, pts: 4 },
  { id: '4', name: 'Juli', pg: 0, pe: 1, pp: 1, pts: 3 },
  { id: '5', name: 'Male', pg: 0, pe: 0, pp: 2, pts: 2 },
];

/**
 * SUIZO — Sección 3: fase regular de 5 jugadores y 4 rondas (4 byes, uno por ronda para cuatro jugadores distintos).
 * BO1. R1: Nico>Male, Fede>Juli, bye Santi. R2: Nico>Fede, Santi>Juli, bye Male. R3: Nico>Santi, Fede>Male, bye Juli.
 * R4: Juli>Nico, Santi>Male, bye Fede. Resultado: Nico 3-1 (9), Fede 2-1 + bye (9), Santi 2-1 + bye (9), Juli 1-2 + bye (6),
 * Male 0-3 + bye (3). Ganadas 8 = perdidas 8. Nico, Fede y Santi igualan en 9: OMW% de Nico 49,9% (rivales con piso de 33%) contra
 * 47,1% de Fede y de Santi; Fede y Santi igualan también en GW%, OGW% (mismos rivales) y se ordenan por el último criterio.
 */
export const SWISS_SECTION3_TOP4_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Nico', pg: 3, pe: 0, pp: 1, pts: 9 },
  { id: '2', name: 'Fede', pg: 2, pe: 0, pp: 1, pts: 9 },
  { id: '3', name: 'Santi', pg: 2, pe: 0, pp: 1, pts: 9 },
  { id: '4', name: 'Juli', pg: 1, pe: 0, pp: 2, pts: 6 },
  { id: '5', name: 'Male', pg: 0, pe: 0, pp: 3, pts: 3 },
];

export const SWISS_SECTION3_BRACKET_ROUNDS: BracketRound[] = [
  {
    title: 'Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Nico (1°)' }, b: { kind: 'player', name: 'Juli (4°)' } },
      { a: { kind: 'player', name: 'Fede (2°)' }, b: { kind: 'player', name: 'Santi (3°)' } },
    ],
  },
];

export const SWISS_SECTION3_SEMIS_MATCHUPS: RuleMatchup[] = [
  { id: 'semi1', phaseLabel: 'Semifinal', a: 'Nico', b: 'Juli' },
  { id: 'semi2', phaseLabel: 'Semifinal', a: 'Fede', b: 'Santi' },
];

export const SWISS_SECTION3_FINAL_MATCHUPS: RuleMatchup[] = [
  { id: 'final', phaseLabel: 'Final', a: 'Nico', b: 'Fede' },
  { id: 'third', phaseLabel: '3er/4to puesto', a: 'Juli', b: 'Santi' },
];

/**
 * "Dar por concluido" — ejemplos del reglamento (reparto de posiciones). Los puestos compartidos usan `rank`
 * explícito (escalón denso: el siguiente es el inmediato).
 */

/** Todos contra todos sin top: 5 jugadores, 10 cruces (4 cada uno), ganados 4+2+2+1+1 = 10; Bruno y Carla comparten el 2°, Diego y Elena el 3°. */
export const CONCLUDE_RR_SHARED_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 4, pj: 4, rank: 1 },
  { id: '2', name: 'Bruno', pg: 2, pj: 4, rank: 2, highlight: true },
  { id: '3', name: 'Carla', pg: 2, pj: 4, rank: 2, highlight: true },
  { id: '4', name: 'Diego', pg: 1, pj: 4, rank: 3, highlight: true },
  { id: '5', name: 'Elena', pg: 1, pj: 4, rank: 3, highlight: true },
];

/**
 * Facu ganó 1 cruce y se fue: sus otros 4 cruces figuran perdidos (y ganados para sus rivales). 6 jugadores, 15 cruces,
 * ganados 5+3+3+2+1+1 = 15. Facu figura en la tabla pero no ocupa ningún puesto: Elena queda 4ta.
 */
export const CONCLUDE_RR_LEAVER_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 5, pj: 5, rank: 1 },
  { id: '2', name: 'Bruno', pg: 3, pj: 5, rank: 2, highlight: true },
  { id: '3', name: 'Carla', pg: 3, pj: 5, rank: 2, highlight: true },
  { id: '4', name: 'Diego', pg: 2, pj: 5, rank: 3 },
  { id: '5', name: 'Elena', pg: 1, pj: 5, rank: 4 },
  { id: '6', name: 'Facu *', pg: 1, pj: 5, rank: 6 },
];

/**
 * Top 4 con las semis formadas y sin jugar: se rankean los 4 por la tabla del día. 6 jugadores, 15 cruces
 * (ganados 5+3+3+2+1+1 = 15). El 4° (Diego, 2 ganados) queda claro: no hay empate por el 4° puesto.
 */
export const CONCLUDE_TOP4_SEEDED_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 5, pj: 5, rank: 1 },
  { id: '2', name: 'Bruno', pg: 3, pj: 5, rank: 2, highlight: true },
  { id: '3', name: 'Carla', pg: 3, pj: 5, rank: 2, highlight: true },
  { id: '4', name: 'Diego', pg: 2, pj: 5, rank: 3 },
  { id: '5', name: 'Elena', pg: 1, pj: 5, rank: 5 },
  { id: '6', name: 'Facu', pg: 1, pj: 5, rank: 5 },
];

/** Top 4 con las semis jugadas y la final / el 3er puesto sin jugar. */
export const CONCLUDE_TOP4_SEMIS_PLAYED_BRACKET: BracketRound[] = [
  {
    title: 'Semifinales (jugadas)',
    matches: [
      { a: { kind: 'player', name: 'Ana (1°)' }, b: { kind: 'player', name: 'Diego (4°)' }, format: 'BO3' },
      { a: { kind: 'player', name: 'Bruno (2°)' }, b: { kind: 'player', name: 'Carla (3°)' }, format: 'BO3' },
    ],
  },
  {
    title: 'Final (sin jugar)',
    matches: [{ a: { kind: 'winnerOf', label: 'SF1' }, b: { kind: 'winnerOf', label: 'SF2' }, format: 'BO3' }],
  },
  {
    title: '3er/4to puesto (sin jugar)',
    matches: [{ a: { kind: 'player', name: 'Diego' }, b: { kind: 'player', name: 'Carla' }, format: 'BO3' }],
  },
];

/**
 * Copa con grupos de 8 jugadores (2 zonas de 4, pasan los 8 a cuartos). Cada uno jugó 3 cruces en su zona. Solo Ana y Bruno
 * ganaron su cuarto: Ana 3 ganados de zona + 1 = 4 de 4; Bruno 2 + 1 = 3 de 4. Los otros 6 cuartos quedaron sin resolver.
 */
export const CONCLUDE_CUP_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 4, pj: 4, rank: 1 },
  { id: '2', name: 'Bruno', pg: 3, pj: 4, rank: 2 },
];

/** Misma Copa con 3 cuartos resueltos: Ana 3 de zona + 1 = 4; Bruno 2 + 1 = 3; Carla 2 + 1 = 3. */
export const CONCLUDE_CUP3_ROWS: RuleStandingsRow[] = [
  { id: '1', name: 'Ana', pg: 4, pj: 4, rank: 1 },
  { id: '2', name: 'Bruno', pg: 3, pj: 4, rank: 2, highlight: true },
  { id: '3', name: 'Carla', pg: 3, pj: 4, rank: 2, highlight: true },
];

/**
 * COPA directa de 6 jugadores: cuadro de 8 con 2 byes (8 - 6). Un bye en cada mitad y en cuartos distintos (nunca dos byes enfrentados).
 * Supuesto del ejemplo: ganan Ana y Elena sus cuartos.
 */
export const COPA_DIRECT_BRACKET: BracketRound[] = [
  {
    title: 'Cuartos',
    matches: [
      { a: { kind: 'player', name: 'Ana' }, b: { kind: 'player', name: 'Bruno' }, format: 'BO1' },
      { a: { kind: 'player', name: 'Carla' }, b: null },
      { a: { kind: 'player', name: 'Diego' }, b: null },
      { a: { kind: 'player', name: 'Elena' }, b: { kind: 'player', name: 'Facu' }, format: 'BO1' },
    ],
  },
  {
    title: 'Semifinales',
    matches: [
      { a: { kind: 'winnerOf', label: 'Ana-Bruno' }, b: { kind: 'player', name: 'Carla' }, format: 'BO1' },
      { a: { kind: 'player', name: 'Diego' }, b: { kind: 'winnerOf', label: 'Elena-Facu' }, format: 'BO1' },
    ],
  },
];

/**
 * GRUPOS + COPA de 8 jugadores: 2 zonas de 4, pasan 2 por zona (T = 4) y los otros 4 van a la Consuelo. Ana y Bruno son 1° y 2° de la
 * zona A; Elena y Facu, 1° y 2° de la zona B. Siembra: primero los 1° (Ana 1, Elena 2), después los 2° (Bruno 3, Facu 4). 1 contra 4 y 2 contra 3.
 */
export const COPA_ZONES_MAIN_BRACKET: BracketRound[] = [
  {
    title: 'Copa - Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Ana (1° zona A)' }, b: { kind: 'player', name: 'Facu (2° zona B)' }, format: 'BO3' },
      { a: { kind: 'player', name: 'Elena (1° zona B)' }, b: { kind: 'player', name: 'Bruno (2° zona A)' }, format: 'BO3' },
    ],
  },
];

/** Los 4 no clasificados (Carla y Diego de la zona A; Gaby y Hugo de la zona B), en orden aleatorio. */
export const COPA_ZONES_CONSUELO_BRACKET: BracketRound[] = [
  {
    title: 'Copa Consuelo - Semifinales',
    matches: [
      { a: { kind: 'player', name: 'Carla' }, b: { kind: 'player', name: 'Hugo' }, format: 'BO3' },
      { a: { kind: 'player', name: 'Gaby' }, b: { kind: 'player', name: 'Diego' }, format: 'BO3' },
    ],
  },
];
