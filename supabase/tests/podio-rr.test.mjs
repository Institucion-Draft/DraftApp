// Podio (computePodium) de un todos contra todos sin top: métrica = enfrentamientos ganados (BO2: puntos), 2º/3º
// compartidos, y en vivo sólo se muestran los puestos irremediables. Transpila app/src/lib/podium.ts al vuelo.
// Uso:  cd supabase/tests && node podio-rr.test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../../app/node_modules/typescript');
const src = fs.readFileSync('../../app/src/lib/podium.ts', 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync('./_podium_tmp.mjs', out);
const { computePodium } = await import('./_podium_tmp.mjs');
fs.unlinkSync('./_podium_tmp.mjs');

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };

// Escenario "Fase2 RR ganados": 1>2 1>3 1>4 1>5 1>6 · 2>4 2>5 2>6 · 3>2 3>4 3>5. Sin jugar: 3-6, 4-5, 4-6, 5-6.
const played = [[1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [2, 4], [2, 5], [2, 6], [3, 2], [3, 4], [3, 5]];
const pending = [[3, 6], [4, 5], [4, 6], [5, 6]];
const mk = (n, extra = {}) => {
  const won = played.filter(([w]) => w === n).length;
  const completed = played.filter(([a, b]) => a === n || b === n).length;
  return { participantId: `p${n}`, userId: `u${n}`, name: `Prueba ${n}`, avatarUserId: `u${n}`, bo3Won: won, bo3Completed: completed,
    bo3WinRate: completed ? won / completed : 0, matchesWon: 0, matchesCompleted: 0, matchWinRate: 0, bo2Points: won * 3, ...extra };
};
const players = [1, 2, 3, 4, 5, 6].map((n) => mk(n));
const remain = (list) => list.map(([a, b]) => ({ participantAId: `p${a}`, participantBId: `p${b}`, isBlocked: false }));
const names = (st) => st.steps.map((s) => s.players.map((p) => p.name.replace('Prueba ', '')).sort().join('+') || '-').join(' / ');
const run = (status, rem, ps = players, fmt = 'bo3') =>
  computePodium(ps, remain(rem), ps.length, 'u1', null, null, null, null, null, null, 'round_robin', null, fmt, status, null);

console.log('# Concluido: se asignan todos; igual cantidad de ganados COMPARTE');
{
  const st = run('concluded', pending);
  ok(names(st) === '1 / 2+3 / 4+5', 'P2 y P3 (3 ganados) comparten el 2º; P4 y P5 el 3º; P6 (2 completados) afuera', names(st));
}

console.log('\n# En vivo: sólo lo irremediable');
{
  const st = run('playing', pending);
  // P3 termina con 3 o 4 ganados y P2 con 3: P3 es 2º (solo o compartido) en cualquier resultado => irremediable.
  // P2 puede quedar 2º (compartido) o 3º => no se muestra. El 3º queda vacío: ninguno lo tiene asegurado.
  ok(names(st) === '1 / 3 / -', 'sólo se muestra el 2º irremediable (P3); el 3º queda vacío; P2 no se muestra todavía', names(st));
}
{
  // Todo jugado salvo 4-5, 4-6, 5-6 (entre los de abajo) y 3-6 jugado ganando P3: P3 con 4 es 2º seguro; P2 es 3º seguro.
  const ps = [1, 2, 3, 4, 5, 6].map((n) => mk(n));
  ps[2] = { ...ps[2], bo3Won: 4, bo3Completed: 5, bo2Points: 12 };
  ps[5] = { ...ps[5], bo3Completed: 3 };
  const st = run('playing', [[4, 5], [4, 6], [5, 6]], ps);
  ok(names(st).startsWith('1 / 3 / 2'), 'P3 (4) es 2º y P2 (3) es 3º irremediables aunque falten cruces de los de abajo', names(st));
}
{
  // Un puesto asegurado y el otro no: se muestra sólo el asegurado.
  const ps = [1, 2, 3, 4, 5, 6].map((n) => mk(n));
  ps[2] = { ...ps[2], bo3Won: 5, bo3Completed: 5, bo2Points: 15 };
  // P2 y P4 con 2 ganados y su cruce pendiente: uno de los dos será 3º, pero ninguno lo tiene asegurado.
  const st = run('playing', [[2, 4]], ps.map((p, i) => (i === 1 || i === 3 ? { ...p, bo3Won: 2, bo3Completed: 4, bo2Points: 6 } : p)));
  ok(st.steps[1].players.map((p) => p.name).join() === 'Prueba 3', 'el 2º asegurado se muestra', names(st));
  ok(st.steps[2].players.length === 0, 'el 3º, que todavía puede cambiar, queda vacío', names(st));
}

console.log('\n# BO2: puntos');
{
  const mk2 = (n, pts, comp) => ({ ...mk(n), bo3Won: 0, bo3Completed: comp, bo2Points: pts });
  const ps = [mk2(1, 12, 4), mk2(2, 4, 3), mk2(3, 4, 3), mk2(4, 1, 3)];
  const st = computePodium(ps, [], 4, 'u1', null, null, null, null, null, null, 'round_robin', null, 'bo2', 'concluded', null);
  ok(names(st) === '1 / 2+3 / 4', 'BO2 concluido: igual cantidad de puntos comparte', names(st));
}

console.log('\n# Quien se fue no ocupa puesto');
{
  const ps = players.map((p, i) => (i === 1 ? { ...p, leftEventAt: '2026-01-01' } : p));
  const st = run('concluded', pending, ps);
  ok(names(st) === '1 / 3 / 4+5', 'Prueba 2 se fue: P3 queda 2º', names(st));
}

console.log(fails === 0 ? '\nTodo OK' : `\n${fails} FALLAS`);
process.exit(fails === 0 ? 0 : 1);
