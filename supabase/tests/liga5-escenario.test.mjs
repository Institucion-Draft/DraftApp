// Fase 3: escenario escenario_liga_5_empatados_primero (armar/borrar/verificar). Valida verificar_SOLO_LECTURA.sql: el orden y el destino que muestra en SQL tienen que coincidir con la cascada real de la app (podium.ts).
// Uso:  cd supabase/tests && node --experimental-strip-types liga5-escenario.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';
const P = await import(pathToFileURL(path.resolve('../../app/src/lib/podium.ts')).href);
const OPS = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops', 'escenario_liga_5_empatados_primero');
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
const armar = fs.readFileSync(path.join(OPS, 'armar_eventos_prueba.sql'), 'utf8');
const borrar = fs.readFileSync(path.join(OPS, 'borrar_eventos_prueba.sql'), 'utf8');
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const testEvents = async () => (await db.query(`select id::text from public.draft_events where id::text ~ '^f[0-9a-f]{7}-0000-4000-8000-0000000000[0-9a-f]{2}$' order by id`)).rows.map((r) => r.id);

console.log('\n== 1. armar / borrar ==');
let e = await rejects(() => db.exec(armar));
ok(e === null, 'armar corre sin errores', e);
ok((await testEvents()).length === 3 && (await testEvents()).every((x) => x.startsWith('f6a5e700')), 'quedan 3 eventos f6a5e700', await testEvents());
const wins = (await db.query(`select de.id::text id, string_agg(coalesce(w.n,0)::text, ',' order by u.display_name) s, bool_and(de.is_official) off, bool_and(de.top_size is null) notop, bool_and(de.status = 'playing') pl
  from public.draft_events de join public.event_participants ep on ep.event_id = de.id and ep.role='player' join public.users u on u.id = ep.user_id
  left join (select official_winner_participant_id id, count(*) n from public.pairings group by 1) w on w.id = ep.id
  where de.id::text like 'f6a5e700-%' group by de.id order by de.id`)).rows;
ok(JSON.stringify(wins.map((r) => r.s)) === JSON.stringify(['4,4,4,4,4,1,0', '3,3,3,3,3,2,1,0', '3,3,3,3,1,2']), 'victorias por jugador como dice el escenario', wins.map((r) => r.s));
ok(wins.every((r) => r.off && r.notop && r.pl), 'oficiales, sin top y en juego');
ok((await db.query(`select count(*)::int c from public.pairings where event_id::text like 'f6a5e700-%' and official_winner_participant_id is null`)).rows[0].c === 10, 'sólo el evento 2 tiene cruces pendientes (10)');
const fp = (await db.query(`select right(id::text, 1) n, final_pending fp, champion_user_id is null nochamp, status, scheduled_for < now() - interval '7 days' viejo from public.draft_events where id::text like 'f6a5e700-%' order by id`)).rows;
ok(JSON.stringify(fp.map((r) => r.fp)) === JSON.stringify([true, false, true]), 'final_pending: eventos 1 y 3 con el desempate liberado, el 2 no', fp);
ok(fp.every((r) => r.nochamp && r.status === 'playing' && r.viejo), 'sin campeón, en juego y con más de 7 días (aparece "Dar por concluido")', fp);
e = await rejects(() => db.exec(armar));
ok(e === null && (await testEvents()).length === 3, 're-correr armar es idempotente', e);
e = await rejects(() => db.exec(borrar));
ok(e === null && (await testEvents()).length === 0, 'borrar deja todo limpio', e);
await db.exec(armar);

const sqlText = fs.readFileSync(path.join(OPS, 'verificar_SOLO_LECTURA.sql'), 'utf8');
const before = (await db.query(`select (select count(*) from public.pairings) p, (select count(*) from public.draft_events) e, (select count(*) from public.event_participants) ep`)).rows[0];
async function verifAll() {
  const res = await db.exec(sqlText);
  return res[res.length - 1].rows;
}
const ALL = await verifAll();
const verif = async (evId) => (await verifAll()).filter((r) => r.evento_n === Number(evId.slice(-1)));
async function app(evId) {
  const parts = (await db.query(`select id, user_id from public.event_participants where event_id = $1 and role = 'player'`, [evId])).rows;
  const prs = (await db.query(`select participant_a_id a, participant_b_id b, official_winner_participant_id w from public.pairings where event_id = $1`, [evId])).rows;
  const results = prs.map((p) => ({ participantAId: p.a, participantBId: p.b, winnerParticipantId: p.w, isDraw: false, pointsA: p.w === p.a ? 1 : 0, pointsB: p.w === p.b ? 1 : 0 }));
  const inputs = parts.map((p) => ({ participantId: p.id, points: results.reduce((s, r) => s + (r.winnerParticipantId === p.id ? 1 : 0), 0), leftEventAt: null }));
  const cur = P.computeFinalStandingsWithTiebreakSplit(inputs, results, 0);
  const nameOf = Object.fromEntries((await db.query(`select ep.id, u.display_name n from public.event_participants ep join public.users u on u.id = ep.user_id where ep.event_id = $1`, [evId])).rows.map((r) => [r.id, r.n]));
  return { standings: cur.standings.map((id) => nameOf[id]), group: cur.cutoffTieGroup.map((id) => nameOf[id]) };
}
for (const [n, label] of [[1, 'jugar (7 jug.)'], [2, 'concluir (8 jug.)'], [3, 'control 4 empatados (6 jug.)']]) {
  const evId = `f6a5e700-0000-4000-8000-00000000000${n}`;
  console.log(`\n== Evento ${n}: ${label} ==`);
  const rows = await verif(evId);
  const a = await app(evId);
  console.log('INFO ' + rows.map((r) => `${r.jugador}[${r.victorias}] ${r.puesto_texto}`).join(' | '));
  ok(JSON.stringify(rows.map((r) => r.jugador)) === JSON.stringify(a.standings), 'el orden de la cascada en SQL es el mismo que el de la app', { sql: rows.map((r) => r.jugador), app: a.standings });
  const grp = rows.filter((r) => !r.empate_por_el_1o.startsWith('no')).map((r) => r.jugador);
  ok(JSON.stringify(grp) === JSON.stringify(a.group), 'los empatados por el 1º coinciden', { sql: grp, app: a.group });
  const byPos = (k) => rows.filter((r) => r.puesto_final === k).length;
  ok(rows.every((r) => r.fuente.startsWith('proyectado')), 'en juego: puesto proyectado', rows.map((r) => r.fuente));
  if (n < 3) {
    ok(grp.length === 5, 'hay 5 empatados por el 1er puesto', grp);
    ok(byPos(1) === 1 && rows[0].puesto_final === 1, 'un solo 1ro (el mejor de la cascada)', rows.map((r) => r.puesto_final));
    ok(byPos(2) === 4, 'los otros 4 empatados comparten el 2do', rows.map((r) => r.puesto_final));
    ok(rows.filter((r) => r.empate_por_el_1o === 'no (menos victorias)').every((r) => r.puesto_final >= 3 && r.puesto_texto.includes('por debajo')), 'los de menos victorias quedan por debajo');
    if (n === 1) ok(JSON.stringify(rows.slice(5).map((r) => r.puesto_final)) === JSON.stringify([3, 4]), 'evento 1: Prueba 6 3ro y Prueba 7 4to (por debajo)', rows.slice(5).map((r) => r.puesto_final));
    if (n === 2) ok(JSON.stringify(rows.slice(5).map((r) => r.puesto_final)) === JSON.stringify([3, 4, 5]), 'evento 2: Prueba 6, 7 y 8 por debajo (3ro, 4to, 5to)', rows.slice(5).map((r) => r.puesto_final));
  } else {
    ok(grp.length === 4, '4 empatados', grp);
    ok(JSON.stringify(rows.slice(0, 4).map((r) => r.puesto_final)) === JSON.stringify([1, 2, 3, 3]), 'control: 1ro, 2do y los dos perdedores de semi comparten el 3ro', rows.map((r) => r.puesto_final));
    ok(JSON.stringify(rows.slice(4).map((r) => r.puesto_final)) === JSON.stringify([4, 5]), 'y los otros dos por debajo (4to y 5to)', rows.map((r) => r.puesto_final));
  }
}
const after = (await db.query(`select (select count(*) from public.pairings) p, (select count(*) from public.draft_events) e, (select count(*) from public.event_participants) ep`)).rows[0];
console.log('');
ok(JSON.stringify(before) === JSON.stringify(after), 'es de solo lectura: no cambió ninguna fila', { before, after });

console.log('\n== Evento 1 con el desempate ya armado: el cortado queda POR DEBAJO ==');
{
  const ev1 = 'f6a5e700-0000-4000-8000-000000000001';
  const r0 = await verif(ev1);
  const ids = (await db.query(`select ep.id, u.display_name n from public.event_participants ep join public.users u on u.id = ep.user_id where ep.event_id = $1`, [ev1])).rows;
  const idOf = (n) => ids.find((x) => x.n === n).id;
  const order = r0.filter((r) => !r.empate_por_el_1o.startsWith('no')).map((r) => r.jugador); // cascada de los 5
  const gid = (await db.query(`insert into public.event_tiebreak_groups (event_id, round_number, group_type, group_origin, status, pending_bracket_matches) values ($1, 1, 'fourth_place', 'round_robin_first_place', 'active', '[]'::jsonb) returning id`, [ev1])).rows[0].id;
  for (const [i, n] of order.slice(0, 4).entries()) {
    const u = (await db.query(`select user_id from public.event_participants where id = $1`, [idOf(n)])).rows[0].user_id;
    await db.query(`insert into public.event_tiebreak_group_participants (group_id, participant_id, user_id, seed) values ($1,$2,$3,$4)`, [gid, idOf(n), u, i + 1]);
  }
  const r1 = await verif(ev1);
  console.log('INFO ' + r1.map((r) => `${r.jugador}: ${r.puesto_texto}`).join(' | '));
  const cut = r1.find((r) => r.empate_por_el_1o.startsWith('empatado, pero CORTADO'));
  ok(cut && cut.jugador === order[4], 'el 5to de la cascada figura como CORTADO', cut);
  ok(JSON.stringify(r1.filter((r) => r.jugador !== cut.jugador && !r.empate_por_el_1o.startsWith('no')).map((r) => r.puesto_final)) === JSON.stringify([1, 2, 3, 3]), 'los 4 del desempate: 1ro, 2do, 3ro compartido');
  ok(cut.puesto_final === 4 && /CORTADO/.test(cut.puesto_texto) && !/compartido/.test(cut.puesto_texto), 'el cortado queda 4to, por debajo y SIN compartir el 2do', cut.puesto_texto);
  ok(JSON.stringify(r1.filter((r) => r.empate_por_el_1o === 'no (menos victorias)').map((r) => r.puesto_final)) === JSON.stringify([5, 6]), 'y los de menos victorias siguen debajo (5to y 6to)');
  await db.query(`delete from public.event_tiebreak_group_participants where group_id = $1`, [gid]);
  await db.query(`delete from public.event_tiebreak_groups where id = $1`, [gid]);
}

console.log('\n== Con un rol no superusuario (como el SQL Editor) ==');
// En el SQL Editor real cada ejecución es otra sesión: acá se tiran las funciones temporales de la sesión del test para que las cree el nuevo rol.
await db.exec('drop function if exists pg_temp.rr_hash(text), pg_temp.rr_wr(uuid, uuid), pg_temp.rr_resolve(uuid, uuid[]), pg_temp.rr_tier(uuid, uuid[], uuid[])');
await db.exec(`
  create role editor_sim nologin bypassrls;
  grant anon, authenticated, service_role to editor_sim;
  grant usage on schema public, auth, extensions to editor_sim;
  grant all on all tables in schema public to editor_sim;
  grant all on all sequences in schema public to editor_sim;
  grant execute on all functions in schema public to editor_sim;
  grant select on auth.users to editor_sim;
  set role editor_sim;
`);
e = await rejects(() => db.exec(armar));
ok(e === null && (await testEvents()).length === 3, 'armar corre', e);
const rr = await verifAll();
ok(rr.length === 21, 'verificar corre y devuelve 21 filas (7+8+6)', rr.length);
e = await rejects(() => db.exec(borrar));
ok(e === null && (await testEvents()).length === 0, 'borrar corre', e);
await db.exec('reset role');
console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
