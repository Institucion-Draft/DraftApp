// Fase 5: el podio de Suizo + Top 4 no muestra nada hasta que existe el bracket (igual que Liga + Top 4).
// node --experimental-strip-types app/scripts/podium-swiss.test.mjs
import { computePodium } from '../src/lib/podium.ts';

let fails = 0;
const ok = (c, m) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m); };
const mk = (i, won, completed) => ({
  participantId: 'p' + i, userId: 'u' + i, name: 'J' + i, avatarUserId: 'u' + i,
  bo3Won: won, bo3Completed: completed, bo3WinRate: completed ? won / completed : 0,
  matchesWon: won, matchesCompleted: completed, matchWinRate: completed ? won / completed : 0, bo2Points: won * 3,
});
const players = [mk(1, 3, 3), mk(2, 2, 3), mk(3, 2, 3), mk(4, 1, 3), mk(5, 1, 3), mk(6, 0, 3)];
const empty = (ps) => ps.steps.every((s) => s.players.length === 0);
const firstIds = (ps) => ps.steps[0].players.map((p) => p.participantId).join(',');
const pend = [{ participantAId: 'p1', participantBId: 'p2', isBlocked: false }];

// computePodium(players, remaining, total, champion, group, tbMatches, decidedBy, polemica, recog, bracket, format, topSize, matchFormat, status, finalPending)
const run = (o = {}) =>
  computePodium(o.players ?? players, o.remaining ?? [], 6, o.champion ?? null, o.group ?? null, [], o.decidedBy ?? null, null, null, o.bracket ?? [],
    o.format ?? 'swiss', 'topSize' in o ? o.topSize : 4, o.matchFormat ?? 'bo1', 'status' in o ? o.status : 'playing');

console.log('== Suizo + Top 4 sin bracket: podio vacío ==');
for (const [label, o] of [
  ['rondas en curso (hay cruces pendientes)', { remaining: pend }],
  ['rondas terminadas, bracket todavía sin armar', {}],
  ['evento completed sin bracket', { status: 'completed' }],
  ['evento concluded sin bracket (trunco)', { status: 'concluded' }],
  ['BO3', { matchFormat: 'bo3' }],
  ['BO2', { matchFormat: 'bo2' }],
]) {
  const p = run(o);
  ok(empty(p) && p.isFinal === false, 'Suizo ' + label + ': sin 1º, 2º ni 3º');
  ok(p.spectators.length === players.length, '   y todos quedan como espectadores');
}

console.log('\n== Con el bracket armado el podio sale del bracket ==');
const group = {
  id: 'g1', group_type: 'bracket', round_number: 1, group_origin: 'swiss_topcut', champion_user_id: null,
  participants: [1, 2, 3, 4].map((i) => ({ participant_id: 'p' + i, user_id: 'u' + i, seed: i })),
};
ok(empty(run({ group })), 'bracket sin campeón todavía: sigue vacío');
const withChamp = run({
  group: { ...group, champion_user_id: 'u2' },
  bracket: [
    { bracket_phase: 'final', participant_a_id: 'p1', participant_b_id: 'p2', winner_participant_id: 'p2' },
    { bracket_phase: 'third_place', participant_a_id: 'p3', participant_b_id: 'p4', winner_participant_id: 'p3' },
  ],
});
ok(firstIds(withChamp) === 'p2' && withChamp.steps[1].players[0].participantId === 'p1' && withChamp.steps[2].players[0].participantId === 'p3', 'final y 3er puesto resueltos: 1º p2, 2º p1, 3º p3');

console.log('\n== Lo demás no cambia ==');
ok(empty(run({ format: 'round_robin' })), 'Liga + Top 4 sin bracket: sigue vacío (ya era así)');
const noTop = run({ topSize: null, status: 'completed', champion: 'u1', decidedBy: 'tiebreak' });
ok(firstIds(noTop) === 'p1', 'Suizo SIN top (top_size null) con campeón: el podio sale de la tabla como siempre');
const noTopPending = run({ topSize: null, remaining: pend });
ok(noTopPending.steps.length === 3, 'Suizo sin top con cruces pendientes: se calcula como siempre (no se oculta)');
const cup = run({ format: 'knockout', topSize: null });
ok(empty(cup), 'Copa sin llaves: vacío (ya era así)');

console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
