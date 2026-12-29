// 0188 (fase 4): dar por concluida una Copa, sobre la cadena REAL de migraciones en PGlite.
// Arma una Copa OFICIAL (knockout, 8 jugadores, BO1), la juega con los triggers reales y compara qué dan
// v_event_final_positions, v_workspace_points y v_workspace_placements ANTES y DESPUÉS de la 0173.
// Uso:  cd supabase/tests && node copa-ranking.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };

const NEW = '__none__';
const db = await newDb();
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

// Cadena completa menos la 0173 (0149 es un snapshot que "falla si ya existe": se le tolera).
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x !== NEW)) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
}
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Ana', 'Beto', 'Caro', 'Dani', 'Eli', 'Fede', 'Gabi', 'Hugo'];
const USERS = NAMES.map((_, i) => uuid(i + 1));
for (const [i, id] of USERS.entries()) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i] })]);
}
const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ('WS Copa','ws-copa',$1) returning id`, [USERS[0]])).id;
for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [USERS[0]]);

const nameOf = (u) => NAMES[USERS.indexOf(u)];

/** Copa de 8 jugadores BO1, sorteada con el RPC real. */
async function newCup(name, official) {
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, topcut_format,
       status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
     values ($1,$2,now(),$3,'knockout','bo1','bo1','playing',$4, now() - interval '3 hours', now() - interval '2 hours', false) returning id`,
    [ws, name, USERS[0], official])).id;
  for (const u of USERS) await db.query(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player')`, [ev, u]);
  await db.query(`select public.draw_knockout_bracket($1)`, [ev]);
  return ev;
}

let t = 0;
/** Juega (gana el lado A) todos los cruces de las fases indicadas que estén listos; repite hasta que no quede ninguno. */
async function play(ev, phases, origin = 'knockout_bracket') {
  for (;;) {
    const bm = await one(
      `select bm.id, bm.pairing_id, bm.participant_a_id from public.event_tiebreak_bracket_matches bm
       join public.event_tiebreak_groups g on g.id = bm.group_id and g.event_id = $1 and g.group_origin = $3
       where bm.winner_participant_id is null and bm.bracket_phase = any($2)
       order by case bm.bracket_phase when 'round_of_16' then 1 when 'quarter' then 2 when 'semi' then 3 when 'final' then 4 else 5 end limit 1`,
      [ev, phases, origin]);
    if (!bm) return;
    t += 1;
    const m = (await one(
      `insert into public.matches (pairing_id, match_number, match_type, status, tiebreak_round, started_at)
       values ($1, 1, 'tiebreak', 'in_progress', 1, now() - interval '1 hour' + $2 * interval '1 minute') returning id`, [bm.pairing_id, t])).id;
    await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = now() where id = $1`, [m, bm.participant_a_id]);
  }
}


const ALL = ['round_of_16', 'quarter', 'semi', 'final', 'third_place'];
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const nameOfP = async (pid) => nameOf((await one(`select user_id from public.event_participants where id = $1`, [pid])).user_id);
const posOf = async (ev, origin = 'knockout_bracket') => {
  const rows = await q(`select ep.user_id, t.position from public._copa_positions($1, $2) t join public.event_participants ep on ep.id = t.participant_id order by t.position`, [ev, origin]);
  return rows.map((r) => `${nameOf(r.user_id)}:${r.position}`).join(' ');
};
const frozen = async (ev) => (await q(`select user_id, position from public.event_concluded_positions where event_id = $1 order by position, user_id`, [ev]))
  .map((r) => `${nameOf(r.user_id)}:${r.position}`);
const matchOf = (ev, phase, origin = 'knockout_bracket') => q(
  `select bm.* from public.event_tiebreak_bracket_matches bm join public.event_tiebreak_groups g on g.id = bm.group_id
   where g.event_id = $1 and g.group_origin = $2 and bm.bracket_phase = $3 order by bm.id`, [ev, origin, phase]);
/** Juega UN cruce puntual (gana el lado A salvo que se indique B). */
async function playOne(bm, winnerSide = 'a') {
  t += 1;
  const m = (await one(
    `insert into public.matches (pairing_id, match_number, match_type, status, tiebreak_round, started_at)
     values ($1, 1, 'tiebreak', 'in_progress', 1, now() - interval '1 hour' + $2 * interval '1 minute') returning id`, [bm.pairing_id, t])).id;
  await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = now() where id = $1`, [m, winnerSide === 'a' ? bm.participant_a_id : bm.participant_b_id]);
}

// ===== 1. Copa sorteada sin jugar nada: trunco =====
const c1 = await newCup('Copa trunca', true);
ok((await posOf(c1)) === '', 'sin nadie en semis, la copa no posiciona a nadie');
const r1 = await one(`select public.conclude_event($1) c`, [c1]);
const e1 = await one(`select status, champion_user_id from public.draft_events where id = $1`, [c1]);
ok(e1.status === 'concluded' && e1.champion_user_id === null, 'concluir sin semis: concluido y sin campeón', e1);
ok((await frozen(c1)).length === 0, 'concluir sin semis: no se congela ninguna posición');

// ===== 2. Cuartos jugados, semis sin jugar =====
const c2 = await newCup('Copa semis sin jugar', true);
await play(c2, ['round_of_16', 'quarter'], 'knockout_bracket');
const p2 = await posOf(c2);
const toks2 = p2.split(' ');
ok(toks2.length === 4 && toks2.filter((x) => x.endsWith(':1')).length === 1 && toks2.filter((x) => x.endsWith(':2')).length === 3,
  'semis sin jugar: 1º único y los otros tres (mismos ganados) comparten el 2º', p2);
// Consuelo: con 4 jugadores arranca en semis; sin jugar nada tampoco reparte 3º vacante: 1º único + 3 compartidos
const cs2 = await posOf(c2, 'knockout_second_chance');
ok(cs2.split(' ').length === 4 && cs2.split(' ').filter((x) => x.endsWith(':1')).length === 1, 'Consuelo con semis formadas y sin jugar: se posiciona por la tabla del día', cs2);
await db.query(`select public.conclude_event($1)`, [c2]);
const f2 = await frozen(c2);
ok(f2.length === 8 && f2.filter((x) => x.endsWith(':1')).length === 1 && f2.filter((x) => x.endsWith(':1001')).length === 1,
  'concluir: se congela la principal (1 y 2) y la Consuelo (1001 y 1002)', f2);
const champ2 = (await one(`select champion_user_id from public.draft_events where id = $1`, [c2])).champion_user_id;
ok(champ2 !== null, 'el campeón es el 1º de la copa principal');
const pts2 = await q(`select position, points from public.v_workspace_points_breakdown where event_id = $1 order by position, points`, [c2]);
ok(pts2.filter((r) => r.position >= 1000).map((r) => r.points).join() === '3,1,1,1', 'Consuelo: puntos fijos 3 / 1 / 1 (los compartidos del 2º suman 1)', pts2);

// ===== 3. Una semi jugada y otra no =====
const c3 = await newCup('Copa una semi', true);
await play(c3, ['round_of_16', 'quarter'], 'knockout_bracket');
const semis3 = await matchOf(c3, 'semi');
await playOne(semis3[0], 'a');
const s3 = await one(`select participant_a_id a, participant_b_id b, winner_participant_id w from public.event_tiebreak_bracket_matches where id = $1`, [semis3[0].id]);
const w3 = await nameOfP(s3.w);
const l3 = await nameOfP(s3.w === s3.a ? s3.b : s3.a);
const pend3 = [await nameOfP(semis3[1].participant_a_id), await nameOfP(semis3[1].participant_b_id)];
const p3 = (await posOf(c3)).split(' ');
ok(p3[0] === `${w3}:1`, 'una semi jugada: 1º el ganador de la jugada', p3);
ok(pend3.includes(p3[1].split(':')[0]) && p3[1].endsWith(':2'), '2º el mejor de la semi sin jugar', p3);
ok(p3[2] === `${l3}:3`, '3º el perdedor de la semi jugada', p3);

// ===== 4. Semis jugadas, final y 3º sin jugar =====
await playOne(semis3[1], 'a');
const fin4 = (await matchOf(c3, 'final'))[0];
const th4 = (await matchOf(c3, 'third_place'))[0];
const p4 = (await posOf(c3)).split(' ');
ok(p4.length === 2, 'semis jugadas, final y 3º sin jugar: sólo 1º y 2º (3º vacío)', p4);
const finalistas = [await nameOfP(fin4.participant_a_id), await nameOfP(fin4.participant_b_id)];
ok(finalistas.includes(p4[0].split(':')[0]) && finalistas.includes(p4[1].split(':')[0]) && p4[0].endsWith(':1') && p4[1].endsWith(':2'),
  'los dos finalistas quedan 1º y 2º', p4);
// 3º jugado, final sin jugar
await playOne(th4, 'a');
const p5 = (await posOf(c3)).split(' ');
ok(p5.length === 3 && p5[2].endsWith(':3') && (await nameOfP(th4.participant_a_id)) === p5[2].split(':')[0], 'el 3º jugado vale por su resultado', p5);
// final jugada: queda lo real
await playOne(fin4, 'b');
const pf = await posOf(c3);
const finRow = (await matchOf(c3, 'final'))[0];
ok(pf.split(' ')[0] === `${await nameOfP(finRow.winner_participant_id)}:1`, 'la final jugada vale por su resultado real', pf);

// ===== 5. Copa completa: coincide con la vista =====
const c5 = await newCup('Copa completa', true);
await play(c5, ALL, 'knockout_bracket');
await play(c5, ALL, 'knockout_second_chance');
const viaFn = (await q(`select user_id, position from public._copa_positions($1,'knockout_bracket') t join public.event_participants ep on ep.id = t.participant_id order by 2`, [c5])).map((r) => `${nameOf(r.user_id)}:${r.position}`).join(' ');
const viaView = (await q(`select user_id, position from public.v_event_final_positions_computed where event_id = $1 and position < 1000 order by 2`, [c5])).map((r) => `${nameOf(r.user_id)}:${r.position}`).join(' ');
ok(viaFn === viaView && viaFn.split(' ').length === 3, '_copa_positions coincide con la vista cuando está todo jugado', { viaFn, viaView });
const viaFnC = (await q(`select user_id, 1000 + position p from public._copa_positions($1,'knockout_second_chance') t join public.event_participants ep on ep.id = t.participant_id order by 2`, [c5])).map((r) => `${nameOf(r.user_id)}:${r.p}`).join(' ');
const viaViewC = (await q(`select user_id, position p from public.v_event_final_positions_computed where event_id = $1 and position >= 1000 order by 2`, [c5])).map((r) => `${nameOf(r.user_id)}:${r.p}`).join(' ');
ok(viaFnC === viaViewC && viaFnC.split(' ').length === 3, 'la Consuelo coincide con la vista cuando está todo jugado', { viaFnC, viaViewC });

// ===== 6. Métrica: ganados de la fase de grupos (BO1/BO3 = 1, BO2 = 3/1/0); los byes no suman =====
const evm = (await one(
  `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, topcut_format,
     status, is_official, draft_started_at, draft_ended_at, random_seating_enabled)
   values ($1,'metrica',now(),$2,'zones_knockout','bo2','bo3','playing',true, now() - interval '3 hours', now() - interval '2 hours', false) returning id`, [ws, USERS[0]])).id;
const pm = [];
for (const u of USERS.slice(0, 3)) pm.push((await one(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player') returning id`, [evm, u])).id);
const mk = async (a, b, win, draw, stage) => db.query(
  `insert into public.pairings (event_id, participant_a_id, participant_b_id, stage, official_winner_participant_id, official_draw) values ($1,$2,$3,$4,$5,$6)`,
  [evm, a < b ? a : b, a < b ? b : a, stage, win, draw]);
await mk(pm[0], pm[1], pm[0], false, 'zone');
await mk(pm[0], pm[2], null, true, 'interzonal');
const m0 = (await one(`select public._copa_metric($1,$2) m`, [evm, pm[0]])).m;
const m1 = (await one(`select public._copa_metric($1,$2) m`, [evm, pm[1]])).m;
const m2 = (await one(`select public._copa_metric($1,$2) m`, [evm, pm[2]])).m;
ok(m0 === 4 && m1 === 0 && m2 === 1, 'BO2: victoria 3, empate 1, derrota 0 en la fase de grupos', { m0, m1, m2 });

// ===== 7. 2HG rechazado =====
const g2 = (await one(
  `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, status, is_official, event_type)
   values ($1,'2hg',now(),$2,'knockout','bo1','playing',true,'two_headed_giant') returning id`, [ws, USERS[0]])).id;
const e2hg = await rejects(() => db.query(`select public.conclude_event($1)`, [g2]));
ok(e2hg !== null, '2HG no se concluye por acá', e2hg);

console.log(fails === 0 ? '\nTodo OK' : `\n${fails} FALLOS`);
process.exit(fails === 0 ? 0 : 1);
