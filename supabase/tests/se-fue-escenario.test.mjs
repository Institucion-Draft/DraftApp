// Fase 4: escenario escenario_se_fue (armar/borrar/verificar). Valida verificar_SOLO_LECTURA.sql: el orden y el destino que muestra en SQL tienen que coincidir con la cascada real de la app (podium.ts).
// Uso:  cd supabase/tests && node --experimental-strip-types se-fue-escenario.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';
const P = await import(pathToFileURL(path.resolve('../../app/src/lib/podium.ts')).href);
const OPS = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops', 'escenario_se_fue');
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
for (let i = 1; i <= 8; i++) await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [`a5e7a00${i}-0000-4000-8000-000000000000`, `p${i}@x.com`, JSON.stringify({ display_name: `Prueba ${i}` })]);
const ws = (await db.query(`insert into public.workspaces (name, slug, created_by) values ('Grupo de prueba','grupo-de-prueba',$1) returning id`, [TO])).rows[0].id;
await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, TO]);
await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
const armar = fs.readFileSync(path.join(OPS, 'armar_eventos_prueba.sql'), 'utf8');
const borrar = fs.readFileSync(path.join(OPS, 'borrar_eventos_prueba.sql'), 'utf8');
const sqlText = fs.readFileSync(path.join(OPS, 'verificar_SOLO_LECTURA.sql'), 'utf8');
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const testEvents = async () => (await db.query(`select id::text from public.draft_events where id::text ~ '^f[0-9a-f]{7}-0000-4000-8000-0000000000[0-9a-f]{2}$' order by id`)).rows.map((r) => r.id);
const verif = async () => { const r = await db.exec(sqlText); return r[r.length - 1].rows; };

console.log('\n== 1. armar / borrar ==');
let e = await rejects(() => db.exec(armar));
ok(e === null, 'armar corre sin errores', e);
ok((await testEvents()).length === 3 && (await testEvents()).every((x) => x.startsWith('f7a5e700')), 'quedan 3 eventos f7a5e700', await testEvents());
const ev = (await db.query(`select right(id::text,1) n, status, champion_user_id is null nochamp, final_pending fp, is_official off, top_size is null notop, scheduled_for < now() - interval '7 days' viejo,
  (select count(*) from public.pairings p where p.event_id = de.id and p.official_winner_participant_id is null)::int pend from public.draft_events de where id::text like 'f7a5e700-%' order by id`)).rows;
ok(ev.every((x) => x.status === 'playing' && x.nochamp && x.off && x.notop && x.viejo), 'oficiales, sin top, en juego, sin campeon y de hace mas de 7 dias', ev);
ok(JSON.stringify(ev.map((x) => x.pend)) === JSON.stringify([5, 4, 0]), 'cruces pendientes: 5, 4 y 0', ev.map((x) => x.pend));
ok(JSON.stringify(ev.map((x) => x.fp)) === JSON.stringify([false, false, true]), 'final_pending solo en el evento 3', ev.map((x) => x.fp));
e = await rejects(() => db.exec(armar));
ok(e === null && (await testEvents()).length === 3, 're-correr armar es idempotente', e);
// El evento 2: el cruce 5 vs 6 lo gano Prueba 6 (se fue despues).
const c56 = (await db.query(`select u.display_name w, exists (select 1 from public.matches m where m.pairing_id = p.id and m.is_walkover) wo
  from public.pairings p join public.event_participants a on a.id = p.participant_a_id join public.event_participants b on b.id = p.participant_b_id
  join public.users ua on ua.id = a.user_id join public.users ub on ub.id = b.user_id
  join public.event_participants wp on wp.id = p.official_winner_participant_id join public.users u on u.id = wp.user_id
  where p.event_id = 'f7a5e700-0000-4000-8000-000000000002' and ua.display_name in ('Prueba 5','Prueba 6') and ub.display_name in ('Prueba 5','Prueba 6')`)).rows;
ok(c56.length === 1 && c56[0].w === 'Prueba 6' && c56[0].wo, 'evento 2: Prueba 5 vs Prueba 6 lo gana Prueba 6 por walkover', c56);

console.log('\n== 2. verificar_SOLO_LECTURA ==');
const before = (await db.query(`select (select count(*) from public.pairings) p, (select count(*) from public.matches) m, (select count(*) from public.draft_events) e, (select count(*) from public.event_participants) ep`)).rows[0];
const rows = await verif();
const A = rows.filter((r) => r.seccion.startsWith('A)'));
const B = rows.filter((r) => r.seccion.startsWith('B)'));
console.log('INFO A: ' + A.map((r) => `${r.evento_n}:${r.linea} ${r.detalle_2} ${r.control}`).join(' | '));
console.log('INFO B: ' + B.map((r) => `${r.linea} [${r.detalle_2}] ${r.detalle_3} ${r.control}`).join(' | '));
ok(A.length === 9 + 5 + 2 - 1 + 0 || A.length > 0, 'hay cruces con alguien que se fue', A.length);
ok(A.every((r) => r.control === 'OK' || r.control.startsWith('REVISAR: sin resolver')), 'los cruces resueltos coinciden con la regla', A.filter((r) => r.control !== 'OK'));
ok(A.filter((r) => r.evento_n === 2).length === 9 && A.filter((r) => r.evento_n === 2).every((r) => r.control === 'OK'), 'evento 2: los 9 cruces de Prueba 5 y 6 estan resueltos y OK', A.filter((r) => r.evento_n === 2).length);
ok(A.filter((r) => r.evento_n === 1).length === 0, 'evento 1: nadie se fue todavia', A.filter((r) => r.evento_n === 1).length);
ok(A.filter((r) => r.evento_n === 3).length === 13 && A.filter((r) => r.evento_n === 3).every((r) => r.control === 'OK'), 'evento 3: los 13 cruces de Prueba 7 y 8 OK', A.filter((r) => r.evento_n === 3).length);
const nombres = (arr) => arr.map((r) => r.linea.split(': ')[1]);
ok(JSON.stringify(nombres(B)) === JSON.stringify(['Prueba 5', 'Prueba 1', 'Prueba 6']), 'B: con el record real el orden es Prueba 5, 1, 6', nombres(B));
ok(B.every((r) => r.control === 'CAMBIA el orden'), 'B: el orden cambia respecto de contar los walkovers');
ok(JSON.stringify(B.map((r) => r.detalle_3.split('= ')[1])) === JSON.stringify(['Prueba 1', 'Prueba 6', 'Prueba 5']), 'B: contando walkovers (antes) daba Prueba 1, 6, 5', B.map((r) => r.detalle_3));

// La cascada de la app (podium.ts) sobre los mismos datos.
const evId = 'f7a5e700-0000-4000-8000-000000000003';
const parts = (await db.query(`select ep.id, u.display_name n, ep.left_event_at lft from public.event_participants ep join public.users u on u.id = ep.user_id where ep.event_id = $1`, [evId])).rows;
const prs = (await db.query(`select p.id, participant_a_id a, participant_b_id b, official_winner_participant_id w from public.pairings p where event_id = $1`, [evId])).rows;
const mts = (await db.query(`select pairing_id, status, is_walkover from public.matches where pairing_id in (select id from public.pairings where event_id = $1)`, [evId])).rows;
const forced = P.buildForcedPairingKeys(prs.map((p) => ({ id: p.id, participant_a_id: p.a, participant_b_id: p.b })), mts);
const results = prs.map((p) => ({ participantAId: p.a, participantBId: p.b, winnerParticipantId: p.w, isDraw: false, pointsA: p.w === p.a ? 1 : 0, pointsB: p.w === p.b ? 1 : 0, forced: forced.has(P.rrPairingKey(p.a, p.b)) }));
const inputs = parts.map((p) => ({ participantId: p.id, points: results.reduce((s, r) => s + (r.winnerParticipantId === p.id ? 1 : 0), 0), leftEventAt: p.lft ? String(p.lft) : null }));
const cur = P.computeFinalStandingsWithTiebreakSplit(inputs, results, 0);
const nameOf = Object.fromEntries(parts.map((p) => [p.id, p.n]));
ok(JSON.stringify(cur.cutoffTieGroup.map((id) => nameOf[id])) === JSON.stringify(['Prueba 5', 'Prueba 1', 'Prueba 6']), 'la app (podium.ts) da el mismo orden que la verificacion', cur.cutoffTieGroup.map((id) => nameOf[id]));
const old = P.computeFinalStandingsWithTiebreakSplit(inputs, results.map((r) => ({ ...r, forced: false })), 0);
ok(JSON.stringify(old.cutoffTieGroup.map((id) => nameOf[id])) === JSON.stringify(['Prueba 1', 'Prueba 6', 'Prueba 5']), 'y sin la correccion daba Prueba 1, 6, 5', old.cutoffTieGroup.map((id) => nameOf[id]));
const after = (await db.query(`select (select count(*) from public.pairings) p, (select count(*) from public.matches) m, (select count(*) from public.draft_events) e, (select count(*) from public.event_participants) ep`)).rows[0];
ok(JSON.stringify(before) === JSON.stringify(after), 'es de solo lectura: no cambio ninguna fila', { before, after });

console.log('\n== 3. borrar y rol no superusuario (como el SQL Editor) ==');
e = await rejects(() => db.exec(borrar));
ok(e === null && (await testEvents()).length === 0, 'borrar deja todo limpio', e);
await db.exec('drop function if exists pg_temp.rr_hash(text), pg_temp.rr_wr(uuid, uuid), pg_temp.rr_forced(uuid), pg_temp.rr_q(uuid, uuid, uuid[], boolean), pg_temp.rr_resolve(uuid, uuid[], boolean), pg_temp.rr_tier(uuid, uuid[], uuid[], boolean)');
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
const rr = await verif();
ok(rr.length === A.length + 3, 'verificar corre y devuelve las mismas filas', rr.length);
e = await rejects(() => db.exec(borrar));
ok(e === null && (await testEvents()).length === 0, 'borrar corre', e);
await db.exec('reset role');
console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
