// Fase 2 (escenario SQL) + limpieza unificada de eventos de prueba. Corre la cadena REAL de migraciones en PGlite.
// Uso:  cd supabase/tests && node top4-escenario.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

const OPS = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops');
const read = (...p) => fs.readFileSync(path.join(OPS, ...p), 'utf8');
let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

const db = await newDb();
await db.exec(`
  create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
  create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
  create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
`);
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) sql = sql.replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER').replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
}
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
await db.exec('create or replace function public.limit_workspaces_per_user() returns trigger language plpgsql as $f$ begin return new; end $f$;');

const TO = '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,'to@x.com','{"display_name":"To"}')`, [TO]);
for (let i = 1; i <= 9; i++) {  // el auth.users de PGlite no tiene todas las columnas de Supabase: los usuarios se dan de alta acá (los scripts los reusan)
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [`a5e7a00${i}-0000-4000-8000-000000000000`, `p${i}@x.com`, JSON.stringify({ display_name: `Prueba ${i}` })]);
}
const ws = (await db.query(`insert into public.workspaces (name, slug, created_by) values ('Grupo de prueba','grupo-de-prueba',$1) returning id`, [TO])).rows[0].id;
await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, TO]);
await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false)`); // como el SQL Editor
// Un evento REAL (id aleatorio): ninguna limpieza lo puede tocar.
const real = (await db.query(`insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, status, is_official) values ($1,'Evento real',now(),$2,'round_robin','bo1','scheduled',false) returning id`, [ws, TO])).rows[0].id;

const testEvents = async () => (await db.query(`select id::text, name from public.draft_events where id::text ~ '^f[0-9a-f]{7}-0000-4000-8000-0000000000[0-9a-f]{2}$' order by id`)).rows;
const prefixes = async () => [...new Set((await testEvents()).map((e) => e.id.slice(0, 8)))];

console.log('\n== 1. Escenario de la Fase 2: se arma y deja lo esperado ==');
const armar2 = read('escenario_top4_clasificacion', 'armar_eventos_prueba.sql');
let e = await rejects(() => db.exec(armar2));
ok(e === null, 'armar_eventos_prueba.sql corre sin errores (9 usuarios de prueba)', e);
const evs = await testEvents();
ok(evs.length === 3 && evs.every((x) => x.id.startsWith('f5a5e700')), 'quedan 3 eventos f5a5e700', evs);
const wins = (await db.query(`select de.id::text id, string_agg(coalesce(w.n,0)::text, ',' order by u.display_name) s
  from public.draft_events de join public.event_participants ep on ep.event_id = de.id and ep.role='player'
  join public.users u on u.id = ep.user_id
  left join (select official_winner_participant_id id, count(*) n from public.pairings group by 1) w on w.id = ep.id
  where de.id::text like 'f5a5e700-%' group by de.id order by de.id`)).rows.map((r) => r.s);
ok(JSON.stringify(wins) === JSON.stringify(['7,6,4,4,4,2,1,0', '8,7,6,3,3,3,3,3,0', '7,6,5,3,3,3,1,0']), 'victorias por jugador como dice el escenario', wins);
const pend = (await db.query(`select count(*)::int c from public.pairings where event_id::text like 'f5a5e700-%' and official_winner_participant_id is null`)).rows[0].c;
ok(pend === 0, 'toda la fase regular está jugada', pend);
const fmt = (await db.query(`select distinct competition_format cf, top_size ts, match_format mf, status from public.draft_events where id::text like 'f5a5e700-%'`)).rows;
ok(fmt.length === 1 && fmt[0].cf === 'round_robin' && fmt[0].ts === 4 && fmt[0].mf === 'bo1' && fmt[0].status === 'playing', 'Liga BO1 + Top 4 en juego', fmt);
e = await rejects(() => db.exec(armar2));
ok(e === null && (await testEvents()).length === 3, 're-correr armar es idempotente', e);

console.log('\n== 2. Cada armar limpia los eventos de prueba de los otros escenarios ==');
const otros = [
  ['escenario_suizo_bye', 'f1b7e000'],
  ['escenario_concluir_fase1', 'f1a5e700'],
  ['escenario_concluir_fase3', 'f3a5e700'],
  ['escenario_concluir_fase4', 'f4a5e700'],
  ['escenario_concluir_fase2', 'f2a5e700'],
];
const pegados = [];
for (const [dir, pref] of otros) {
  const err = await rejects(() => db.exec(read(dir, 'armar_eventos_prueba.sql')));
  if (err) { console.log('INFO  ' + dir + ' no se pudo armar en PGlite: ' + err.slice(0, 120)); await db.exec('rollback').catch(() => {}); continue; }
  const p = await prefixes();
  pegados.push(pref);
  ok(p.length === 1 && p[0] === pref, `${dir}: tras armar quedan sólo sus eventos (${pref})`, p);
}
ok(pegados.length >= 2, 'al menos dos escenarios más se pudieron armar encima', pegados);
e = await rejects(() => db.exec(armar2));
ok(e === null && JSON.stringify(await prefixes()) === JSON.stringify(['f5a5e700']), 'y volver a armar la Fase 2 deja sólo los suyos', e);

console.log('\n== 3. borrar_TODOS_los_eventos_de_prueba.sql ==');
// Acumulamos a propósito: un evento de cada rango, armados SIN limpiar (inserts directos), más resultados y partidas.
await db.exec(read('escenario_suizo_bye', 'armar_eventos_prueba.sql'));
for (const pref of ['f1a5e700', 'f3a5e700', 'f4a5e700']) {
  await db.query(`insert into public.draft_events (id, workspace_id, name, scheduled_for, created_by, competition_format, match_format, status, is_official) values ($1,$2,'acumulado',now(),$3,'round_robin','bo1','scheduled',false)`, [`${pref}-0000-4000-8000-0000000000ff`, ws, TO]);
}
ok((await prefixes()).length === 4, 'hay eventos de 4 rangos distintos acumulados', await prefixes());
const borrarTodos = read('borrar_TODOS_los_eventos_de_prueba.sql');
e = await rejects(() => db.exec(borrarTodos));
ok(e === null, 'corre sin errores', e);
ok((await testEvents()).length === 0, 'no queda ningún evento de prueba', await testEvents());
ok((await db.query(`select 1 from public.draft_events where id = $1`, [real])).rows.length === 1, 'el evento real no se tocó');
ok((await db.query(`select count(*)::int c from public.workspace_members where workspace_id = $1`, [ws])).rows[0].c >= 10, 'usuarios de prueba y grupo siguen intactos');
e = await rejects(() => db.exec(borrarTodos));
ok(e === null, 'se puede correr de nuevo sin eventos (re-corrible)', e);
// El borrar propio de la Fase 2 también.
await db.exec(armar2);
e = await rejects(() => db.exec(read('escenario_top4_clasificacion', 'borrar_eventos_prueba.sql')));
ok(e === null && (await testEvents()).length === 0, 'borrar_eventos_prueba.sql de la Fase 2 deja todo limpio', e);

// Como el SQL Editor real: rol no superusuario con BYPASSRLS.
console.log('\n== 4. Con un rol no superusuario (como el SQL Editor) ==');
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
e = await rejects(() => db.exec(armar2));
ok(e === null && (await testEvents()).length === 3, 'armar Fase 2 corre', e);
e = await rejects(() => db.exec(borrarTodos));
ok(e === null && (await testEvents()).length === 0, 'borrar TODOS corre', e);
await db.exec('reset role');

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
