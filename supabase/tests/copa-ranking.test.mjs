// Medallas de 2º y 3º de la Copa en el Ranking Global (0173), sobre la cadena REAL de migraciones en PGlite.
// Arma una Copa OFICIAL (knockout, 8 jugadores, BO1), la juega con los triggers reales y compara qué dan
// v_event_final_positions, v_workspace_points y v_workspace_placements ANTES y DESPUÉS de la 0173.
// Uso:  cd supabase/tests && node copa-ranking.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };

const NEW = '0173_ranking_global_medallas_copa.sql';
const db = await newDb();
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

// Cadena completa menos la 0173 (0149 es un snapshot que "falla si ya existe": se le tolera).
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x !== NEW && !/^018[89]_/.test(x))) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
}
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
const applyNew = () => db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, NEW), 'utf8'));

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

/** Qué dan las tres vistas para un evento (y las medallas del jugador). */
async function snapshot(ev) {
  const pos = await q(`select user_id, position from public.v_event_final_positions where event_id = $1 order by position`, [ev]);
  const pts = await q(`select user_id, position, points from public.v_workspace_points_breakdown where event_id = $1 order by position`, [ev]);
  const medals = await q(`select user_id, second_places::int s, third_places::int th from public.v_workspace_placements`);
  const champs = await q(`select user_id, championships::int c from public.v_player_workspace_stats where workspace_id = $1 and championships > 0`, [ws]);
  const by = (rows, k) => Object.fromEntries(rows.map((r) => [nameOf(r.user_id), r[k]]));
  return {
    posiciones: by(pos, 'position'),
    puntos: by(pts, 'points'),
    segundos: by(medals.filter((r) => r.s > 0), 's'),
    terceros: by(medals.filter((r) => r.th > 0), 'th'),
    copas: by(champs, 'c'),
  };
}

// ===== Copa oficial: la copa principal completa, la Consuelo todavía no =====
const ptoUser = async (pid) => (await one(`select user_id from public.event_participants where id = $1`, [pid])).user_id;
const bracketOf = (ev, origin) => q(`select bm.bracket_phase, bm.participant_a_id, bm.participant_b_id, bm.winner_participant_id from public.event_tiebreak_bracket_matches bm
  join public.event_tiebreak_groups g on g.id = bm.group_id where g.event_id = $1 and g.group_origin = $2`, [ev, origin]);
const ALL = ['round_of_16', 'quarter', 'semi', 'final', 'third_place'];

const cup = await newCup('Copa oficial', true);
await play(cup, ALL, 'knockout_bracket');
const mainRows = await bracketOf(cup, 'knockout_bracket');
const fin = mainRows.find((r) => r.bracket_phase === 'final');
const champ = await ptoUser(fin.winner_participant_id);
const sub = await ptoUser(fin.winner_participant_id === fin.participant_a_id ? fin.participant_b_id : fin.participant_a_id);
const tercero = await ptoUser(mainRows.find((r) => r.bracket_phase === 'third_place').winner_participant_id);
const st1 = await one(`select status, champion_user_id from public.draft_events where id = $1`, [cup]);
ok(st1.champion_user_id === champ, 'la final de la copa principal corona al campeón del evento');
ok(st1.status === 'playing', 'con la Consuelo sin jugar el evento sigue en juego (0135: se completa cuando terminan las dos copas)', st1);
const consueloIni = await q(`select 1 from public.event_tiebreak_groups where event_id = $1 and group_origin = 'knockout_second_chance'`, [cup]);
ok(consueloIni.length === 1, 'la Consuelo se sorteó sola al resolverse los primeros partidos');
const parcial = await snapshot(cup);
ok(Object.keys(parcial.posiciones).length === 0 && Object.keys(parcial.puntos).length === 0,
  'HALLAZGO: mientras la Consuelo no termina, la Copa principal todavía no da posiciones ni puntos', parcial);

// ===== Se juega la Consuelo: el evento se completa =====
await play(cup, ALL, 'knockout_second_chance');
const st2 = await one(`select status, champion_user_id from public.draft_events where id = $1`, [cup]);
ok(st2.status === 'completed' && st2.champion_user_id === champ, 'al terminar las dos copas el evento queda completado', st2);

console.log('\n--- ANTES de 0173, Copa completada ---');
const antes2 = await snapshot(cup);
console.log(JSON.stringify(antes2));
ok(antes2.posiciones[nameOf(champ)] === 1 && antes2.posiciones[nameOf(sub)] === 2 && antes2.posiciones[nameOf(tercero)] === 3,
  'v_event_final_positions: 1º, 2º y 3º de la Copa principal');
ok((antes2.puntos[nameOf(sub)] ?? 0) > 0 && (antes2.puntos[nameOf(tercero)] ?? 0) > 0, 'v_workspace_points_breakdown: subcampeón y tercero ya suman puntos');
ok(antes2.copas[nameOf(champ)] === 1, 'el campeón ya cuenta como Copa (championships)');
ok(!(nameOf(sub) in antes2.segundos), 'BUG confirmado: v_workspace_placements NO cuenta el 2º puesto de la Copa', antes2.segundos);
ok(!(nameOf(tercero) in antes2.terceros), 'BUG confirmado: v_workspace_placements NO cuenta el 3er puesto de la Copa', antes2.terceros);

// Copa Consuelo: da puntos fijos 3/1/1 (v_consuelo_positions) y no debe dar medallas.
const consuelo = await q(`select user_id, position from public.v_consuelo_positions where event_id = $1 order by position`, [cup]);
ok(consuelo.map((r) => r.position).join() === '1001,1002,1003', 'Consuelo: v_consuelo_positions da 1001/1002/1003', consuelo);
const cpuntos = await q(`select user_id, points from public.v_workspace_points_breakdown where event_id = $1 and position >= 1000 order by position`, [cup]);
ok(cpuntos.map((r) => r.points).join() === '3,1,1', 'Consuelo: suma 3 / 1 / 1 puntos', cpuntos);

// Un evento sandbox (no oficial) nunca cuenta: por eso una prueba manual con sandbox no sirve para esto.
const sbx = await newCup('Copa sandbox', false);
await play(sbx, ALL, 'knockout_bracket');
await play(sbx, ALL, 'knockout_second_chance');
const sbxAntes = await snapshot(sbx);
ok((await one(`select status from public.draft_events where id = $1`, [sbx])).status === 'completed', 'la Copa sandbox también se completó');
ok(Object.keys(sbxAntes.posiciones).length === 0 && Object.keys(sbxAntes.puntos).length === 0, 'una Copa sandbox no da posiciones ni puntos (is_official = false)', sbxAntes);

// ===== Snapshots para comparar antes/después =====
const antesPts = await q(`select user_id, workspace_id, points from public.v_workspace_points order by 1,2`);
const antesBrk = await q(`select user_id, event_id, position, points from public.v_workspace_points_breakdown order by 1,2,3`);
const antesPos = await q(`select user_id, event_id, position from public.v_event_final_positions order by 1,2,3`);
const optsAntes = (await one(`select reloptions from pg_class where oid = 'public.v_workspace_placements'::regclass`)).reloptions;
const medAntes = await q(`select * from public.v_workspace_placements order by user_id`);

// ===== Prueba de aborto: una vista con sólo UN filtro reconocible no se parcha =====
{
  const orig = (await one(`select pg_get_viewdef('public.v_workspace_placements'::regclass, true) d`)).d.replace(/;\s*$/, '');
  const o = `ARRAY['round_robin_topcut'::text, 'swiss_topcut'::text]`;
  const i = orig.indexOf(o);
  const tocada = orig.slice(0, i) + `ARRAY['round_robin_topcut'::text, 'swiss_topcut'::text, 'knockout_bracket'::text]` + orig.slice(i + o.length);
  await db.exec(`create or replace view public.v_workspace_placements as ${tocada}`);
  let msg = '';
  try { await applyNew(); } catch (e) { msg = e.message; }
  await db.exec('rollback');
  ok(/se esperaban 2/.test(msg), 'con un solo filtro reconocible la migración aborta', msg);
  await db.exec(`create or replace view public.v_workspace_placements as ${orig}`);
  const aun = (await one(`select pg_get_viewdef('public.v_workspace_placements'::regclass, true) d`)).d;
  ok(!aun.includes('knockout_bracket'), 'tras el aborto no quedó nada aplicado');
}

// ===== Aplicar 0173 (y otra vez: idempotente) =====
await applyNew();
await applyNew();
console.log('\n--- DESPUÉS de 0173 ---');
const desp = await snapshot(cup);
console.log(JSON.stringify(desp));
ok(desp.segundos[nameOf(sub)] === 1, 'el subcampeón de la Copa suma 1 segundo puesto', desp.segundos);
ok(desp.terceros[nameOf(tercero)] === 1, 'el tercero de la Copa suma 1 tercer puesto', desp.terceros);
ok(!(nameOf(champ) in desp.segundos) && !(nameOf(champ) in desp.terceros), 'el campeón no suma 2º ni 3º');
ok(desp.copas[nameOf(champ)] === 1, 'el campeón sigue contando 1 Copa');
ok(Object.keys(desp.segundos).length === 1 && Object.keys(desp.terceros).length === 1, 'nadie más suma medallas (ni la Consuelo ni el perdedor del 3er puesto)', desp);
ok(JSON.stringify(desp.posiciones) === JSON.stringify(antes2.posiciones), 'v_event_final_positions no cambia');
ok(JSON.stringify(desp.puntos) === JSON.stringify(antes2.puntos), 'los puntos del Ranking Global no cambian');
ok(JSON.stringify(await q(`select user_id, workspace_id, points from public.v_workspace_points order by 1,2`)) === JSON.stringify(antesPts), 'v_workspace_points idéntica');
ok(JSON.stringify(await q(`select user_id, event_id, position, points from public.v_workspace_points_breakdown order by 1,2,3`)) === JSON.stringify(antesBrk), 'v_workspace_points_breakdown idéntica');
ok(JSON.stringify(await q(`select user_id, event_id, position from public.v_event_final_positions order by 1,2,3`)) === JSON.stringify(antesPos), 'v_event_final_positions idéntica');
const optsDesp = (await one(`select reloptions from pg_class where oid = 'public.v_workspace_placements'::regclass`)).reloptions;
ok(JSON.stringify(optsAntes) === JSON.stringify(optsDesp), 'se conservan las opciones de la vista', { optsAntes, optsDesp });
const grants = await q(`select grantee, privilege_type from information_schema.role_table_grants where table_name = 'v_workspace_placements' and grantee in ('anon','authenticated') and privilege_type = 'SELECT' order by 1`);
ok(grants.length === 2, 'siguen los permisos de lectura para anon y authenticated', grants);
const medDesp = await q(`select * from public.v_workspace_placements order by user_id`);
const cambiaron = medDesp.filter((r) => { const a = medAntes.find((x) => x.user_id === r.user_id); return !a || a.second_places !== r.second_places || a.third_places !== r.third_places; });
ok(cambiaron.length === 2, 'sólo cambian las medallas de los dos jugadores de la Copa', cambiaron.map((r) => nameOf(r.user_id)));

// Una segunda Copa: con la copa principal terminada pero la Consuelo sin jugar, todavía no cuenta; al terminar, sí.
const cup2 = await newCup('Copa 2', true);
await play(cup2, ALL, 'knockout_bracket');
const sum = async () => { const m = await q(`select second_places::int s, third_places::int th from public.v_workspace_placements`); return { s: m.reduce((x, r) => x + r.s, 0), t: m.reduce((x, r) => x + r.th, 0) }; };
const mid = await sum();
ok(mid.s === 1 && mid.t === 1, 'la segunda Copa, con la Consuelo sin jugar, todavía no suma medallas', mid);
await play(cup2, ALL, 'knockout_second_chance');
const fin2 = await sum();
ok(fin2.s === 2 && fin2.t === 2, 'al completarse suma su 2º y su 3º', fin2);
const sbxDesp = await snapshot(sbx);
ok(Object.keys(sbxDesp.posiciones).length === 0, 'la Copa sandbox sigue sin contar');

console.log(fails ? `\n${fails} FALLA(S)` : '\nTodo OK');
process.exit(fails ? 1 : 0);
