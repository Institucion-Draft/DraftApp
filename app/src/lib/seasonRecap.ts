/**
 * Lógica pura del "Resumen de temporada" (sin red ni React). El RPC season_recap (migración 0165) devuelve datos ya
 * filtrados y contados; acá se ordenan, se eligen los top N y se formatean. Tests: app/scripts/season-recap.test.mjs.
 */

export const RECAP_PAGE_COUNT = 13;
/** Colores de acento por página, en orden. Los de la maqueta se conservan; las páginas 2, 6, 12 y 13 son nuevas. */
export const RECAP_ACCENTS = [
  '#e0bf4a', '#b5e48c', '#7aa2ff', '#ff8fb1', '#8b6fae', '#5eead4', '#ff6b6b', '#6ee7b7', '#ffd166', '#c4a1ff',
  '#ff9f43', '#f472b6', '#38bdf8',
] as const;

export const RECAP_PALETTE = {
  bg: '#0b0e17',
  bg2: '#141a2b',
  glow: '#1f2a4d',
  text: '#f4f5f8',
  mute: '#9aa3b8',
  line: 'rgba(255,255,255,0.09)',
  gold: '#e0bf4a',
  silver: '#c3cad6',
  bronze: '#cd7f32',
  winrateGames: '#ff8fb1',
} as const;

/** Tiempos de la animación de entrada (ms), de la maqueta: 3,1 s en total. */
export const RECAP_INTRO = {
  total: 3100,
  popEnd: 0.13,
  shakeEnd: 0.26,
  spinEnd: 0.774,
  scale: 3.2,
  spinDeg: 720,
  rowDelay: 120,
  rowStep: 70,
  fade: 800,
} as const;

export type RecapUser = { user_id: string; name: string };
export type RecapRankingRaw = {
  user_id: string; points: number;
  first: number; second: number; third: number;
  c_first: number; c_second: number; c_third: number;
};
export type RecapWinrateRaw = { user_id: string; pairings_won: number; pairings_lost: number; games_won: number; games_lost: number; events: number };
export type RecapPerDraftRaw = { user_id: string; points: number; drafts: number };
export type RecapLifeRaw = { user_id: string; lives: number; games: number };
export type RecapComboRaw = { combo: string; decks: number; events: number };
/** `name`/`code` null = logro secreto que quien mira no desbloqueó. */
export type RecapAchievementRaw = { id: string; code: string | null; name: string | null; sort_order: number; holders: number };
export type RecapPlaceRaw = { id: string; name: string; events: number };
export type RecapColorRaw = { user_id: string; color: string; events: number };
export type RecapPairRaw = { a: string; b: string; total: number; a_wins: number; b_wins: number };
export type RecapLongestRaw = { match_id: string; seconds: number; a: string; b: string; phase: string; event_name: string };
export type RecapProdecRaw = { user_id: string; points: number; first: number; second: number; third: number };

export type RecapPayload =
  | { available: false; season_id: string; season_name: string; closed_at: string | null; closes_at: string | null }
  | {
      available: true;
      preview: boolean;
      season_id: string;
      season_name: string;
      closed_at: string | null;
      closes_at: string | null;
      min_pair_games: number;
      total_events: number;
      users: RecapUser[];
      ranking: RecapRankingRaw[];
      participations: { user_id: string; events: number }[];
      winrate: RecapWinrateRaw[];
      colors: RecapColorRaw[];
      pairs: RecapPairRaw[];
      lives: RecapLifeRaw[];
      longest: RecapLongestRaw[];
      prodec: RecapProdecRaw[];
      per_draft: RecapPerDraftRaw[];
      total_inscription_events: number;
      inscriptions: { user_id: string; events: number }[];
      total_decks: number;
      combos: RecapComboRaw[];
      achievement_players: { user_id: string; count: number }[];
      achievements: RecapAchievementRaw[];
      cubes: RecapPlaceRaw[];
      venues: RecapPlaceRaw[];
    };

type NameOf = (userId: string) => string;
const cmpName = (nameOf: NameOf, a: string, b: string) => nameOf(a).localeCompare(nameOf(b), 'es');

/** Página 1: por puntos; desempata copas 1.º, 2.º, 3.º y por nombre. */
export function rankPlayers(rows: RecapRankingRaw[], nameOf: NameOf): RecapRankingRaw[] {
  return [...rows].sort(
    (x, y) =>
      y.points - x.points ||
      y.first - x.first ||
      y.second - x.second ||
      y.third - x.third ||
      cmpName(nameOf, x.user_id, y.user_id)
  );
}

/** Página 9: solo prodec_points > 0, mismas reglas de orden que la 1 (solo copas principales). */
export function rankProdec(rows: RecapProdecRaw[], nameOf: NameOf): RecapProdecRaw[] {
  return rows
    .filter((r) => r.points > 0)
    .sort(
      (x, y) =>
        y.points - x.points ||
        y.first - x.first ||
        y.second - x.second ||
        y.third - x.third ||
        cmpName(nameOf, x.user_id, y.user_id)
    );
}

/** Páginas 2 y 7: valor descendente, desempate por nombre. */
export function rankByValue<T extends { user_id: string }>(rows: T[], valueOf: (r: T) => number, nameOf: NameOf): T[] {
  return [...rows].sort((x, y) => valueOf(y) - valueOf(x) || cmpName(nameOf, x.user_id, y.user_id));
}

export type WinrateRow = {
  user_id: string;
  pairingsPct: number; pairingsTotal: number;
  gamesPct: number; gamesTotal: number;
  events: number;
};
const ratio = (w: number, l: number) => (w + l > 0 ? w / (w + l) : 0);

/** Página 3: orden por winrate de enfrentamientos; desempata más enfrentamientos, winrate de partidas, nombre. */
export function buildWinrateRows(rows: RecapWinrateRaw[], nameOf: NameOf): WinrateRow[] {
  return rows
    .map((r) => ({
      user_id: r.user_id,
      pairingsPct: ratio(r.pairings_won, r.pairings_lost),
      pairingsTotal: r.pairings_won + r.pairings_lost,
      gamesPct: ratio(r.games_won, r.games_lost),
      gamesTotal: r.games_won + r.games_lost,
      events: r.events,
    }))
    .sort(
      (x, y) =>
        y.pairingsPct - x.pairingsPct ||
        y.pairingsTotal - x.pairingsTotal ||
        y.gamesPct - x.gamesPct ||
        cmpName(nameOf, x.user_id, y.user_id)
    );
}

/** Orden canónico W U B R G: sólo para DIBUJAR los tramos (no desempata nada). */
export const COLOR_ORDER = ['W', 'U', 'B', 'R', 'G'] as const;
export type RecapColor = (typeof COLOR_ORDER)[number];
export const COLOR_HEX: Record<RecapColor, string> = {
  W: '#f1ecc9',
  U: '#4a8fe0',
  B: '#8b6fae',
  R: '#e5533d',
  G: '#4cae6a',
};

const isColor = (c: string): c is RecapColor => (COLOR_ORDER as readonly string[]).includes(c);
const byCanonical = (x: RecapColor, y: RecapColor) => COLOR_ORDER.indexOf(x) - COLOR_ORDER.indexOf(y);

export type ColorRow = { user_id: string; colors: RecapColor[]; events: number; totalEvents: number; pct: number };

/**
 * Página "Su color de siempre": el o los colores más frecuentes de cada jugador (el incoloro se ignora). Si hay empate
 * en el máximo van TODOS los empatados. Orden: más eventos, mayor %, nombre.
 */
export function buildColorRows(
  colors: RecapColorRaw[],
  participations: { user_id: string; events: number }[],
  nameOf: NameOf
): ColorRow[] {
  const total = new Map(participations.map((p) => [p.user_id, p.events]));
  const best = new Map<string, { colors: RecapColor[]; events: number }>();
  for (const c of colors) {
    if (!isColor(c.color) || c.events <= 0) continue;
    const cur = best.get(c.user_id);
    if (!cur || c.events > cur.events) best.set(c.user_id, { colors: [c.color], events: c.events });
    else if (c.events === cur.events && !cur.colors.includes(c.color)) cur.colors.push(c.color);
  }
  const rows: ColorRow[] = [];
  for (const [user_id, b] of best) {
    const totalEvents = Math.max(total.get(user_id) ?? b.events, b.events);
    rows.push({ user_id, colors: b.colors.sort(byCanonical), events: b.events, totalEvents, pct: b.events / totalEvents });
  }
  return rows.sort((x, y) => y.events - x.events || y.pct - x.pct || cmpName(nameOf, x.user_id, y.user_id));
}

/** Los primeros `limit` de una lista YA ordenada, más todos los que empatan en valor con el último que entra. */
export function topWithTies<T>(sorted: T[], limit: number, valueOf: (r: T) => number): T[] {
  if (sorted.length <= limit) return sorted;
  const last = valueOf(sorted[limit - 1]);
  return sorted.filter((r, i) => i < limit || valueOf(r) === last);
}

export type ComboRow = { combo: string; colors: RecapColor[]; decks: number; events: number; pct: number };

/** Página "Combinación de colores más usada": top 5 por cantidad de mazos (con empates en el último puesto). */
export function pickTopCombos(combos: RecapComboRaw[], totalDecks: number, limit = 5): ComboRow[] {
  const rows = combos
    .map((c) => ({
      combo: c.combo,
      colors: [...c.combo].filter(isColor).sort(byCanonical),
      decks: c.decks,
      events: c.events,
      pct: totalDecks > 0 ? c.decks / totalDecks : 0,
    }))
    .filter((c) => c.colors.length > 0 && c.decks > 0)
    .sort((x, y) => y.decks - x.decks || y.events - x.events || x.combo.localeCompare(y.combo));
  return topWithTies(rows, limit, (r) => r.decks);
}

/** Página "Mejor rédito por draft": puntos / drafts (denominador de la tabla de temporada), sólo drafts > 0. */
export function rankPerDraft(rows: RecapPerDraftRaw[], nameOf: NameOf): (RecapPerDraftRaw & { ratio: number })[] {
  return rows
    .filter((r) => r.drafts > 0)
    .map((r) => ({ ...r, ratio: r.points / r.drafts }))
    .sort((x, y) => y.ratio - x.ratio || y.points - x.points || cmpName(nameOf, x.user_id, y.user_id));
}

/** Página "Recolección vital": vidas ganadas / partidas con registro de vida, sólo partidas > 0. */
export function rankLifeRatio(rows: RecapLifeRaw[], nameOf: NameOf): (RecapLifeRaw & { ratio: number })[] {
  return rows
    .filter((r) => r.games > 0)
    .map((r) => ({ ...r, ratio: r.lives / r.games }))
    .sort((x, y) => y.ratio - x.ratio || y.lives - x.lives || cmpName(nameOf, x.user_id, y.user_id));
}

/** "Más logros desbloqueados": top 3 con todos los empatados en el 3.º. */
export function topAchievementPlayers(rows: { user_id: string; count: number }[], nameOf: NameOf, limit = 3) {
  return topWithTies(rankByValue(rows.filter((r) => r.count > 0), (r) => r.count, nameOf), limit, (r) => r.count);
}

/** "Logros más desbloqueados": top 5 por cantidad de jugadores; desempata el orden del catálogo. */
export function topAchievements(rows: RecapAchievementRaw[], totalPlayers: number, limit = 5) {
  return rows
    .filter((r) => r.holders > 0)
    .sort((x, y) => y.holders - x.holders || x.sort_order - y.sort_order)
    .slice(0, limit)
    .map((r) => ({ ...r, pct: totalPlayers > 0 ? Math.min(1, r.holders / totalPlayers) : 0 }));
}

/** Cubos y sedes: top 5 por cantidad de eventos; `pct` sobre el total de eventos (los sin cubo/sede cuentan en el total). */
export function topPlaces(rows: RecapPlaceRaw[], totalEvents: number, limit = 5) {
  return rows
    .filter((r) => r.events > 0)
    .sort((x, y) => y.events - x.events || x.name.localeCompare(y.name, 'es'))
    .slice(0, limit)
    .map((r) => ({ ...r, pct: totalEvents > 0 ? r.events / totalEvents : 0 }));
}

/** Nota al pie de cada página: la regla de conteo REAL de season_recap (0166/0169), en el orden de las páginas. */
export const RECAP_NOTES = [
  'Cuentan: eventos oficiales no cancelados y sin 2HG; aparece quien jugó al menos uno. Copas y puntos salen de las posiciones finales, igual que en la tabla de temporada.',
  'Cuentan: los puntos de la temporada divididos por los drafts que jugaste: eventos oficiales sin 2HG terminados, concluidos o en juego con campeón ya definido, más los que un cierre forzado dejó inconclusos pero te dieron posición.',
  'Cuentan: inscripciones como jugador a eventos oficiales ya arrancados y no cancelados, concluidos o no, incluidos los 2HG.',
  'Cuentan: enfrentamientos (los empates 1-1 cuentan como no ganados) y partidas de eventos oficiales, concluidos o no, excepto 2HG. Un cruce con walkover no cuenta como enfrentamiento, pero sí las partidas que se jugaron antes. Participaciones: inscripciones a esos eventos.',
  'Cuentan: colores declarados en eventos oficiales no cancelados y sin 2HG, una vez por evento. El incoloro no cuenta.',
  'Cuentan: mazos con al menos un color en eventos oficiales no cancelados y sin 2HG, uno por jugador y evento. El incoloro no forma parte de la combinación.',
  'Cuentan: partidas entre los dos en eventos oficiales no cancelados y sin 2HG, concluidos o no, con venganzas y sin abandonos.',
  'Cuentan: partidas entre los dos en eventos oficiales no cancelados y sin 2HG, concluidos o no, con venganzas y sin abandonos.',
  'Cuentan: partidas oficiales con registro de vida, de eventos no cancelados y sin 2HG, sin venganzas ni abandonos. Lo que se corrige con Deshacer puede sumar vidas.',
  'Cuentan: partidas oficiales terminadas de 1 minuto a 4 horas, sin 2HG, venganzas, abandonos ni eventos cancelados.',
  'Cuentan: pronósticos de Prodec en eventos oficiales no cancelados y sin 2HG; aparece quien sumó puntos.',
  'Cuentan: logros desbloqueados en esta temporada por quienes jugaron algún evento sin 2HG, una vez por persona y logro. Los secretos que no desbloqueaste aparecen como ??????.',
  'Cuentan: eventos oficiales ya arrancados y no cancelados, incluidos los 2HG. Los que no tienen cubo o sede suman al total, pero a ningún renglón.',
] as const;

export type Duel = { first: string; second: string; firstPct: number; total: number; firstWins: number; secondWins: number };

function orient(p: RecapPairRaw): Duel {
  const aLeads = p.a_wins >= p.b_wins;
  const firstWins = aLeads ? p.a_wins : p.b_wins;
  const secondWins = aLeads ? p.b_wins : p.a_wins;
  return { first: aLeads ? p.a : p.b, second: aLeads ? p.b : p.a, firstPct: p.total > 0 ? firstWins / p.total : 0, total: p.total, firstWins, secondWins };
}

/** Páginas 5 y 6: top 3 (o menos). Cada par llega una sola vez; con `minGames` se descartan los que no llegan al mínimo. */
export function pickDuels(pairs: RecapPairRaw[], kind: 'lopsided' | 'close', minGames: number, limit = 3): Duel[] {
  const seen = new Set<string>();
  const duels = pairs
    .filter((p) => p.total >= minGames)
    .filter((p) => {
      const k = p.a < p.b ? `${p.a}|${p.b}` : `${p.b}|${p.a}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map(orient);
  const tie = (x: Duel, y: Duel) => y.total - x.total || (x.first + x.second).localeCompare(y.first + y.second);
  duels.sort(
    kind === 'lopsided'
      ? (x, y) => y.firstPct - x.firstPct || tie(x, y)
      : (x, y) => Math.abs(x.firstPct - 0.5) - Math.abs(y.firstPct - 0.5) || tie(x, y)
  );
  return duels.slice(0, limit);
}

/** Página 8: "1 h 42 min" / "42 min" (redondea al minuto). */
export function formatDuration(seconds: number): string {
  const mins = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export function sortLongest(rows: RecapLongestRaw[], limit = 5): RecapLongestRaw[] {
  return [...rows].sort((x, y) => y.seconds - x.seconds || x.match_id.localeCompare(y.match_id)).slice(0, limit);
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "15 ene" en hora de Buenos Aires (UTC-3 fijo). */
export function formatShortDateBa(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 60 * 60 * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Días que quedan (redondeo hacia arriba, mínimo 0). */
export function daysLeft(closesAtIso: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(closesAtIso).getTime() - now.getTime()) / 86_400_000));
}

/** Cabecera del wrap: una temporada cerrada queda disponible siempre (0182); sin cierre es la vista previa de la organización. */
export function untilLines(closedAtIso: string | null): [string, string] {
  if (!closedAtIso) return ['Vista previa', 'solo organización'];
  return ['Temporada cerrada', `el ${formatShortDateBa(closedAtIso)}`];
}

/** Días desde el cierre en los que el wrap avisa (puntito violeta) y el botón de la temporada va directo a él. */
export const RECAP_NOTICE_DAYS = 21;

/** ¿La temporada está cerrada hace RECAP_NOTICE_DAYS días o menos? (la regla de tiempo de la notificación). */
export function inRecapNoticeWindow(closedAtIso: string | null, now = Date.now()): boolean {
  if (!closedAtIso) return false;
  const closed = new Date(closedAtIso).getTime();
  return now >= closed && now - closed <= RECAP_NOTICE_DAYS * 24 * 60 * 60 * 1000;
}

export type SeasonDotTone = 'recap' | 'achievement' | null;

/** El puntito de un botón de temporada: el violeta del wrap tiene más jerarquía que el rojo de logros. */
export function seasonDotTone(recapUnseen: boolean, achievementsUnseen: boolean): SeasonDotTone {
  return recapUnseen ? 'recap' : achievementsUnseen ? 'achievement' : null;
}

/** Ancho relativo de una barra (0..1). */
export function barFraction(value: number, max: number): number {
  return max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
}

export const recapSeenKey = (userId: string, seasonId: string) => `season-recap-seen:${userId}:${seasonId}`;
