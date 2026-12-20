// Tests de la liberación con cruces pendientes irrelevantes (app/src/lib/podium.ts, evaluatePendingRelease).
// node app/scripts/rr-release.test.mjs
import { evaluatePendingRelease } from '../src/lib/podium.ts';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra ? '  -> ' + JSON.stringify(extra) : '')); };

const players = (ids) => [...ids].map((participantId) => ({ participantId, leftEventAt: null }));
/** 'AB' = A le ganó a B; 'A?B' = pendiente; 'A=B' = empate BO2. */
const pairings = (list, format = 'bo3') =>
  list.map((s) => {
    const a = s[0];
    const b = s[s.length - 1];
    const pending = s[1] === '?';
    const draw = s[1] === '=';
    const need = format === 'bo1' ? 1 : 2;
    return {
      participantAId: a, participantBId: b, winnerParticipantId: pending || draw ? null : a, isDraw: draw,
      gamesA: pending ? 0 : draw ? 1 : need, gamesB: draw ? 1 : 0,
    };
  });
const set = (xs) => [...xs].sort().join('');
const run = (ids, list, cut, format = 'bo3') => evaluatePendingRelease(players(ids), pairings(list, format), format, cut);

// E=Eli M=Martín T=To S=Esteban K=Karen
const base = ['ET', 'ES', 'EK', 'ME', 'MS', 'MK', 'TM', 'TK'];
ok(!run('EMTSK', [...base, 'S?T', 'S?K'], 0).released, 'To pendiente relevante: no se libera');
let r = run('EMTSK', [...base, 'ST', 'S?K'], 0);
ok(r.released && r.hasPending && set(r.tiedIds) === 'EM', 'Esteban/Karen irrelevante: se libera Eli-Martín', r);
ok(!run('EMTSK', [...base, 'S?T', 'SK'], 0).released, 'pendiente relevante solo: no se libera');
r = run('EMTSK', [...base, 'ST', 'SK'], 0);
ok(r.released && !r.hasPending && set(r.tiedIds) === 'EM', 'sin pendientes: igual que siempre', r);

// Corte del top 4 (orden A>B>C>D>E>F)
const t4 = ['AC', 'AD', 'AE', 'AF', 'BC', 'BD', 'BE', 'BF', 'CD', 'CF', 'DE', 'DF', 'EF'];
ok(!run('ABCDEF', [...t4, 'A?B', 'C?E'], 3).released, 'C/E mueve el corte: no se libera');
r = run('ABCDEF', [...t4, 'A?B', 'CE'], 3);
ok(r.released && set(r.qualifiedIds) === 'ABCD' && r.tiedIds.length === 0, 'A/B irrelevante (los dos clasificados): se libera', r);
r = run('ABCDEF', ['AB', ...t4, 'C?E'].filter((x) => x !== 'C?E').concat('CE'), 3);
ok(r.released && !r.hasPending, 'todo jugado: se libera');

// Empate BO2: el empate 1-1 es un resultado más a considerar
r = run('ABC', ['AB', 'AC', 'B?C'], 0, 'bo2');
ok(r.released && set(r.qualifiedIds) === 'A', 'BO2: líder inalcanzable', r);
ok(!run('ABC', ['A=B', 'AC', 'B?C'], 0, 'bo2').released, 'BO2: B puede igualar a A');

// Dos pendientes irrelevantes por separado pero relevantes juntos
ok(!run('ABCD', ['AB', 'AC', 'A?D', 'BC', 'BD', 'CD'], 0).released, 'líder con pendiente que puede perder: no se libera');

// Los que se fueron: su cruce entre sí no frena
const gone = players('ABCD').map((p) => ({ ...p, leftEventAt: 'CD'.includes(p.participantId) ? '2026-10-01' : null }));
ok(evaluatePendingRelease(gone, pairings(['AB', 'AC', 'AD', 'BC', 'BD', 'C?D']), 'bo3', 0).released, 'pendiente entre dos que se fueron: no frena');

// Demasiadas combinaciones: se considera relevante
const many = 'ABCDEFGHIJ';
const all = [];
for (let i = 0; i < many.length; i++) for (let j = i + 1; j < many.length; j++) all.push(`${many[i]}?${many[j]}`);
const t0 = Date.now();
ok(!run(many, all, 3).released && Date.now() - t0 < 2000, 'arranque del torneo: no se libera y no enumera de más');

if (fails) { console.log(`\n${fails} fallas`); process.exit(1); }
console.log('\nTodo OK');
