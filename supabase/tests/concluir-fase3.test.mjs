// 0186 (fase 3 de docs/concluir-posiciones-plan.md): concluir top 4 y Suizo, y récord real de quien se fue en Suizo.
// Corre la cadena REAL de migraciones en PGlite.  Uso:  cd supabase/tests && node concluir-fase3.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Esteban', 'Juanma', 'Juan', 'Martín', 'Xul', 'Yani'];
const USERS = NAMES.map((_, i) => uuid(i + 1));

async function setup() {
  db = await newDb();
  await db.exec(`
    create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
    create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
    create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
  `);
  // Para esta prueba se puede aplicar todo salvo analytics; 0183 se aplica sobre la cadena completa.
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
    let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    if (f.startsWith('0149')) {
      sql = sql
        .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
        .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
    }
    try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
  }
  await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
  await db.exec('create or replace function public.limit_workspaces_per_user() returns trigger language plpgsql as $f$ begin return new; end $f$;');
  for (const [i, id] of USERS.entries()) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i] })]);
  }
}
const login = (u) => db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [u]);

let wsSeq = 0;
let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 9, 1, 22, 0) + ++clock * 60000).toISOString();

async function newEvent(n, wins, { format = 'round_robin', top = null } = {}) {
  await login(USERS[0]);
  wsSeq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`ws-${wsSeq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, top_size, match_format, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'E','2026-10-01',$2,$3,$4,'bo3','playing',true,'2026-10-01 20:00:00-03','2026-10-01 21:00:00-03') returning id`,
    [ws, USERS[0], format, top])).id;
  const p = [];
  for (let i = 0; i < n; i++) {
    p.push((await one(`insert into public.event_participants (id, event_id, user_id, role) values ($1,$2,$3,'player') returning id`,
      [uuid(wsSeq * 100 + i + 1), ev, USERS[i]])).id);
  }
  const pairing = {};
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    pairing[`${i}-${j}`] = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [ev, p[i], p[j]])).id;
  }
  let mn = 100;
  const game = async (i, j, winner) => {
    const id = (await one(
      `insert into public.matches (pairing_id, match_number, match_type, status, started_at) values ($1,$2,'draft','in_progress',$3) returning id`,
      [pairing[i < j ? `${i}-${j}` : `${j}-${i}`], ++mn, stamp()])).id;
    await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = $3 where id = $1`, [id, p[winner], stamp()]);
    return id;
  };
  for (const [w, l] of wins) { await game(w, l, w); await game(w, l, w); }
  return { ws, ev, p, game, pairing };
}



await setup();
const NAMES6 = NAMES;
const nm = (pid, E) => NAMES[E.p.indexOf(pid)];
const pos = async (E, view = 'v_event_final_positions') => (await q(`select user_id, position from public.${view} where event_id = $1 order by position, user_id`, [E.ev]))
  .map((r) => `${NAMES[USERS.indexOf(r.user_id)]}:${r.position}`).join(',');
const frozen = async (E) => (await q(`select user_id, position from public.event_concluded_positions where event_id = $1 order by position, user_id`, [E.ev]))
  .map((r) => `${NAMES[USERS.indexOf(r.user_id)]}:${r.position}`).join(',');

let wsSeq2 = 0;
// Evento top 4 (RR o Suizo) de 6 jugadores. wins: [ganador, perdedor] sobre el cruce oficial; swissRound != null para Suizo.
async function topEvent(format, wins, { bo = 'bo3', status = 'playing' } = {}) {
  await login(USERS[0]);
  wsSeq2 += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`w3-${wsSeq2}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, top_size, match_format, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'T','2026-10-01',$2,$3,4,$4,$5,true,'2026-10-01 20:00:00-03','2026-10-01 21:00:00-03') returning id`,
    [ws, USERS[0], format, bo, status])).id;
  const p = [];
  for (let i = 0; i < 6; i++) p.push((await one(`insert into public.event_participants (id, event_id, user_id, role) values ($1,$2,$3,'player') returning id`, [uuid(5000 + wsSeq2 * 100 + i), ev, USERS[i]])).id);
  const pairing = {};
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
    pairing[`${i}-${j}`] = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id, swiss_round) values ($1,$2,$3,$4) returning id`,
      [ev, p[i], p[j], format === 'swiss' ? 1 : null])).id;
  }
  for (const [w, l] of wins) {
    await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [pairing[w < l ? `${w}-${l}` : `${l}-${w}`], p[w]]);
  }
  return { ws, ev, p, pairing };
}
// Tabla: P0 5 ganados; P1 y P2 3 ganados cada uno (su cruce sin jugar); P3 2; P4 1; P5 0.
const TABLE = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [1, 3], [1, 4], [1, 5], [2, 3], [2, 4], [2, 5], [3, 4], [3, 5], [4, 5]];
const withBracket = async (E, origin) => {
  const gid = (await one(`select public.create_bracket_tiebreak_group($1, $2::uuid[]) as g`, [E.ev, [E.p[0], E.p[1], E.p[2], E.p[3]]])).g;
  await db.query(`update public.event_tiebreak_groups set group_origin = $2 where id = $1`, [gid, origin]);
  E.gid = gid;
  E.semi = (await q(`select id, participant_a_id a, participant_b_id b from public.event_tiebreak_bracket_matches where group_id = $1 and bracket_phase = 'semi' order by id`, [gid]));
  return gid;
};
const setSemi = (E, idx, winnerIdx) => db.query(`update public.event_tiebreak_bracket_matches set winner_participant_id = $2 where id = $1`, [E.semi[idx].id, E.p[winnerIdx]]);
const addPhase = (E, phase, a, b, winnerIdx = null) => db.query(
  `insert into public.event_tiebreak_bracket_matches (group_id, bracket_phase, participant_a_id, participant_b_id, winner_participant_id) values ($1,$2,$3,$4,$5)`,
  [E.gid, phase, E.p[a], E.p[b], winnerIdx == null ? null : E.p[winnerIdx]]);
const conclude = async (E) => { await login(USERS[0]); return db.query(`select public.conclude_event($1)`, [E.ev]); };
const topPositions = async (E) => (await q(`select ep.user_id, t.position from public._topcut_positions($1) t join public.event_participants ep on ep.id = t.participant_id order by t.position, ep.user_id`, [E.ev]))
  .map((r) => `${NAMES[USERS.indexOf(r.user_id)]}:${r.position}`).join(',');

console.log('# RR + top 4: semis sin formar -> trunco');
{
  const E = await topEvent('round_robin', TABLE);
  await conclude(E);
  const st = await one(`select status, champion_user_id from public.draft_events where id = $1`, [E.ev]);
  ok(st.status === 'concluded' && st.champion_user_id === null, 'concluye sin campeón', st);
  ok((await frozen(E)) === '', 'nadie suma');
  ok((await pos(E)) === '', 'la vista tampoco paga');
}

console.log('\n# RR + top 4: semis formadas, sin jugar -> la tabla del día');
{
  const E = await topEvent('round_robin', TABLE);
  await withBracket(E, 'round_robin_topcut');
  await conclude(E);
  const f = await frozen(E);
  ok(f === 'Esteban:1,Juanma:2,Juan:2,Martín:3', '1º el sembrado 1; Juanma y Juan (3 ganados cada uno) comparten 2º; Martín 3º', f);
  ok((await pos(E)) === f, 'la vista paga lo congelado');
  const st = await one(`select status, champion_user_id from public.draft_events where id = $1`, [E.ev]);
  ok(st.champion_user_id === USERS[0], 'campeón = 1º', st);
}

console.log('\n# RR + top 4: una semi jugada y la otra no');
{
  const E = await topEvent('round_robin', TABLE);
  await withBracket(E, 'round_robin_topcut');
  const idx = E.semi.findIndex((m) => [m.a, m.b].includes(E.p[0]));
  await setSemi(E, idx, 3); // Martín (4º) le gana a Esteban (1º)
  const t = await topPositions(E);
  ok(t === 'Martín:1,Juanma:2,Esteban:3', '1º ganador de la jugada; 2º mejor sembrado de la no jugada; 3º perdedor de la jugada', t);
}

console.log('\n# RR + top 4: semis jugadas, final y 3º/4º');
{
  const E = await topEvent('round_robin', TABLE);
  await withBracket(E, 'round_robin_topcut');
  const i14 = E.semi.findIndex((m) => [m.a, m.b].includes(E.p[0]));
  await setSemi(E, i14, 0);
  await setSemi(E, 1 - i14, 2);
  ok((await topPositions(E)) === 'Esteban:1,Juan:2', 'final sin jugar: 1º el mejor sembrado de los finalistas; 3º huérfano', await topPositions(E));
  await addPhase(E, 'final', 0, 2);
  await addPhase(E, 'third_place', 3, 1);
  ok((await topPositions(E)) === 'Esteban:1,Juan:2', 'filas de final y 3º sin ganador: igual', await topPositions(E));
  await db.query(`update public.event_tiebreak_bracket_matches set winner_participant_id = $2 where group_id = $1 and bracket_phase = 'third_place'`, [E.gid, E.p[1]]);
  ok((await topPositions(E)) === 'Esteban:1,Juan:2,Juanma:3', '3º jugado: vale el resultado real', await topPositions(E));
  await db.query(`update public.event_tiebreak_bracket_matches set winner_participant_id = $2 where group_id = $1 and bracket_phase = 'final'`, [E.gid, E.p[2]]);
  ok((await topPositions(E)) === 'Juan:1,Esteban:2,Juanma:3', 'final jugada: vale el resultado real', await topPositions(E));
}

console.log('\n# RR + top 4: ya "completed" con el 3º pendiente se puede concluir (3º huérfano) y se cierra solo a los 25 días');
{
  const E = await topEvent('round_robin', TABLE);
  await withBracket(E, 'round_robin_topcut');
  const i14 = E.semi.findIndex((m) => [m.a, m.b].includes(E.p[0]));
  await setSemi(E, i14, 0); await setSemi(E, 1 - i14, 2);
  await addPhase(E, 'final', 0, 2, 0);
  await addPhase(E, 'third_place', 3, 1);
  await db.query(`update public.draft_events set status = 'completed', champion_user_id = $2, event_ended_at = now() - interval '30 days' where id = $1`, [E.ev, USERS[0]]);
  ok((await pos(E, 'v_event_final_positions')) === 'Esteban:1,Juan:2', 'completed: paga 1º y 2º, el 3º queda abierto', await pos(E));
  const n = (await one(`select public.conclude_stale_topcut_events(25) as n`)).n;
  ok(n === 1, 'el cierre automático lo concluye', n);
  ok((await frozen(E)) === 'Esteban:1,Juan:2', 'queda congelado con el 3º huérfano', await frozen(E));
  const E2 = await topEvent('round_robin', TABLE);
  await withBracket(E2, 'round_robin_topcut');
  const j = E2.semi.findIndex((m) => [m.a, m.b].includes(E2.p[0]));
  await setSemi(E2, j, 0); await setSemi(E2, 1 - j, 2);
  await addPhase(E2, 'final', 0, 2, 0); await addPhase(E2, 'third_place', 3, 1);
  await db.query(`update public.draft_events set status = 'completed', champion_user_id = $2, event_ended_at = now() - interval '3 days' where id = $1`, [E2.ev, USERS[0]]);
  ok((await one(`select public.conclude_stale_topcut_events(25) as n`)).n === 0, 'con menos de 25 días no se toca');
  await conclude(E2);
  ok((await one(`select status from public.draft_events where id = $1`, [E2.ev])).status === 'concluded', 'a mano se puede concluir desde completed');
}

console.log('\n# Todo jugado: _topcut_positions coincide con lo que paga la vista');
{
  const E = await topEvent('round_robin', TABLE);
  await withBracket(E, 'round_robin_topcut');
  const i14 = E.semi.findIndex((m) => [m.a, m.b].includes(E.p[0]));
  await setSemi(E, i14, 0); await setSemi(E, 1 - i14, 1);
  await addPhase(E, 'final', 0, 1, 1);
  await addPhase(E, 'third_place', 3, 2, 2);
  await db.query(`update public.draft_events set status = 'completed', champion_user_id = $2 where id = $1`, [E.ev, USERS[1]]);
  const viaView = await pos(E, 'v_event_final_positions_computed');
  ok((await topPositions(E)) === viaView, 'misma respuesta que la vista calculada', { viaView, t: await topPositions(E) });
}

console.log('\n# Suizo + top 4: puntos suizos, 2º/3º compartidos');
{
  const SW = [[0, 1], [0, 2], [0, 3], [1, 4], [1, 5], [2, 4], [2, 5], [3, 5]];
  const E = await topEvent('swiss', SW);
  await withBracket(E, 'swiss_topcut');
  await conclude(E);
  const f = await frozen(E);
  ok(f === 'Esteban:1,Juanma:2,Juan:2,Martín:3', 'Esteban 9 pts; Juanma y Juan 6 pts comparten 2º; Martín 3 pts 3º', f);
}
{
  const E = await topEvent('swiss', [[0, 1]]);
  await conclude(E);
  ok((await frozen(E)) === '', 'Suizo con las rondas sin terminar (sin semis): trunco');
}

console.log('\n# Suizo: quien se fue usa su récord REAL (sin las derrotas forzadas)');
{
  const E = await topEvent('swiss', []);
  // P0 gana de verdad contra P1; P0 pierde por walkover (se fue) contra P2 => el cruce con P2 es forzado.
  const mv = (pair, w, walk) => db.query(
    `insert into public.matches (pairing_id, match_number, match_type, status, winner_participant_id, is_walkover, started_at, ended_at)
     values ($1, 1, 'draft', 'completed', $2, $3, now(), now())`, [pair, w, walk]);
  await mv(E.pairing['0-1'], E.p[0], false);
  await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [E.pairing['0-1'], E.p[0]]);
  await mv(E.pairing['0-2'], E.p[2], true);
  await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [E.pairing['0-2'], E.p[2]]);
  const mw0 = Number((await one(`select public.swiss_match_winrate($1, $2) as v`, [E.ev, E.p[0]])).v);
  ok(Math.abs(mw0 - 1) < 1e-9, 'el que se fue: winrate de cruces = 1/1 (real), no 1/2', mw0);
  const mw2 = Number((await one(`select public.swiss_match_winrate($1, $2) as v`, [E.ev, E.p[2]])).v);
  ok(mw2 === 0, 'el rival no suma un cruce ganado por walkover al winrate', mw2);
  const gw0 = Number((await one(`select public.swiss_game_winrate($1, $2) as v`, [E.ev, E.p[0]])).v);
  ok(Math.abs(gw0 - 1) < 1e-9, 'el winrate de partidas ignora el walkover', gw0);
  const pts2 = Number((await one(`select public.swiss_points_of($1, $2) as v`, [E.ev, E.p[2]])).v);
  ok(pts2 === 3, 'pero el rival SÍ suma los puntos del cruce (la tabla)', pts2);
  await db.query(`select public.recalc_swiss_tiebreakers($1)`, [E.ev]);
  const o = await one(`select swiss_omw::float as omw from public.event_participants where id = $1`, [E.p[1]]);
  ok(Math.abs(o.omw - 1) < 1e-9, 'el OMW de quien le ganó usa el récord real del que se fue (1.0)', o);
}

console.log('\n# Los 2HG quedan afuera');
{
  const E = await topEvent('round_robin', TABLE);
  await db.query(`update public.draft_events set event_type = 'two_headed_giant' where id = $1`, [E.ev]);
  const msg = await rejects(() => conclude(E));
  ok(msg && /Gigante/.test(msg), '2HG no se concluye por acá', msg);
}

console.log(fails === 0 ? '\nTodo OK' : `\n${fails} FALLAS`);
process.exit(fails === 0 ? 0 : 1);
