// Prueba (PGlite, cadena REAL) de manual_ops/diagnostico_podio_concluir/diagnostico_podio_si_se_concluye_SOLO_LECTURA.sql
// Uso: cd supabase/tests && node diagnostico-podio-concluir.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };
const SQL = fs.readFileSync(new URL('../manual_ops/diagnostico_podio_concluir/diagnostico_podio_si_se_concluye_SOLO_LECTURA.sql', import.meta.url), 'utf8');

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
const NAMES = ['Ana', 'Beto', 'Cami', 'Dani', 'Eli'];
for (let i = 1; i <= 5; i++) await db.query(`insert into auth.users (id,email,raw_user_meta_data) values ($1,$2,$3)`, [u(i), `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i - 1] })]);
await db.query(`insert into public.workspaces (id,name,slug,created_by) values ($1,'WS uno','ws-uno',$2)`, [WS, u(1)]);
await db.query(`alter table public.event_participants disable trigger user`).catch(() => {});

async function evento(nombre, resultados, dentro) {
  const E = (await one(`insert into public.draft_events (workspace_id,name,scheduled_for,created_by,competition_format,match_format,status,is_official,draft_started_at)
     values ($1,$2,'2026-12-01',$3,'round_robin','bo3','playing',true,'2026-12-01 20:00:00-03') returning id`, [WS, nombre, u(1)])).id;
  const p = {};
  for (let i = 1; i <= 5; i++) p[i] = (await one(`insert into public.event_participants (event_id,user_id,role) values ($1,$2,'player') returning id`, [E, u(i)])).id;
  for (const [a, b, w, juegos] of resultados) {
    const [lo, hi] = p[a] < p[b] ? [p[a], p[b]] : [p[b], p[a]];
    const pid = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [E, lo, hi])).id;
    if (w) {
      let n = 0;
      for (const gw of juegos) { n += 1; await db.query(`insert into public.matches (pairing_id, match_number, match_type, status, winner_participant_id, started_at, ended_at) values ($1,$2,'draft','completed',$3,'2026-12-01 21:00:00-03','2026-12-01 21:30:00-03')`, [pid, n, p[gw]]); }
      await db.query(`update public.pairings set official_winner_participant_id=$2 where id=$1`, [pid, p[w]]);
    }
  }
  if (dentro) await dentro(E, p);
  return { E, p };
}
const run = async () => (await db.query(SQL)).rows;

// Escenario 1: ciclo A>B>C>A (todos 2-0) y los tres le ganan 2-0 a D y E; D>E. A,B,C: 3 cruces ganados, todo igual salvo OMW/OGW.
const base = (extra) => [[1,2,1,[1,1]],[2,3,2,[2,2]],[3,1,3,[3,3]],[1,4,1,[1,1]],[1,5,1,[1,1]],[2,4,2,[2,2]],[2,5,2,[2,2]],[3,4,3,[3,3]],[3,5,3,[3,3]],[4,5,4,[4,4]], ...(extra ?? [])];
await evento('Draft traicion empate', base());
let rows = await run();
ok(rows.length === 5, 'una fila por jugador', rows.length);
ok(rows[0].veredicto.startsWith('NO CONCLUIBLE: "Empate máximo'), 'empate de 3 -> no concluible', rows[0].veredicto);
ok(rows.filter((r) => r.empatado_con_el_1ro).length === 3, '3 empatados arriba');
ok(rows.every((r) => r.podio_cliente === null), 'sin podio si no concluye');
console.log(rows.map((r) => [r.orden, r.jugador, r['1_cruces_ganados'], r.cruces_jugados, r['2_winrate_bo3'], r.partidas_ganadas + '/' + r.partidas_jugadas, r['4_omw'], r['5_ogw'], r.empatado_con_el_1ro].join(' | ')).join('\n'));

// Escenario 2: igual pero Ana le gana a Beto 2-1 (cambia winrate de partidas): se rompe.
await db.query(`update public.draft_events set deleted_at=now() where name='Draft traicion empate'`);
const r2 = base(); r2[0] = [1,2,1,[1,2,1]];
await evento('Draft traicion rompe', r2);
rows = await run();
ok(rows[0].veredicto.startsWith('CONCLUIBLE'), 'se rompe -> concluible', rows[0].veredicto);
const pos = Object.fromEntries(rows.map((r) => [r.jugador, [r.podio_cliente, r.pos_base]]));
console.log(JSON.stringify(pos), rows.map((r) => [r.jugador, r.pts_temporada, r.pts_global, r.config_temporada].join(':')).join(' '));
ok(rows.find((r) => r.orden === 1 && r.podio_cliente === 1) != null, 'el 1º del orden es 1º en el podio');
ok(rows.filter((r) => r.pos_base === 2).length >= 1, 'hay 2º en la base');

// Escenario 3: con grupo de desempate de 1er puesto activo sin resolver (4 integrantes): el campeón sale del cálculo y 2º/3º del resto.
await db.query(`update public.draft_events set deleted_at=now() where name='Draft traicion rompe'`);
await evento('Draft traicion grupo', r2, async (E, p) => {
  const g = (await one(`insert into public.event_tiebreak_groups (event_id, group_type, group_origin, status, round_number) values ($1,'fourth_place','round_robin_first_place','active',1) returning id`, [E])).id;
  await db.query(`insert into public.event_tiebreak_bracket_matches (group_id, bracket_phase, participant_a_id, participant_b_id) values ($1,'semi',$2,$3),($1,'semi',$4,$5),($1,'final',\$6,\$7)`, [g, p[1], p[4], p[2], p[3], p[1], p[2]]).catch((e) => console.log('bm:', e.message));
});
rows = await run();
ok(rows[0].desempate_en_base.startsWith('grupo fourth_place/round_robin_first_place/active'), 'muestra el grupo', rows[0].desempate_en_base);
console.log(rows.map((r) => [r.jugador, r.podio_cliente, r.pos_base].join(':')).join(' '));
ok(rows.find((r) => r.podio_cliente === 1)?.jugador === 'Beto', 'grupo sin resolver: campeón por el cálculo');
// Escenario 4: grupo resuelto (semis: Ana y Beto ganan; final: Beto) => 2º Ana, 3º Dani y Cami
await db.query(`update public.event_tiebreak_groups set status='resolved'`);
await db.query(`update public.event_tiebreak_bracket_matches b set winner_participant_id = case b.bracket_phase when 'final' then b.participant_b_id else b.participant_a_id end`);
rows = await run();
console.log(rows.map((r) => [r.jugador, r.podio_cliente, r.pos_base].join(':')).join(' '));

// Solo lectura: no cambia nada
const antes = await one(`select (select count(*) from public.draft_events) a, (select count(*) from public.pairings) b`);
await run();
const desp = await one(`select (select count(*) from public.draft_events) a, (select count(*) from public.pairings) b`);
ok(JSON.stringify(antes) === JSON.stringify(desp), 'no escribe nada');
console.log(fails === 0 ? '\nTodo OK' : `\n${fails} FALLO(S)`);
process.exit(fails ? 1 : 0);
