// Valida que los ejemplos de app/src/screens/rules/mockData.ts salgan de torneos reales.
// Liga (todos contra todos, BO1/BO3): N jugadores, N(N-1)/2 cruces, todos con PJ = N-1, suma de ganados = cruces y existe un torneo con esos
// ganados (condición de Landau). Suizo: partidas ganadas = perdidas, puntos = 3*(PG + byes) (BO2: 3*PG + PE + 2*byes).
// node --experimental-strip-types app/scripts/rules-mockdata.test.mjs
import * as M from '../src/screens/rules/mockData.ts';
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'OK   ' : 'FAIL ') + m); };

const landau = (wins) => { const a = [...wins].sort((x, y) => x - y); let s = 0; for (let k = 1; k <= a.length; k++) { s += a[k - 1]; if (s < (k * (k - 1)) / 2) return false; } return s === (a.length * (a.length - 1)) / 2; };
// Tablas completas de una liga (todos juegan todo).
const FULL = ['SECTION1_BO1_ROWS', 'SECTION1_BO3_ROWS', 'SECTION2_TOP4_ROWS', 'SECTION5_CASE2_ROWS', 'SECTION5_CASE3_ROWS', 'SECTION5_CASE4_ROWS', 'SECTION5_CASE5PLUS_ROWS',
  'SECTION6_CASE2_ROWS', 'SECTION6_CASE3_ROWS', 'SECTION6_CASE4_ROWS', 'SECTION6_CASE5PLUS_ROWS', 'SECTION6_THIRD_PLACE_TIE_ROWS', 'CONCLUDE_RR_SHARED_ROWS', 'CONCLUDE_RR_LEAVER_ROWS', 'CONCLUDE_TOP4_SEEDED_ROWS'];
for (const name of FULL) {
  const rows = M[name]; const n = rows.length;
  ok(rows.every((r) => r.pj === n - 1), `${name}: ${n} jugadores, todos con PJ = ${n - 1}`);
  ok(landau(rows.map((r) => r.pg)), `${name}: ganados ${rows.map((r) => r.pg).join('+')} = ${(n * (n - 1)) / 2} y existe un torneo así`);
  ok(rows.every((r, i) => i === 0 || r.pg <= rows[i - 1].pg), `${name}: ordenada por ganados`);
}
// Copa: 8 jugadores en 2 zonas de 4 (3 cruces de zona) + 1 cuarto ganado.
for (const [name, extra] of [['CONCLUDE_CUP_ROWS', null], ['CONCLUDE_CUP3_ROWS', null]]) {
  const rows = M[name];
  ok(rows.every((r) => r.pj === 4 && r.pg >= 1 && r.pg <= 4), `${name}: 3 cruces de zona + 1 cuarto (PJ 4, ganó su cuarto)`);
}
// Suizo.
const sw = (name, bo2) => {
  const rows = M[name]; const n = rows.length;
  const W = rows.reduce((s, r) => s + r.pg, 0); const L = rows.reduce((s, r) => s + r.pp, 0); const E = rows.reduce((s, r) => s + r.pe, 0);
  ok(W === L, `${name}: ganadas ${W} = perdidas ${L}`);
  ok(E % 2 === 0, `${name}: empates ${E} (par)`);
  const rounds = rows.reduce((s, r) => s + r.pg + r.pe + r.pp, 0) / (n - 1); // n impar: un bye por ronda => (n-1) jugadores por ronda
  const byes = rows.map((r) => (bo2 ? r.pts - 3 * r.pg - r.pe : r.pts - 3 * r.pg) / (bo2 ? 2 : 3));
  ok(byes.every((b) => Number.isInteger(b) && b >= 0 && b <= 1), `${name}: byes por jugador ${byes.join(',')} (cada uno 0 o 1)`);
  ok(byes.reduce((a, b) => a + b, 0) === rounds, `${name}: un bye por ronda (${rounds} rondas, ${byes.reduce((a, b) => a + b, 0)} byes)`);
  ok(rows.every((r, i) => r.pg + r.pe + r.pp + byes[i] === rounds), `${name}: cada jugador completó las ${rounds} rondas`);
  ok(Number.isInteger(rounds), `${name}: ${rounds} rondas`);
  ok((rows.reduce((s, r) => s + r.pg + r.pe + r.pp, 0)) / 2 === ((n - 1) / 2) * rounds, `${name}: ${((n - 1) / 2) * rounds} partidas por ${rounds} rondas de ${n} jugadores`);
};
sw('SWISS_SECTION1_BO13_ROWS', false); sw('SWISS_SECTION1_BO2_ROWS', true); sw('SWISS_SECTION3_TOP4_ROWS', false);
console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
