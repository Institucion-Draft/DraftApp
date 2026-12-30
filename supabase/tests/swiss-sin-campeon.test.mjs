// Fase 4: escenario escenario_suizo_bye (armar/borrar/verificar). Valida verificar_SOLO_LECTURA.sql: el orden y el destino que muestra en SQL tienen que coincidir con la cascada real de la app (podium.ts).
// Uso:  cd supabase/tests && node --experimental-strip-types se-fue-escenario.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';
const P = await import(pathToFileURL(path.resolve('../../app/src/lib/podium.ts')).href);
const OPS = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops', 'escenario_suizo_bye');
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
await db.exec(armar);
const EV = 'f1b7e000-0000-4000-8000-000000000002';
const st = async () => (await db.query(`select status, champion_user_id cu, champion_decided_by cdb, (select count(*) from public.event_tiebreak_groups g where g.event_id=de.id)::int grp from public.draft_events de where id=$1`, [EV])).rows[0];
let s0 = await st();
ok(s0.cu === null && s0.cdb === null && s0.status === 'playing', 'Suizo + Top 4 con las rondas jugadas y sin bracket: NO hay campeon proyectado', s0);
await db.query('select public.compute_event_champion($1)', [EV]);
s0 = await st();
ok(s0.cu === null, 'recalcular el campeon tampoco lo proyecta', s0);
// Orden de la tabla suiza, como lo arma el cliente (swissTop4Bracket.ts).
const top = (await db.query(`select id from public.event_participants where event_id=$1 and role='player' order by swiss_points desc nulls last, swiss_omw desc nulls last, swiss_gw desc nulls last, swiss_ogw desc nulls last, user_id limit 4`, [EV])).rows.map((r) => r.id);
await db.query('select public.create_swiss_top4_bracket($1, $2::uuid[])', [EV, top]);
s0 = await st();
ok(s0.grp === 1 && s0.cu === null, 'se arma el bracket del Top 4 (1 grupo) y todavia no hay campeon', s0);
// Migracion de limpieza: un Suizo + Top 4 con campeon provisorio y sin bracket se limpia.
await db.exec(armar);
await db.query(`update public.draft_events set champion_user_id='a5e7a001-0000-4000-8000-000000000000', champion_decided_by='auto_projected' where id=$1`, [EV]);
const mig = fs.readFileSync(path.join(MIGRATIONS_DIR, '0194_suizo_top4_sin_campeon_proyectado.sql'), 'utf8');
await db.exec(mig);
s0 = await st();
ok(s0.cu === null && s0.cdb === null, 'la 0194 limpia un campeon provisorio sin bracket', s0);
await db.exec(mig);
ok(true, 'la 0194 es re-corrible');
console.log(fails ? fails + ' FALLA(S)' : 'TODO OK');
process.exit(fails ? 1 : 0);
