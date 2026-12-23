// 0176: achievement_window() cubre Primavera 2026 y Verano 2026/27 (hasta el 21/03/2027 00:00 hora de Buenos Aires, exclusivo).
// Aplica la cadena hasta la 0175, prueba la ventana vieja, corre la 0176 (dos veces) y prueba los bordes con
// achievement_event_eligible. Otoño e Invierno 2026 siguen sin logros.
// Uso:  cd supabase/tests && node ventana-logros.test.mjs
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
const MIG = '0176_ventana_logros_verano.sql';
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

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const USERS = [1, 2].map(uuid);
for (const [i, u] of USERS.entries()) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `u${i}@x.test`]);
  await q(`insert into public.users (id, display_name, username) values ($1, $2, $2) on conflict (id) do update set display_name = $2`, [u, `usuario_${i}`]);
}
const WS = uuid(100);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo', 'ws-ventana', $2)`, [WS, USERS[0]]);

let n = 200;
async function event(startedAt, { official = true, type = 'draft' } = {}) {
  const id = uuid((n += 1));
  await q(
    `insert into public.draft_events (id, workspace_id, name, event_type, competition_format, status, is_official, scheduled_for, draft_started_at, champion_user_id, created_by)
     values ($1, $2, $3, $4, 'round_robin', 'completed', $5, $6, $6, $7, $7)`,
    [id, WS, `e${n}`, type, official, startedAt, USERS[0]]
  );
  for (const u of USERS) await q(`insert into public.event_participants (event_id, user_id, role) values ($1, $2, 'player') on conflict do nothing`, [id, u]);
  return id;
}
const eligible = async (id) => (await one(`select public.achievement_event_eligible($1) as e`, [id])).e;

// Eventos en los bordes (hora de Buenos Aires).
const BORDES = [
  ['2026-09-20T23:59:59-03:00', false, '20/09 23:59:59: antes de Primavera'],
  ['2026-09-21T00:00:00-03:00', true, '21/09 00:00: inicio de Primavera'],
  ['2026-12-20T23:59:59-03:00', true, '20/12 23:59:59: último segundo de Primavera'],
  ['2026-12-21T00:00:00-03:00', true, '21/12 00:00: inicio de Verano'],
  ['2027-03-20T23:59:59-03:00', true, '20/03/2027 23:59:59: último segundo de Verano'],
  ['2027-03-21T00:00:00-03:00', false, '21/03/2027 00:00: inicio de Otoño 2027'],
];
const evs = [];
for (const [ts] of BORDES) evs.push(await event(ts));
const otoño = await event('2026-04-15T20:00:00-03:00');
const invierno = await event('2026-07-15T20:00:00-03:00');
const verano = await event('2027-01-10T20:00:00-03:00');
const sandboxVerano = await event('2027-01-10T20:00:00-03:00', { official: false });
const duoVerano = await event('2027-01-10T20:00:00-03:00', { type: 'two_headed_giant' });

// --- Antes de la 0176: la ventana vieja deja afuera el Verano ---
const w0 = await one(`select lower(public.achievement_window()) as lo, upper(public.achievement_window()) as hi`);
ok(new Date(w0.hi).toISOString() === '2026-12-21T03:00:00.000Z', 'antes: la ventana termina el 21/12/2026', w0);
ok((await eligible(evs[3])) === false && (await eligible(verano)) === false, 'antes: un evento de Verano no es elegible');

// Un logro ya otorgado en Primavera (para comprobar que la migración no toca los desbloqueos).
const prim = evs[1];
const seasonPrim = await one(`select public.achievement_event_season($1) as s`, [prim]);
ok(!!seasonPrim.s, 'Primavera tiene fila de temporada');
await q(
  `insert into public.achievement_unlocks (workspace_id, season_id, user_id, achievement_id, source_event_id)
   select $1, $2, $3, id, $4 from public.achievement_definitions where code = 'invicto'`,
  [WS, seasonPrim.s, USERS[0], prim]
);
const cuentaAntes = await q(`select season_id, count(*)::int as n from public.achievement_unlocks group by season_id order by season_id`);

// --- 0176 (dos veces: idempotente; el bloque de verificación corre en cada una) ---
await db.exec(read(MIG));
await db.exec(read(MIG));

const w = await one(`select lower(public.achievement_window()) as lo, upper(public.achievement_window()) as hi, lower_inc(public.achievement_window()) as li, upper_inc(public.achievement_window()) as ui`);
ok(new Date(w.lo).toISOString() === '2026-09-21T03:00:00.000Z', 'borde inferior sin cambios: 21/09/2026 00:00 BA', w);
ok(new Date(w.hi).toISOString() === '2027-03-21T03:00:00.000Z', 'borde superior: 21/03/2027 00:00 BA', w);
ok(w.li === true && w.ui === false, 'rango [) : inferior inclusivo, superior exclusivo', w);

for (const [i, [, esperado, desc]] of BORDES.entries()) {
  ok((await eligible(evs[i])) === esperado, `${desc}: ${esperado ? 'elegible' : 'NO elegible'}`);
}
ok((await eligible(otoño)) === false, 'Otoño 2026 (15/04): sin logros');
ok((await eligible(invierno)) === false, 'Invierno 2026 (15/07): sin logros');
ok((await eligible(verano)) === true, 'Verano 2026/27 (10/01/2027), oficial: elegible');
ok((await eligible(sandboxVerano)) === false, 'Verano sandbox: no elegible');
ok((await eligible(duoVerano)) === false, 'Verano 2HG: no elegible');

// Un evento de Verano ahora otorga logros de verdad (grant_achievement revalida la ventana).
const otorgado = await one(`select public.grant_achievement('invicto', $1, $2, '{}'::jsonb) as g`, [USERS[1], verano]);
ok(otorgado.g === true, 'grant_achievement otorga un logro en un evento de Verano');
const sVerano = await one(`select season_id from public.v_event_season where event_id = $1`, [verano]);
const sOtoño = await one(`select season_id from public.v_event_season where event_id = $1`, [otoño]);
ok(sVerano.season_id !== seasonPrim.s, 'el logro de Verano cae en la temporada de Verano, no en Primavera');
const denegado = await one(`select public.grant_achievement('invicto', $1, $2, '{}'::jsonb) as g`, [USERS[1], otoño]);
ok(denegado.g === false, 'grant_achievement NO otorga en un evento de Otoño 2026');
const enOtoño = sOtoño.season_id ? (await one(`select count(*)::int as c from public.achievement_unlocks where season_id = $1`, [sOtoño.season_id])).c : 0;
ok(enOtoño === 0, 'Otoño 2026: 0 desbloqueos');

// Los desbloqueos previos quedaron intactos.
const cuentaDespues = await q(`select season_id, count(*)::int as n from public.achievement_unlocks where season_id = $1 group by season_id`, [seasonPrim.s]);
ok(JSON.stringify(cuentaAntes) === JSON.stringify(cuentaDespues.map((r) => r)) && cuentaDespues[0].n === 1, 'Primavera conserva su desbloqueo', { cuentaAntes, cuentaDespues });

// Permisos: la función sigue sin ejecución para anon (0121) y con la de authenticated que dio 0151 solo si existía.
const priv = await one(`select has_function_privilege('anon', 'public.achievement_window()', 'execute') as anon`);
ok(priv.anon === false, 'achievement_window() sigue sin ejecución para anon');

console.log(fails ? `\n${fails} FALLO(S)` : '\nTodo OK');
process.exit(fails ? 1 : 0);
