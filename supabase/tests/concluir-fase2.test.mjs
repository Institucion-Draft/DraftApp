// 0185 (fase 2 de docs/concluir-posiciones-plan.md): 2º/3º por enfrentamientos ganados (BO2: puntos), mínimo de 3 completados, trunco.
// Corre la cadena REAL de migraciones en PGlite.  Uso:  cd supabase/tests && node concluir-fase2.test.mjs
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


// Fija el resultado oficial de un cruce directo (sin partidas): ganador o empate.
const setOfficial = (E, i, j, winner, draw = false) =>
  db.query(`update public.pairings set official_winner_participant_id = $2, official_draw = $3 where id = $1`,
    [E.pairing[i < j ? `${i}-${j}` : `${j}-${i}`], winner == null ? null : E.p[winner], draw]);
const rows = (E, view) => q(`select user_id, position from public.${view} where event_id = $1 order by position, user_id`, [E.ev]);
const norm = (rs) => rs.map((r) => `${NAMES[USERS.indexOf(r.user_id)]}:${r.position}`).join(',');

await setup();

console.log('# Manda el número de ganados (no el winrate); quien no llega a 3 completados queda afuera');
const A = await newEvent(6, []);
{
  // P0 campeón le gana a todos. P1: 3 ganados de 5 completados. P2: 3 ganados de 4 completados (2-5 sin jugar).
  // Mismos ganados => comparten 2º aunque uno tenga un cruce menos. P3 y P4: 0 ganados con 3 completados => 3º.
  // P5 completó 2 (perdió con P0 y P1): no llega al mínimo, queda afuera.
  for (const j of [1, 2, 3, 4, 5]) await setOfficial(A, 0, j, 0);
  for (const j of [3, 4, 5]) await setOfficial(A, 1, j, 1);
  await setOfficial(A, 1, 2, 2);
  await setOfficial(A, 2, 3, 2); await setOfficial(A, 2, 4, 2);
  await db.query(`update public.draft_events set champion_user_id = $2 where id = $1`, [A.ev, USERS[0]]);
  for (const view of ['v_event_final_positions_computed', 'v_event_final_positions']) {
    const r = norm(await rows(A, view));
    ok(r === 'Esteban:1,Juanma:2,Juan:2,Martín:3,Xul:3', `${view}: 3 ganados de 5 y 3 de 4 comparten 2º; 0 ganados con 3 completados = 3º`, r);
  }
  const rank = norm(await q(`select user_id, pos_rank as position from public.v_rr_no_top_regular_rank_live where event_id = $1 order by pos_rank, user_id`, [A.ev]));
  ok(rank === 'Juanma:1,Juan:1,Martín:2,Xul:2', 'el ranking de fase regular excluye a Yani (2 completados)', rank);
}

console.log('\n# Al CONCLUIR y congelar, los de igual cantidad de ganados siguen compartiendo el 2º');
{
  await login(USERS[0]);
  await db.query(`select public.conclude_event($1, $2)`, [A.ev, USERS[0]]);
  const st = await one(`select status, positions_frozen_at is not null as frozen from public.draft_events where id = $1`, [A.ev]);
  ok(st.status === 'concluded' && st.frozen, 'concluido y congelado', st);
  const stored = norm(await q(`select user_id, position from public.event_concluded_positions where event_id = $1 order by position, user_id`, [A.ev]));
  ok(stored === 'Esteban:1,Juanma:2,Juan:2,Martín:3,Xul:3', 'lo guardado respeta el escalón compartido', stored);
  ok(norm(await rows(A, 'v_event_final_positions')) === stored, 'la vista que paga lee lo mismo');
  const pts = await q(`select user_id, points from public.workspace_ranking_points where event_id = $1 order by user_id`, [A.ev]).catch(() => null);
  if (pts) ok(new Set(pts.filter((r) => [USERS[1], USERS[2]].includes(r.user_id)).map((r) => r.points)).size <= 1, 'Juanma y Juan suman lo mismo', pts);
}

console.log('\n# Mismos ganados: comparten escalón, el siguiente es denso');
{
  const B = await newEvent(5, []);
  for (const j of [1, 2, 3, 4]) await setOfficial(B, 0, j, 0);
  await setOfficial(B, 1, 3, 1); await setOfficial(B, 1, 4, 1);
  await setOfficial(B, 2, 3, 2); await setOfficial(B, 2, 4, 2);
  await setOfficial(B, 3, 4, 3);
  await db.query(`update public.draft_events set champion_user_id = $2 where id = $1`, [B.ev, USERS[0]]);
  const r = norm(await rows(B, 'v_event_final_positions_computed'));
  ok(r === 'Esteban:1,Juanma:2,Juan:2,Martín:3', 'Juanma y Juan (2/3, sin cruce entre ellos) comparten 2º; Martín (1/4) es 3º, escalón denso', r);
}

console.log('\n# BO2: manda el número de puntos (3 por victoria, 1 por empate)');
{
  const C = await newEvent(4, []);
  await db.query(`update public.draft_events set match_format = 'bo2' where id = $1`, [C.ev]);
  for (const j of [1, 2, 3]) await setOfficial(C, 0, j, 0);
  await setOfficial(C, 1, 2, null, true); await setOfficial(C, 1, 3, 1); await setOfficial(C, 2, 3, 3);
  await db.query(`update public.draft_events set champion_user_id = $2 where id = $1`, [C.ev, USERS[0]]);
  const r = norm(await rows(C, 'v_event_final_positions_computed'));
  ok(r === 'Esteban:1,Juanma:2,Martín:3', 'P1 4 puntos, P3 3, P2 1', r);
}

console.log('\n# Sin gente elegible: trunco, concluye sin campeón y sin posiciones');
{
  const D = await newEvent(5, []);
  await setOfficial(D, 0, 1, 0); await setOfficial(D, 2, 3, 2);
  await login(USERS[0]);
  const none = await rejects(() => db.query(`select public.conclude_event($1)`, [D.ev]));
  ok(none && /campeón/.test(none), 'sin campeón y sin pedir trunco, sigue rechazando', none);
  await db.query(`select public.conclude_event($1, null, true)`, [D.ev]);
  const st = await one(`select status, champion_user_id from public.draft_events where id = $1`, [D.ev]);
  ok(st.status === 'concluded' && st.champion_user_id === null, 'concluido sin campeón', st);
  ok((await one(`select champion_decided_by d from public.draft_events where id = $1`, [D.ev])).d === null, 'trunco: champion_decided_by no se toca');
  ok((await rows(D, 'v_event_final_positions')).length === 0, 'nadie suma');
}

console.log('\n# 0185 deja las vistas con las mismas columnas');
{
  const cols = (await q(`select column_name from information_schema.columns where table_name = 'v_rr_no_top_regular_rank_live' order by ordinal_position`)).map((r) => r.column_name);
  ok(cols.join() === 'participant_id,user_id,event_id,workspace_id,pos_rank', 'columnas', cols);
}

console.log(fails === 0 ? '\nTodo OK' : `\n${fails} FALLAS`);
process.exit(fails === 0 ? 0 : 1);
