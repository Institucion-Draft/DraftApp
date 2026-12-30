// 0193 (Fase 4, "Se fue"): dos que se fueron y se enfrentaban se resuelven por orden de salida (Liga, Suizo y Copa);
// revertir reabre y re-resuelve. Corre la cadena REAL de migraciones en PGlite.
// Uso:  cd supabase/tests && node se-fue.test.mjs            (con la 0193)
//       cd supabase/tests && node se-fue.test.mjs --before   (sin la 0193: el cruce queda sin resolver)
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

const BEFORE = process.argv.includes('--before');
let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const info = (m) => console.log('INFO ' + m);
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NU = 12;
const USERS = Array.from({ length: NU }, (_, i) => uuid(i + 1));

async function setup() {
  db = await newDb();
  await db.exec(`
    create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
    create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
    create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
  `);
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && !(BEFORE && x.startsWith('0193')))) {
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
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: `J${i}` })]);
  }
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [USERS[0]]);
}


let seq = 0;
async function ligaEvent(n, fmt = 'bo1', format = 'round_robin') {
  seq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`sf-${seq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'L',now(),$2,$3,$4,'playing',true,now() - interval '3 hours', now() - interval '2 hours') returning id`, [ws, USERS[0], format, fmt])).id;
  const p = [];
  for (let i = 0; i < n; i++) p.push((await one(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player') returning id`, [ev, USERS[i]])).id);
  const pr = {};
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const [a, b] = p[i] < p[j] ? [p[i], p[j]] : [p[j], p[i]];
    pr[`${i}-${j}`] = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [ev, a, b])).id;
  }
  const idx = (pid) => p.indexOf(pid);
  const pairing = (i, j) => one(`select official_winner_participant_id w, official_draw d from public.pairings where id = $1`, [pr[i < j ? `${i}-${j}` : `${j}-${i}`]]);
  const wo = async (i, j) => (await one(`select count(*)::int c, count(*) filter (where is_walkover)::int w from public.matches where pairing_id = $1`, [pr[i < j ? `${i}-${j}` : `${j}-${i}`]]));
  const leave = (i, minAgo) => db.query(`update public.event_participants set left_event_at = now() - $2 * interval '1 minute' where id = $1`, [p[i], minAgo]);
  const back = (i) => db.query(`update public.event_participants set left_event_at = null where id = $1`, [p[i]]);
  return { ws, ev, p, idx, pairing, wo, leave, back };
}
const winnerIdx = async (E, i, j) => { const r = await E.pairing(i, j); return r.w == null ? null : E.idx(r.w); };

await setup();

for (const fmt of ['bo1', 'bo3']) {
  console.log(`\n== Liga ${fmt.toUpperCase()}: dos que se fueron y se enfrentaban ==`);
  const needed = fmt === 'bo1' ? 1 : 2;
  // a) El de afuera primero: el que se fue primero (J1) pierde con el que se fue después (J2).
  let E = await ligaEvent(4, fmt);
  await E.leave(1, 10);   // J1 se fue hace 10 min
  await E.leave(2, 5);    // J2 se fue hace 5 min (después)
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[2]]);
  let w = await winnerIdx(E, 1, 2);
  if (BEFORE) ok(w === null, 'sin la 0193: el cruce entre los dos que se fueron queda sin resolver', w);
  else {
    ok(w === 2, 'se fue primero J1, después J2: gana J2', w);
    const c = await E.wo(1, 2);
    ok(c.w === needed && c.c === needed, `se cargan ${needed} partida(s) de walkover para cerrar el cruce`, c);
  }
  // b) Orden inverso, y el RPC lo corre el que se fue PRIMERO (da igual quién lo dispare).
  E = await ligaEvent(4, fmt);
  await E.leave(1, 5);
  await E.leave(2, 10);
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[2]]);
  w = await winnerIdx(E, 1, 2);
  if (!BEFORE) ok(w === 1, 'se fue primero J2, después J1: gana J1 (aunque el RPC lo dispare J2)', w);
  // c) El caso normal sigue igual: J1 se va y J2 sigue: gana J2; después J2 se va y el cruce ya estaba resuelto.
  E = await ligaEvent(4, fmt);
  await E.leave(1, 10);
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[1]]);
  ok((await winnerIdx(E, 1, 2)) === 2, 'caso normal: se fue J1, J2 sigue: gana J2');
  ok((await winnerIdx(E, 1, 0)) === 0 && (await winnerIdx(E, 1, 3)) === 3, 'los demás cruces pendientes de J1 los ganan sus rivales');
  await E.leave(2, 5);
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[2]]);
  ok((await winnerIdx(E, 1, 2)) === 2, 'después se va J2: el cruce que ya estaba resuelto no cambia');
  // d) Cruce entre dos que se fueron que YA tenía una partida real de uno: sólo se completa lo que falta.
  E = await ligaEvent(4, fmt);
  if (fmt === 'bo3') {
    const m = (await one(`insert into public.matches (pairing_id, match_number, match_type, status, started_at) values ($1,1,'draft','in_progress',now()) returning id`, [(await one(`select id from public.pairings where event_id = $1 and participant_a_id = $2 and participant_b_id = $3 or event_id = $1 and participant_a_id = $3 and participant_b_id = $2`, [E.ev, E.p[1], E.p[2]])).id])).id;
    await db.query(`update public.matches set status='completed', winner_participant_id = $2, ended_at = now() where id = $1`, [m, E.p[1]]);
    await E.leave(2, 10); await E.leave(1, 5);   // J1 ganó una partida real y se fue después
    await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[1]]);
    const c = await E.wo(1, 2);
    if (!BEFORE) ok((await winnerIdx(E, 1, 2)) === 1 && c.c === 2 && c.w === 1, 'con una partida real ya jugada se completa con 1 walkover', c);
  }
}

if (!BEFORE) {
  console.log('\n== Revertir reabre y re-resuelve ==');
  let E = await ligaEvent(4, 'bo1');
  await E.leave(1, 10); await E.leave(2, 5);
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[2]]);
  ok((await winnerIdx(E, 1, 2)) === 2, 'se fue J1 y después J2: gana J2');
  // Vuelve J1 (el que se fue primero): el cruce se reabre y, como J2 sigue fuera, lo gana J1 (el que se queda).
  await E.back(1);
  await db.query(`select public.revert_walkover_for_participant($1)`, [E.p[1]]);
  ok((await winnerIdx(E, 1, 2)) === 1, 'vuelve J1 (se había ido primero): el cruce pasa a ganarlo J1');
  ok((await winnerIdx(E, 1, 0)) === null && (await winnerIdx(E, 1, 3)) === null, 'y los otros cruces de J1 quedan pendientes (revertir reabre)');
  // Vuelve J2 (el que se fue después): su victoria ya era suya, no se reabre.
  E = await ligaEvent(4, 'bo1');
  await E.leave(1, 10); await E.leave(2, 5);
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[2]]);
  await E.back(2);
  await db.query(`select public.revert_walkover_for_participant($1)`, [E.p[2]]);
  ok((await winnerIdx(E, 1, 2)) === 2, 'vuelve J2 (se había ido después): el cruce sigue siendo suyo');
  // Los dos vuelven: todo queda pendiente.
  await E.back(1);
  await db.query(`select public.revert_walkover_for_participant($1)`, [E.p[1]]);
  ok((await winnerIdx(E, 1, 2)) === null, 'si vuelven los dos, el cruce queda abierto');
}

console.log('\n== Suizo: mismo comportamiento (cruces programados en una ronda) ==');
{
  const E = await ligaEvent(4, 'bo1', 'swiss');
  await db.query(`update public.pairings set swiss_round = 1 where id in (select id from public.pairings where event_id = $1)`, [E.ev]);
  await E.leave(1, 10); await E.leave(2, 5);
  await db.query(`select public.apply_walkover_for_participant($1)`, [E.p[2]]);
  const w = await winnerIdx(E, 1, 2);
  if (BEFORE) ok(w === null, 'sin la 0193: queda sin resolver', w); else ok(w === 2, 'Suizo: se fue J1 y después J2: gana J2', w);
}

console.log('\n== Copa (llaves): se van los 4 de dos cuartos que alimentan la misma semifinal ==');
{
  const NAMES = ['Ana', 'Beto', 'Caro', 'Dani', 'Eli', 'Fede', 'Gabi', 'Hugo'];
  seq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`cup-${seq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, topcut_format, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
     values ($1,'Copa',now(),$2,'knockout','bo1','bo1','playing',true, now() - interval '3 hours', now() - interval '2 hours', false) returning id`, [ws, USERS[0]])).id;
  const ps = [];
  for (let i = 0; i < 8; i++) ps.push((await one(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player') returning id`, [ev, USERS[i]])).id);
  await db.query(`select public.draw_knockout_bracket($1)`, [ev]);
  // Los 4 jugadores de las dos llaves de cuartos que alimentan la MISMA semifinal se van, en orden: a1, a2, b1, b2.
  const semi = await one(`select ks.id from public.knockout_slots ks join public.event_tiebreak_groups g on g.id = ks.group_id
    where g.event_id = $1 and g.group_origin = 'knockout_bracket' and ks.round_key = 'semi' order by ks."position" limit 1`, [ev]);
  const feeders = await q(`select participant_a_id a, participant_b_id b from public.knockout_slots where feeds_slot_id = $1 order by "position"`, [semi.id]);
  const [qa, qb] = feeders;
  const order = [qa.a, qa.b, qb.a, qb.b];
  for (const [k, pid] of order.entries()) await db.query(`update public.event_participants set left_event_at = now() - $2 * interval '1 minute' where id = $1`, [pid, 40 - k * 10]);
  for (const pid of order) await db.query(`select public.apply_knockout_walkover($1)`, [pid]);
  const rows = await q(`select bm.bracket_phase ph, bm.participant_a_id a, bm.participant_b_id b, bm.winner_participant_id w
    from public.event_tiebreak_bracket_matches bm join public.event_tiebreak_groups g on g.id = bm.group_id
    where g.event_id = $1 and g.group_origin = 'knockout_bracket'`, [ev]);
  const find = (x, y) => rows.find((r) => (r.a === x && r.b === y) || (r.a === y && r.b === x));
  const quarterA = find(qa.a, qa.b);
  const quarterB = find(qb.a, qb.b);
  if (BEFORE) ok(quarterA.w === null && quarterB.w === null, 'sin la 0193: los cruces entre dos que se fueron quedan sin resolver', [quarterA.w, quarterB.w]);
  else {
    ok(quarterA.w === qa.b, 'cuartos A: se fue primero a1, después a2: gana a2');
    ok(quarterB.w === qb.b, 'cuartos B: se fue primero b1, después b2: gana b2');
    const semiRow = find(qa.b, qb.b);
    ok(semiRow && semiRow.w === qb.b, 'la semifinal entre los dos ganadores (ambos ya fuera) se resuelve sola: gana b2, el último en irse', semiRow);
  }
}

console.log('\n== Copa (llaves): final y 3er puesto entre dos que se fueron ==');
if (!BEFORE) {
  seq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`cup-${seq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, topcut_format, status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
     values ($1,'Copa',now(),$2,'knockout','bo1','bo1','playing',true, now() - interval '3 hours', now() - interval '2 hours', false) returning id`, [ws, USERS[0]])).id;
  for (let i = 0; i < 8; i++) await db.query(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player')`, [ev, USERS[i]]);
  await db.query(`select public.draw_knockout_bracket($1)`, [ev]);
  let tt = 0;
  for (const phases of [['quarter'], ['semi']]) {
    for (;;) {
      const bm = await one(`select bm.id, bm.pairing_id, bm.participant_a_id a from public.event_tiebreak_bracket_matches bm
        join public.event_tiebreak_groups g on g.id = bm.group_id and g.event_id = $1 and g.group_origin = 'knockout_bracket'
        where bm.winner_participant_id is null and bm.bracket_phase = any($2) limit 1`, [ev, phases]);
      if (!bm) break;
      tt += 1;
      const m = (await one(`insert into public.matches (pairing_id, match_number, match_type, status, tiebreak_round, started_at) values ($1,1,'tiebreak','in_progress',1, now() - interval '1 hour' + $2 * interval '1 minute') returning id`, [bm.pairing_id, tt])).id;
      await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = now() where id = $1`, [m, bm.a]);
    }
  }
  const rows = () => q(`select bm.bracket_phase ph, bm.participant_a_id a, bm.participant_b_id b, bm.winner_participant_id w from public.event_tiebreak_bracket_matches bm join public.event_tiebreak_groups g on g.id = bm.group_id where g.event_id = $1 and g.group_origin = 'knockout_bracket'`, [ev]);
  const fin = (await rows()).find((r) => r.ph === 'final');
  const third = (await rows()).find((r) => r.ph === 'third_place');
  await db.query(`update public.event_participants set left_event_at = now() - interval '10 minutes' where id = $1`, [fin.a]);
  await db.query(`update public.event_participants set left_event_at = now() - interval '5 minutes' where id = $1`, [fin.b]);
  await db.query(`select public.apply_knockout_walkover($1)`, [fin.a]);
  const f2 = (await rows()).find((r) => r.ph === 'final');
  ok(f2.w === fin.b, 'final: se fue primero el finalista A, después el B: campeón B', f2.w);
  ok((await one(`select champion_user_id is not null c from public.draft_events where id = $1`, [ev])).c, 'el evento queda con campeón');
  await db.query(`update public.event_participants set left_event_at = now() - interval '4 minutes' where id = $1`, [third.a]);
  await db.query(`update public.event_participants set left_event_at = now() - interval '2 minutes' where id = $1`, [third.b]);
  await db.query(`select public.apply_knockout_walkover($1)`, [third.a]);
  const t2 = (await rows()).find((r) => r.ph === 'third_place');
  ok(t2.w === third.b, '3er puesto: se fue primero A, después B: gana B', t2.w);
}

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
