// 0178: ventana Navidraft (navidraft_window_contains / is_navidraft_event). Aplica la cadena hasta la 0177, corre la 0178 (dos veces)
// y prueba los bordes, cualquier año, oficial vs sandbox y la fecha efectiva coalesce(draft_started_at, scheduled_for).
// Uso:  cd supabase/tests && node navidraft-ventana.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

const db = await newDb();
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const read = (f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');

await db.exec(`
  create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
  create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
  create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
`);
const MIG = '0178_navidraft_ventana.sql';
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x < MIG)) {
  let sql = read(f);
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  await db.exec(sql);
}
await db.exec(`drop trigger if exists limit_workspaces_per_user on public.workspaces;`);

// La migración corre dos veces (idempotente); el bloque de verificación interno falla si algo no da.
await db.exec(read(MIG));
await db.exec(read(MIG));
ok(true, '0178 corre dos veces sin error (el bloque de verificación interno pasa)');

const win = async (ts) => (await one(`select public.navidraft_window_contains($1::timestamptz) as r`, [ts])).r;

// --- Bordes y años ---
const CASOS = [
  ['2026-12-19T23:59:59-03:00', false, '19/12 23:59:59'],
  ['2026-12-20T00:00:00-03:00', true, '20/12 00:00'],
  ['2026-12-30T23:59:59-03:00', true, '30/12 23:59:59'],
  ['2026-12-31T00:00:00-03:00', false, '31/12 00:00'],
  ['2026-12-20T02:59:59Z', false, '20/12 02:59:59Z (19/12 23:59:59 BA)'],
  ['2026-12-20T03:00:00Z', true, '20/12 03:00:00Z (20/12 00:00 BA)'],
  ['2026-12-31T02:59:59Z', true, '31/12 02:59:59Z (30/12 23:59:59 BA)'],
  ['2026-12-31T03:00:00Z', false, '31/12 03:00:00Z (31/12 00:00 BA)'],
  ['2027-12-25T12:00:00-03:00', true, '2027: 25/12'],
  ['2031-12-20T00:00:00-03:00', true, '2031: 20/12 00:00'],
  ['2027-12-19T23:59:59-03:00', false, '2027: 19/12 23:59:59'],
  ['2040-12-31T00:00:00-03:00', false, '2040: 31/12 00:00'],
  ['2026-11-25T12:00:00-03:00', false, 'noviembre'],
  ['2027-01-25T12:00:00-03:00', false, 'enero'],
  ['2028-02-29T12:00:00-03:00', false, 'bisiesto 29/02'],
];
for (const [ts, esperado, etiqueta] of CASOS) ok((await win(ts)) === esperado, `ventana ${etiqueta}: ${esperado}`);
ok((await one(`select public.navidraft_window_contains(null) as r`)).r === false, 'fecha nula: false (no null)');

// --- is_navidraft_event ---
const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const U = uuid(1);
await q(`insert into auth.users (id, email) values ($1, 'u@x.test')`, [U]);
await q(`insert into public.users (id, display_name, username) values ($1, 'usuario', 'user_0001') on conflict (id) do update set display_name = 'usuario'`, [U]);
const WS = uuid(100);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo', 'ws-navidraft', $2)`, [WS, U]);

let n = 200;
async function event({ scheduled, started = null, official = true, type = 'draft' }) {
  const id = uuid((n += 1));
  await q(
    `insert into public.draft_events (id, workspace_id, name, event_type, competition_format, status, is_official, scheduled_for, draft_started_at, created_by)
     values ($1, $2, $3, $4, 'round_robin', $5, $6, $7, $8, $9)`,
    [id, WS, `e${n}`, type, started ? 'drafting' : 'scheduled', official, scheduled, started, U]
  );
  return id;
}
const isNavi = async (id) => (await one(`select public.is_navidraft_event($1) as r`, [id])).r;

ok((await isNavi(await event({ scheduled: '2026-12-24T21:00:00-03:00' }))) === true, 'oficial programado dentro, sin draft: true (usa scheduled_for)');
ok((await isNavi(await event({ scheduled: '2026-11-20T21:00:00-03:00' }))) === false, 'oficial programado en noviembre: false');
ok((await isNavi(await event({ scheduled: '2026-12-24T21:00:00-03:00', official: false }))) === false, 'sandbox dentro: false (el regalo exige oficial)');
ok((await isNavi(await event({ scheduled: '2026-12-24T21:00:00-03:00', type: 'two_headed_giant' }))) === true, '2HG oficial dentro: true');
ok((await isNavi(await event({ scheduled: '2026-12-24T21:00:00-03:00', started: '2026-12-31T00:10:00-03:00' }))) === false, 'programado dentro pero el draft arrancó el 31 00:10: manda draft_started_at, false');
ok((await isNavi(await event({ scheduled: '2026-12-19T22:00:00-03:00', started: '2026-12-20T00:05:00-03:00' }))) === true, 'programado el 19 pero el draft arrancó el 20 00:05: true');
ok((await isNavi(await event({ scheduled: '2027-12-30T23:59:59-03:00' }))) === true, 'otro año (2027), 30/12 23:59:59: true');
ok((await isNavi(await event({ scheduled: '2027-12-31T00:00:00-03:00' }))) === false, 'otro año (2027), 31/12 00:00: false');
ok((await isNavi(uuid(999999))) === false, 'evento inexistente: false (no null)');
ok((await one(`select public.is_navidraft_event(null) as r`)).r === false, 'id nulo: false');

// --- Permisos ---
const priv = await one(`select
  has_function_privilege('anon', 'public.navidraft_window_contains(timestamptz)', 'execute') as w_anon,
  has_function_privilege('authenticated', 'public.navidraft_window_contains(timestamptz)', 'execute') as w_auth,
  has_function_privilege('anon', 'public.is_navidraft_event(uuid)', 'execute') as e_anon,
  has_function_privilege('authenticated', 'public.is_navidraft_event(uuid)', 'execute') as e_auth`);
ok(priv.w_anon === false && priv.e_anon === false, 'anon no ejecuta ninguna de las dos', priv);
ok(priv.w_auth === true && priv.e_auth === true, 'authenticated ejecuta las dos', priv);

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLOS`);
process.exit(fails === 0 ? 0 : 1);
