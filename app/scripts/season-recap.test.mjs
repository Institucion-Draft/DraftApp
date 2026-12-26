// Tests de la lógica pura del Resumen de temporada (app/src/lib/seasonRecap.ts). node app/scripts/season-recap.test.mjs
import {
  rankPlayers, rankProdec, rankByValue, buildWinrateRows, buildColorRows, pickDuels, formatDuration,
  sortLongest, daysLeft, untilLines, inRecapNoticeWindow, seasonDotTone, RECAP_NOTICE_DAYS, formatShortDateBa, barFraction, RECAP_ACCENTS, RECAP_PAGE_COUNT,
  pickTopCombos, topWithTies, rankPerDraft, rankLifeRatio, topAchievementPlayers, topAchievements, topPlaces, RECAP_NOTES,
} from '../src/lib/seasonRecap.ts';

let fails = 0;
const ok = (c, m) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m); };
const names = { a: 'Ana', b: 'Beto', c: 'Caro', d: 'Dani' };
const nameOf = (id) => names[id] ?? id;
const rk = (user_id, points, first = 0, second = 0, third = 0) => ({ user_id, points, first, second, third, c_first: 0, c_second: 0, c_third: 0 });

// Página 1
ok(rankPlayers([rk('a', 10), rk('b', 30), rk('c', 20)], nameOf).map((r) => r.user_id).join('') === 'bca', 'ranking por puntos');
ok(rankPlayers([rk('a', 10, 0, 1), rk('b', 10, 1), rk('c', 10, 0, 1, 1)], nameOf).map((r) => r.user_id).join('') === 'bca', 'empate: copas 1.º, 2.º, 3.º');
ok(rankPlayers([rk('b', 5), rk('a', 5)], nameOf).map((r) => r.user_id).join('') === 'ab', 'empate total: nombre');
ok(RECAP_ACCENTS.length === RECAP_PAGE_COUNT, 'un color de acento por página');

// Página 9
const pr = rankProdec([{ user_id: 'a', points: 0, first: 0, second: 0, third: 0 }, { user_id: 'b', points: 5, first: 1, second: 0, third: 0 }, { user_id: 'c', points: 9, first: 0, second: 1, third: 0 }], nameOf);
ok(pr.map((r) => r.user_id).join('') === 'cb', 'prodec: sin puntos 0, por puntos');

// Páginas 2 y 7
ok(rankByValue([{ user_id: 'a', v: 3 }, { user_id: 'b', v: 3 }, { user_id: 'c', v: 9 }], (r) => r.v, nameOf).map((r) => r.user_id).join('') === 'cab', 'valor desc, desempate por nombre');

// Página 3
const wr = buildWinrateRows([
  { user_id: 'a', pairings_won: 1, pairings_lost: 1, games_won: 9, games_lost: 1, events: 2 },
  { user_id: 'b', pairings_won: 3, pairings_lost: 1, games_won: 3, games_lost: 3 },
  { user_id: 'c', pairings_won: 0, pairings_lost: 0, games_won: 0, games_lost: 0 },
  { user_id: 'd', pairings_won: 2, pairings_lost: 2, games_won: 1, games_lost: 3 },
], nameOf);
ok(wr.map((r) => r.user_id).join('') === 'bdac', 'winrate por enfrentamientos; empate -> más enfrentamientos');
ok(wr[0].pairingsPct === 0.75 && wr[0].pairingsTotal === 4 && wr[0].gamesTotal === 6, 'pct y totales');
ok(wr[3].pairingsPct === 0 && wr[3].gamesPct === 0, 'sin datos: 0 %, no NaN');

// Color de siempre: empates sin desempate
const cr = buildColorRows(
  [
    { user_id: 'a', color: 'R', events: 4 }, { user_id: 'a', color: 'B', events: 4 }, { user_id: 'a', color: 'G', events: 2 },
    { user_id: 'b', color: 'G', events: 3 }, { user_id: 'b', color: 'W', events: 3 }, { user_id: 'b', color: 'U', events: 3 },
    { user_id: 'c', color: 'C', events: 9 },
    { user_id: 'd', color: 'C', events: 3 }, { user_id: 'd', color: 'U', events: 1 },
  ],
  [{ user_id: 'a', events: 8 }, { user_id: 'b', events: 6 }, { user_id: 'c', events: 9 }, { user_id: 'd', events: 4 }],
  nameOf
);
const row = (id) => cr.find((r) => r.user_id === id);
ok(row('a').colors.join('') === 'BR', 'empate doble: van los dos, en orden canónico');
ok(row('b').colors.join('') === 'WUG', 'empate triple: van los tres');
ok(!row('c') && row('d').colors.join('') === 'U', 'el incoloro (C) se excluye');
ok(row('a').pct === 0.5 && row('a').events === 4 && row('a').totalEvents === 8, 'N de M eventos y %');
ok(cr.map((r) => r.user_id).join('') === 'abd', 'orden por eventos con ese color (4,3,1)');
ok(buildColorRows(['W', 'U', 'B', 'R', 'G'].map((color) => ({ user_id: 'a', color, events: 2 })), [], nameOf)[0].colors.length === 5, 'hasta 5 empatados');

// Combinaciones
const cb = pickTopCombos([
  { combo: 'WU', decks: 9, events: 5 }, { combo: 'BR', decks: 7, events: 4 }, { combo: 'G', decks: 6, events: 6 },
  { combo: 'UB', decks: 5, events: 3 }, { combo: 'RG', decks: 3, events: 2 }, { combo: 'WG', decks: 3, events: 3 },
  { combo: 'WB', decks: 2, events: 2 },
], 40);
ok(cb.length === 6 && cb[5].decks === 3 && cb[4].combo === 'WG', 'top 5 con los empatados del último puesto');
ok(cb[0].pct === 9 / 40 && cb[0].colors.join('') === 'WU', '% sobre el total de mazos y colores');
ok(pickTopCombos([], 0).length === 0, 'sin mazos');
ok(topWithTies([3, 2, 1], 5, (v) => v).length === 3 && topWithTies([3, 2, 1, 1], 2, (v) => v).length === 2, 'topWithTies sin empate en el corte');

// Rédito por draft
const pd = rankPerDraft([
  { user_id: 'a', points: 10, drafts: 4 }, { user_id: 'b', points: 6, drafts: 2 }, { user_id: 'c', points: 9, drafts: 0 },
  { user_id: 'd', points: 5, drafts: 2 },
], nameOf);
ok(pd.map((r) => r.user_id).join('') === 'bad', 'orden por puntos/drafts; empate por puntos; drafts 0 afuera');

// Recolección vital
const lr = rankLifeRatio([
  { user_id: 'a', lives: 100, games: 20 }, { user_id: 'b', lives: 60, games: 6 }, { user_id: 'c', lives: 0, games: 0 },
  { user_id: 'd', lives: 0, games: 3 },
], nameOf);
ok(lr.map((r) => r.user_id).join('') === 'bad' && lr[0].ratio === 10, 'orden por ratio; sin partidas afuera');

// Logros
const ap = topAchievementPlayers([
  { user_id: 'a', count: 5 }, { user_id: 'b', count: 4 }, { user_id: 'c', count: 2 }, { user_id: 'd', count: 2 }, { user_id: 'e', count: 1 },
], nameOf);
ok(ap.map((r) => r.user_id).join('') === 'abcd', 'top 3 jugadores con empate en el 3.º');
const ta = topAchievements([1, 2, 3, 4, 5, 6].map((i) => ({ id: 'l' + i, code: 'c', name: 'n', sort_order: 10 - i, holders: i < 3 ? 1 : i })), 12);
ok(ta.length === 5 && ta[0].id === 'l6' && ta[0].pct === 0.5, 'top 5 logros con %');
ok(ta[4].id === 'l2', 'empate de logros: orden del catálogo');

// Cubos y sedes
const tp = topPlaces([{ id: '1', name: 'Zeta', events: 3 }, { id: '2', name: 'Alfa', events: 3 }, { id: '3', name: 'Beta', events: 8 }], 16);
ok(tp.map((r) => r.id).join('') === '321' && tp[0].pct === 0.5, 'cubos/sedes: orden y % sobre el total de eventos');
ok(RECAP_NOTES.length === RECAP_PAGE_COUNT && RECAP_NOTES.every((n) => n.startsWith('Cuentan: ')), 'una nota "Cuentan:" por página');

// Páginas 5 y 6
const pairs = [
  { a: 'a', b: 'b', total: 10, a_wins: 9, b_wins: 1 },
  { a: 'c', b: 'd', total: 8, a_wins: 1, b_wins: 7 },
  { a: 'a', b: 'c', total: 12, a_wins: 6, b_wins: 6 },
  { a: 'b', b: 'c', total: 9, a_wins: 5, b_wins: 4 },
  { a: 'a', b: 'd', total: 7, a_wins: 7, b_wins: 0 },
  { b: 'a', a: 'b', total: 10, a_wins: 1, b_wins: 9 },
];
const lop = pickDuels(pairs, 'lopsided', 8);
ok(lop.length === 3 && lop[0].first === 'a' && lop[0].second === 'b' && lop[0].firstPct === 0.9, 'abultados: el dominante va primero');
ok(lop[1].first === 'd' && lop[1].second === 'c', 'abultados: orienta al ganador aunque sea el "b"');
ok(!lop.some((d) => d.total < 8), 'respeta el mínimo de partidas');
ok(pickDuels(pairs, 'lopsided', 8).filter((d) => [d.first, d.second].sort().join('') === 'ab').length === 1, 'cada par una sola vez');
const cl = pickDuels(pairs, 'close', 8);
ok(cl[0].total === 12 && cl[0].firstPct === 0.5, 'reñidos: el más cercano a 50 %');
ok(cl[1].first === 'b' && cl[1].second === 'c', 'reñidos: segundo por cercanía');
ok(pickDuels(pairs, 'close', 8, 1)[0].total === 12, 'limit');
ok(pickDuels([pairs[0]], 'close', 8).length === 1 && pickDuels([], 'close', 8).length === 0, 'menos de 3 si no hay suficientes');
ok(pickDuels([{ a: 'a', b: 'b', total: 12, a_wins: 6, b_wins: 6 }, { a: 'c', b: 'd', total: 8, a_wins: 4, b_wins: 4 }], 'close', 8)[0].first === 'a', 'empate de cercanía: más partidas primero');

// Página 8
ok(formatDuration(102 * 60) === '1 h 42 min' && formatDuration(59 * 60 + 40) === '1 h 0 min' && formatDuration(42 * 60) === '42 min', 'formato de duración');
const lg = sortLongest([1, 2, 3, 4, 5, 6, 7].map((i) => ({ match_id: 'm' + i, seconds: i * 100, a: 'a', b: 'b', phase: 'x', event_name: 'e' })));
ok(lg.length === 5 && lg[0].seconds === 700, 'top 5 por duración');

// Fechas
const closes = '2027-01-16T02:00:00Z'; // 15 ene 23:00 en Buenos Aires
ok(formatShortDateBa(closes) === '15 ene', 'fecha corta en hora de Buenos Aires');
ok(daysLeft(closes, new Date('2026-12-12T02:00:00Z')) === 35, 'días que quedan');
ok(daysLeft(closes, new Date('2027-02-01T00:00:00Z')) === 0, 'nunca negativo');
ok(untilLines(closes).join('|') === 'Temporada cerrada|el 15 ene', 'cabecera: temporada cerrada, sin tope');
ok(untilLines(null).join('|') === 'Vista previa|solo organización', 'cabecera de la vista previa');

// Notificación del wrap: cerrada, <= 21 días desde closed_at
const DAY = 86_400_000;
const closedAt = '2027-01-10T12:00:00Z';
const t0 = new Date(closedAt).getTime();
ok(RECAP_NOTICE_DAYS === 21, 'ventana de aviso de 21 días');
ok(inRecapNoticeWindow(closedAt, t0), 'aviso: el mismo instante del cierre');
ok(inRecapNoticeWindow(closedAt, t0 + 20 * DAY), 'aviso: a los 20 días');
ok(inRecapNoticeWindow(closedAt, t0 + 21 * DAY), 'aviso: a los 21 días justos todavía');
ok(!inRecapNoticeWindow(closedAt, t0 + 21 * DAY + 1), 'sin aviso: pasados los 21 días');
ok(!inRecapNoticeWindow(null, t0), 'sin aviso: temporada sin cerrar');
ok(!inRecapNoticeWindow(closedAt, t0 - 1), 'sin aviso: antes del cierre (reloj raro)');
ok(!inRecapNoticeWindow('2026-06-21T03:00:00Z', new Date('2026-12-26T12:00:00Z').getTime()), 'Otoño 2026: cerrada hace > 21 días, sin aviso');

// Puntito: el violeta del wrap le gana al rojo de logros
ok(seasonDotTone(true, true) === 'recap', 'wrap y logros sin ver: violeta');
ok(seasonDotTone(true, false) === 'recap', 'solo wrap: violeta');
ok(seasonDotTone(false, true) === 'achievement', 'solo logros: rojo');
ok(seasonDotTone(false, false) === null, 'nada sin ver: sin puntito');
ok(barFraction(5, 10) === 0.5 && barFraction(5, 0) === 0 && barFraction(20, 10) === 1, 'fracción de barra');

if (fails) { console.log(`\n${fails} fallas`); process.exit(1); }
console.log('\nTodo OK');
