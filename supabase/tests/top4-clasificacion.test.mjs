// Fase 2: clasificación al Top 4 de Liga + Top 4 y 5+ empatados por el 4º. TS puro (sin base).
// Uso:  cd supabase/tests && node --experimental-strip-types top4-clasificacion.test.mjs [ruta/a/podium_viejo.ts]
//   (con la ruta de un podium.ts viejo muestra cuántos torneos aleatorios rompía el código anterior)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const NEW = await import(pathToFileURL(path.resolve('../../app/src/lib/podium.ts')).href);
const OLD = process.argv[2] ? await import(pathToFileURL(path.resolve(process.argv[2])).href) : null;

let fails = 0;
const ok = (c, m, d) => { if (c) console.log('OK  ', m); else { fails++; console.log('FAIL', m, d !== undefined ? '-> ' + JSON.stringify(d) : ''); } };

/** Torneo todos contra todos BO1 a partir de una función de ganador. Devuelve inputs y results. */
function build(n, winner) {
  const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  const results = [];
  const pts = Object.fromEntries(ids.map((i) => [i, 0]));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const w = winner(ids[i], ids[j]);
    pts[w] += 1;
    results.push({ participantAId: ids[i], participantBId: ids[j], winnerParticipantId: w, isDraw: false, pointsA: w === ids[i] ? 1 : 0, pointsB: w === ids[j] ? 1 : 0 });
  }
  return { ids, results, inputs: ids.map((id) => ({ participantId: id, points: pts[id], leftEventAt: null })), pts };
}

/** Réplica pura de lo que hace computeAndCreateTop4Bracket con el estado actual (sin tocar la base). */
function select(M, t) {
  const cur = M.computeFinalStandingsWithTiebreakSplit(t.inputs, t.results);
  const standings = cur.standings;
  const group = cur.fourthPlaceTieGroup;
  if (group.length === 0) return { standings, group, top3: standings.slice(0, 3), dispute: [], direct: standings[3] ?? null, matches: [] };
  const top3 = standings.filter((p) => !group.includes(p)).slice(0, 3);
  const br = M.computeFourthPlaceTiebreakBracket(group, t.results);
  const dispute = [...new Set(br.matches.flatMap((m) => [m.a.participantId, m.b.participantId]).filter(Boolean))];
  return { standings, group, top3, dispute, direct: br.fourthPlaceParticipantId, matches: br.matches };
}

/** Invariante: quien la cascada deja 3º o arriba está adentro, y a la disputa sólo llegan empatados en puntos desde el 4º para abajo. */
function violations(M, t) {
  const s = select(M, t);
  const bad = [];
  if (s.top3.length !== 3 || s.top3.some((p, i) => p !== s.standings[i])) bad.push('top3 no es 1º-3º de la cascada');
  const p4 = t.pts[s.standings[3]];
  for (const g of s.group) if (t.pts[g] !== p4) bad.push('en la disputa alguien con otros puntos');
  for (const p of [...s.dispute, ...(s.direct ? [s.direct] : [])]) if (t.pts[p] < p4) bad.push('clasifica alguien con menos puntos que el 4º');
  if (s.group.length >= 5 && s.dispute.length !== 4) bad.push('5+: no juegan 4');
  return bad;
}

// ── 1. Barrido aleatorio ──────────────────────────────────────────────────────────────────────────────
console.log('\n== 1. Torneos aleatorios de 6 a 10 jugadores (BO1, semilla fija) ==');
let seed = 20240607;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
let total = 0, newBad = 0, oldBad = 0, with5 = 0, withGroup = 0;
for (let k = 0; k < 4000; k++) {
  const n = 6 + Math.floor(rnd() * 5);
  const r = new Map();
  const t = build(n, (a, b) => { const key = a + b; if (!r.has(key)) r.set(key, rnd() < 0.5 ? a : b); return r.get(key); });
  total++;
  const s = select(NEW, t);
  if (s.group.length > 0) withGroup++;
  if (s.group.length >= 5) with5++;
  if (violations(NEW, t).length) { newBad++; if (newBad <= 2) console.log('  ejemplo', JSON.stringify(violations(NEW, t))); }
  if (OLD && violations(OLD, t).length) oldBad++;
}
console.log(`INFO ${total} torneos; con empate por el 4º: ${withGroup}; con 5+ empatados: ${with5}${OLD ? `; el código ANTERIOR rompía el invariante en ${oldBad}` : ''}`);
ok(newBad === 0, 'el código nuevo cumple el invariante en todos los torneos', newBad);
ok(withGroup > 100 && with5 > 0, 'el barrido ejercita empates por el 4º y casos de 5+', { withGroup, with5 });
if (OLD) ok(oldBad > 0, 'y el código anterior sí lo rompía (el barrido detecta el bug)', oldBad);

// ── 2. Caso armado: el bug del Top 4 ─────────────────────────────────────────────────────────────────
console.log('\n== 2. Caso armado de 8 jugadores: nadie de más abajo entra al Top 4 ==');
{
  // p1 7-0, p2 6-1; p3,p4,p5 con 4 puntos (ciclo p3>p4>p5>p3); p6 con 1 punto... se busca un 3º arriba del corte empatado con el 4º.
  const rank = { p1: 100, p2: 90, p3: 50, p4: 50, p5: 50, p6: 10, p7: 5, p8: 1 };
  const cycle = { 'p3>p4': 1, 'p4>p5': 1, 'p5>p3': 1 };
  const t = build(8, (a, b) => {
    const k = `${a}>${b}`; if (cycle[k]) return a; const k2 = `${b}>${a}`; if (cycle[k2]) return b;
    return rank[a] >= rank[b] ? a : b;
  });
  const s = select(NEW, t);
  console.log('INFO', JSON.stringify({ standings: s.standings, pts: t.pts, grupo: s.group, top3: s.top3, disputa: s.dispute }));
  ok(!violations(NEW, t).length, 'sin violaciones', violations(NEW, t));
  ok(s.top3[0] === 'p1' && s.top3[1] === 'p2', '1º y 2º son p1 y p2', s.top3);
  ok(!s.top3.some((p) => ['p6', 'p7', 'p8'].includes(p)) && !s.dispute.some((p) => ['p6', 'p7', 'p8'].includes(p)), 'p6, p7 y p8 (menos puntos) no entran', s);
  if (OLD) console.log('INFO código anterior:', JSON.stringify(select(OLD, t).top3), 'violaciones:', JSON.stringify(violations(OLD, t)));
}

// ── 3. 5+ empatados por el 4º: juegan los 4 mejores ──────────────────────────────────────────────────
console.log('\n== 3. 5+ empatados por el 4º: los 4 mejores de la cascada juegan semis + final ==');
{
  // 9 jugadores: p1,p2,p3 arriba; p4..p8 EXACTAMENTE con los mismos puntos entre sí por ciclo (cada uno vence a 2 de los otros 4); p9 último.
  const top = ['p1', 'p2', 'p3'];
  const mid = ['p4', 'p5', 'p6', 'p7', 'p8'];
  const t = build(9, (a, b) => {
    if (top.includes(a) && !top.includes(b)) return a;
    if (top.includes(b) && !top.includes(a)) return b;
    if (top.includes(a) && top.includes(b)) return a < b ? a : b;
    if (a === 'p9') return b; if (b === 'p9') return a;
    const ia = mid.indexOf(a), ib = mid.indexOf(b);
    const d = (ib - ia + 5) % 5;            // torneo circular: cada uno vence a los 2 siguientes
    return d === 1 || d === 2 ? a : b;
  });
  const s = select(NEW, t);
  console.log('INFO', JSON.stringify({ pts: t.pts, grupo: s.group, top3: s.top3, disputa: s.dispute, partidos: s.matches.length }));
  ok(s.group.length === 5, 'hay 5 empatados por el 4º', s.group);
  ok(s.direct === null && s.matches.length === 3, 'ya no entra el primero directo: hay semis + final (3 partidos)', { direct: s.direct, partidos: s.matches.length });
  ok(s.dispute.length === 4 && s.dispute.every((p) => s.group.includes(p)), 'juegan 4 de los 5 empatados', s.dispute);
  const fifth = s.group.find((p) => !s.dispute.includes(p));
  ok(fifth && s.group.indexOf(fifth) === 4, 'el que queda afuera es el 5º de la cascada', { fifth, grupo: s.group });
  ok(s.matches.filter((m) => m.round === 1).length === 2 && s.matches.filter((m) => m.round === 2).length === 1 && s.matches[2].winnerAdvancesTo === 'final_4th', 'estructura: dos semis en paralelo (1º-4º y 2º-3º) y final por el 4º puesto');
  ok(JSON.stringify(s.top3) === JSON.stringify(top), 'el top 3 es p1, p2 y p3', s.top3);
  if (OLD) { const o = select(OLD, t); console.log('INFO código anterior: directo =', o.direct, 'partidos =', o.matches.length); }
  // Con 4 empatados todo sigue igual que antes (semis 1º-4º y 2º-3º, final).
  const u = (g) => M => 0;
  const bracket4 = NEW.computeFourthPlaceTiebreakBracket(s.group.slice(0, 4), t.results);
  ok(bracket4.matches.length === 3, 'con 4 empatados sigue siendo semis + final', bracket4.matches.length);
}

// ── 4. Liberación con pendientes (0170) con 5+ ───────────────────────────────────────────────────────
console.log('\n== 4. evaluatePendingRelease: con 5+ empatados ya no hay "directo" ==');
{
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'];
  const top = ['p1', 'p2', 'p3']; const mid = ['p4', 'p5', 'p6', 'p7', 'p8'];
  const pairings = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = ids[i], b = ids[j];
    let w;
    if (top.includes(a) && !top.includes(b)) w = a; else if (top.includes(b) && !top.includes(a)) w = b;
    else if (top.includes(a) && top.includes(b)) w = a;
    else if (a === 'p9') w = b; else if (b === 'p9') w = a;
    else { const d = (mid.indexOf(b) - mid.indexOf(a) + 5) % 5; w = d === 1 || d === 2 ? a : b; }
    pairings.push({ participantAId: a, participantBId: b, winnerParticipantId: w, isDraw: false, gamesA: w === a ? 1 : 0, gamesB: w === b ? 1 : 0 });
  }
  const res = NEW.evaluatePendingRelease(ids.map((participantId) => ({ participantId })), pairings, 'bo1', 3);
  console.log('INFO', JSON.stringify(res));
  ok(res.released === true && res.tiedIds.length === 5 && res.qualifiedIds.length === 3, 'clasifican 3 y los 5 empatados quedan para el desempate', res);
}

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
