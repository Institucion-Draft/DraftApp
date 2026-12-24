// Prueba (PGlite, cadena REAL) de manual_ops/diagnostico_podio_concluir/reconstruir_siembra_desempate_SOLO_LECTURA.sql:
// compara su orden con rankRoundRobinBo1Standings (podium.ts, la funcion real) sobre torneos aleatorios de 4 jugadores
// con los mismos puntos. Uso: cd supabase/tests && node siembra-desempate-reconstruccion.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';
import { rankRoundRobinBo1Standings, buildGameWinrateMap } from '../../app/src/lib/podium.ts';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };
const SQL0 = fs.readFileSync(new URL('../manual_ops/diagnostico_podio_concluir/reconstruir_siembra_desempate_SOLO_LECTURA.sql', import.meta.url), 'utf8');

const db = await newDb();
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) sql = sql.replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER').replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
}
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const WS = '804dbb96-c97d-4be5-a017-691657d5ece0';
const u = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Esteban', 'Juanma', 'Juan', 'Martin', 'Otro', 'Otro2'];
for (let i = 1; i <= 6; i++) await db.query(`insert into auth.users (id,email,raw_user_meta_data) values ($1,$2,$3)`, [u(i), `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i - 1] })]);
await db.query(`insert into public.workspaces (id,name,slug,created_by) values ($1,'WS uno','ws-uno',$2)`, [WS, u(1)]);

let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

let distintos = 0, ciclos = 0;
for (let t = 0; t < 40; t++) {
  const nombre = `Draft traicion ${t}`;
  const E = (await one(`insert into public.draft_events (workspace_id,name,scheduled_for,created_by,competition_format,match_format,status,is_official) values ($1,$2,'2026-12-01',$3,'round_robin','bo3','playing',true) returning id`, [WS, nombre, u(1)])).id;
  const p = [];
  for (let i = 1; i <= 6; i++) p[i] = (await one(`insert into public.event_participants (event_id,user_id,role) values ($1,$2,'player') returning id`, [E, u(i)])).id;
  const pairings = [], matches = [];
  for (let a = 1; a <= 6; a++) for (let b = a + 1; b <= 6; b++) {
    const [lo, hi] = p[a] < p[b] ? [p[a], p[b]] : [p[b], p[a]];
    const pid = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [E, lo, hi])).id;
    const winner = rnd() < 0.5 ? p[a] : p[b];
    const loser = winner === p[a] ? p[b] : p[a];
    const juegos = rnd() < 0.5 ? [winner, winner] : (rnd() < 0.5 ? [winner, loser, winner] : [loser, winner, winner]);
    let n = 0;
    for (const gw of juegos) { n += 1; await db.query(`insert into public.matches (pairing_id, match_number, match_type, status, winner_participant_id, started_at, ended_at) values ($1,$2,'draft','completed',$3,'2026-12-01 21:00:00-03','2026-12-01 21:30:00-03')`, [pid, n, gw]); matches.push({ pairing_id: pid, winner_participant_id: gw, status: 'completed', match_type: 'draft' }); }
    await db.query(`update public.pairings set official_winner_participant_id=$2 where id=$1`, [pid, winner]);
    pairings.push({ id: pid, participant_a_id: lo, participant_b_id: hi, winnerParticipantId: winner });
  }
  const g = (await one(`insert into public.event_tiebreak_groups (event_id, group_type, group_origin, status, round_number) values ($1,'fourth_place','round_robin_first_place','active',1) returning id`, [E])).id;
  for (let i = 1; i <= 4; i++) await db.query(`insert into public.event_tiebreak_group_participants (group_id, participant_id, user_id, seed) values ($1,$2,$3,$4)`, [g, p[i], u(i), i]);

  // JS real: todos con los mismos puntos => resolveTieGroup sobre el grupo entero.
  const gw = buildGameWinrateMap(p.slice(1), pairings, matches);
  const wins = (id) => pairings.filter((x) => x.winnerParticipantId === id).length;
  const orden = rankRoundRobinBo1Standings(
    p.slice(1).map((id, k) => ({ participantId: id, points: k < 4 ? 99 : wins(id) })),
    pairings.map((x) => ({ participantAId: x.participant_a_id, participantBId: x.participant_b_id, winnerParticipantId: x.winnerParticipantId, isDraw: false, pointsA: x.winnerParticipantId === x.participant_a_id ? 1 : 0, pointsB: x.winnerParticipantId === x.participant_b_id ? 1 : 0 })),
    gw
  );
  const rows = await q(SQL0.replace('%traici%', nombre));
  const sqlOrden = rows.map((r) => r.jugador);
  const jsOrden = orden.map((id) => NAMES[p.indexOf(id) - 1]).filter((n) => NAMES.indexOf(n) < 4);
  const igual = JSON.stringify(sqlOrden) === JSON.stringify(jsOrden);
  if (!igual) ok(false, `torneo ${t}`, { sql: sqlOrden, js: jsOrden, como: rows.map((r) => r.como_se_separo) });
  else { if (rows.some((r) => r.como_se_separo.includes('ciclo'))) ciclos += 1; if (rows.some((r) => r.como_se_separo.includes('HASH'))) distintos += 1; }
  await db.query(`update public.draft_events set deleted_at=now() where id=$1`, [E]);
}
ok(fails === 0, '40 torneos aleatorios: el orden SQL coincide con resolveTieGroup real');
console.log(`(${ciclos} con ciclo, ${distintos} resueltos por hash)`);
console.log(fails === 0 ? '\nTodo OK' : `\n${fails} FALLO(S)`);
process.exit(fails ? 1 : 0);
