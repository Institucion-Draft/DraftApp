// Valida verificar_SOLO_LECTURA.sql (Fase 2): el orden y el destino que muestra en SQL tienen que coincidir con la cascada real de la app (podium.ts).
// Uso:  cd supabase/tests && node --experimental-strip-types top4-verificar.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';
const P = await import(pathToFileURL(path.resolve('../../app/src/lib/podium.ts')).href);
const OPS = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops', 'escenario_top4_clasificacion');
let fails = 0;
const ok = (c, m, e) => { if (!c) fails++; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && e !== undefined ? '  -> ' + JSON.stringify(e) : '')); };

const db = await newDb();
await db.exec(`
  create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
  create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
  create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
`);
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) sql = sql.replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER').replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  await db.exec(sql);
}
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
await db.exec('create or replace function public.limit_workspaces_per_user() returns trigger language plpgsql as $f$ begin return new; end $f$;');
const TO = '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,'to@x.com','{"display_name":"To"}')`, [TO]);
for (let i = 1; i <= 9; i++) await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [`a5e7a00${i}-0000-4000-8000-000000000000`, `p${i}@x.com`, JSON.stringify({ display_name: `Prueba ${i}` })]);
const ws = (await db.query(`insert into public.workspaces (name, slug, created_by) values ('Grupo de prueba','grupo-de-prueba',$1) returning id`, [TO])).rows[0].id;
await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, TO]);
await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
await db.exec(fs.readFileSync(path.join(OPS, 'armar_eventos_prueba.sql'), 'utf8'));

const sqlText = fs.readFileSync(path.join(OPS, 'verificar_SOLO_LECTURA.sql'), 'utf8');
const before = (await db.query(`select (select count(*) from public.pairings) p, (select count(*) from public.draft_events) e, (select count(*) from public.event_participants) ep`)).rows[0];

/** Corre la verificación para un evento (cambiando el id de la línea "ev") y devuelve las filas. */
async function verif(evId) {
  const sql = sqlText.replace("'f5a5e700-0000-4000-8000-000000000002'::uuid", `'${evId}'::uuid`);
  const res = await db.exec(sql);
  return res[res.length - 1].rows;
}

/** La cascada de la app sobre los mismos datos. */
async function app(evId) {
  const parts = (await db.query(`select id, user_id from public.event_participants where event_id = $1 and role = 'player'`, [evId])).rows;
  const prs = (await db.query(`select participant_a_id a, participant_b_id b, official_winner_participant_id w from public.pairings where event_id = $1`, [evId])).rows;
  const results = prs.map((p) => ({ participantAId: p.a, participantBId: p.b, winnerParticipantId: p.w, isDraw: false, pointsA: p.w === p.a ? 1 : 0, pointsB: p.w === p.b ? 1 : 0 }));
  const inputs = parts.map((p) => ({ participantId: p.id, points: results.reduce((s, r) => s + (r.winnerParticipantId === p.id ? 1 : 0), 0), leftEventAt: null }));
  const cur = P.computeFinalStandingsWithTiebreakSplit(inputs, results);
  const group = cur.fourthPlaceTieGroup;
  const br = P.computeFourthPlaceTiebreakBracket(group, results);
  const players = new Set(br.matches.flatMap((m) => [m.a.participantId, m.b.participantId]).filter(Boolean));
  const nameOf = Object.fromEntries((await db.query(`select ep.id, u.display_name n from public.event_participants ep join public.users u on u.id = ep.user_id where ep.event_id = $1`, [evId])).rows.map((r) => [r.id, r.n]));
  return { standings: cur.standings.map((id) => nameOf[id]), group: group.map((id) => nameOf[id]), semis: [...players].map((id) => nameOf[id]) };
}

for (const [n, label] of [[1, 'clasificación (8 jug.)'], [2, '5 empatados por el 4º (9 jug.)'], [3, 'control 3 empatados (8 jug.)']]) {
  const evId = `f5a5e700-0000-4000-8000-00000000000${n}`;
  console.log(`\n== Evento ${n}: ${label} ==`);
  const rows = await verif(evId);
  const a = await app(evId);
  console.log('INFO ' + rows.map((r) => `${r.puesto_cascada}.${r.jugador}[${r.victorias}] ${r.destino}`).join(' | '));
  ok(JSON.stringify(rows.map((r) => r.jugador)) === JSON.stringify(a.standings), 'el orden de la cascada en SQL es el mismo que el de la app', { sql: rows.map((r) => r.jugador), app: a.standings });
  const grpSql = rows.filter((r) => r.empatado_en_el_corte_del_4o !== 'no').map((r) => r.jugador);
  ok(JSON.stringify(grpSql) === JSON.stringify(a.group), 'los empatados en el corte coinciden', { sql: grpSql, app: a.group });
  if (a.group.length >= 4) {
    const semis = rows.filter((r) => r.destino.startsWith('SEMI')).map((r) => r.jugador).sort();
    ok(JSON.stringify(semis) === JSON.stringify([...a.semis].sort()), 'los que juegan las semis coinciden', { sql: semis, app: a.semis });
  }
  if (n === 2) {
    ok(rows.length === 9 && grpSql.length === 5, 'hay 5 empatados por el 4º', grpSql);
    const out = rows.filter((r) => r.destino.startsWith('AFUERA'));
    ok(out.length === 1 && out[0].puesto_cascada === 8, 'queda afuera uno solo: el último de la cascada entre los empatados (puesto 8 de 9)', out);
    ok(rows.filter((r) => r.destino.startsWith('SEMI A')).length === 2 && rows.filter((r) => r.destino.startsWith('SEMI B')).length === 2, 'semi A y semi B con 2 jugadores cada una');
    ok(/el que queda afuera es el último de la cascada/.test(rows[0].resumen), 'el resumen lo confirma', rows[0].resumen);
    ok(rows.every((r) => r.se_separa_por && r.se_separa_por.length > 0), 'todos tienen el nivel en que se separan');
    console.log('INFO niveles: ' + rows.map((r) => `${r.jugador}: ${r.se_separa_por}`).join(' || '));
  }
}
const after = (await db.query(`select (select count(*) from public.pairings) p, (select count(*) from public.draft_events) e, (select count(*) from public.event_participants) ep`)).rows[0];
console.log('');
ok(JSON.stringify(before) === JSON.stringify(after), 'es de solo lectura: no cambió ninguna fila de pairings, eventos ni inscriptos', { before, after });
console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
