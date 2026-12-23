// 0177: Pokémon identitario por grupo. Aplica la cadena hasta la 0176, arma grupos con Pokémon de cuenta (con colisiones) y corre la 0177 dos veces.
// Uso:  cd supabase/tests && node pokemon-por-grupo.test.mjs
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
const MIG = '0177_pokemon_identitario_por_grupo.sql';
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

// --- Pool controlado: 6 Pokémon Gen 1-2 activos + intrusos que NO deben entrar (Gen 3, Unown 'b', inactivo) ---
await db.exec(`update public.default_avatars set is_active = false`);
const AV = {};
for (const n of [1, 2, 3, 4, 5, 6]) {
  AV[n] = (await one(`insert into public.default_avatars (name, storage_path, generation) values ($1, $2, $3) returning id`, [`T${n}`, `default-avatars/t${n}.png`, n <= 3 ? 1 : 2])).id;
}
// Intrusos que NO deben entrar al pool: todo Gen 3 y todas las formas de Unown distintas de la 'a' (cargados por 0142), activados a propósito.
await db.exec(`update public.default_avatars set is_active = true where generation = 3 or (unown_form is not null and unown_form <> 'a')`);
const intrusosIds = (await q(`select id from public.default_avatars where is_active and (generation = 3 or (unown_form is not null and unown_form <> 'a'))`)).map((r) => r.id);
const inactivo = (await one(`insert into public.default_avatars (name, storage_path, generation, is_active) values ('Off', 'default-avatars/off.png', 1, false) returning id`)).id;
const ALLOWED = new Set(Object.values(AV));

const N_USERS = 10;
for (let i = 1; i <= N_USERS; i += 1) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [uuid(i), `u${i}@x.test`]);
  await q(`insert into public.users (id, display_name, username) values ($1, $2, $3) on conflict (id) do update set display_name = $2`, [uuid(i), `usuario_${i}`, `user_${String(i).padStart(4, '0')}`]);
}
// Pokémon de cuenta controlados (escenario del backfill).
const setDefault = (n, av) => q(`update public.users set default_avatar_id = $2 where id = $1`, [uuid(n), av]);
await setDefault(1, AV[1]);
await setDefault(2, AV[1]); // colisiona con el 1 en el grupo A (el 1 entró primero)
await setDefault(3, AV[2]);
await setDefault(4, null); // sin Pokémon de cuenta
await setDefault(5, AV[3]);
await setDefault(6, AV[1]); // entró DESPUÉS del 2 en el grupo B
await setDefault(7, inactivo); // hereda aunque no esté en el pool

// Grupo A (usuarios 1..5, en ese orden de joined_at). El creador entra como organizer por el trigger.
const WS_A = uuid(100);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo A', 'ws-a', $2)`, [WS_A, uuid(1)]);
const joined = (ws, n, minutes) =>
  q(`insert into public.workspace_members (workspace_id, user_id, role, joined_at) values ($1, $2, 'member', '2026-01-01T00:00:00Z'::timestamptz + ($3 || ' minutes')::interval)`, [ws, uuid(n), String(minutes)]);
await q(`update public.workspace_members set joined_at = '2026-01-01T00:00:00Z' where workspace_id = $1 and user_id = $2`, [WS_A, uuid(1)]);
for (const [n, m] of [[2, 1], [3, 2], [4, 3], [5, 4]]) await joined(WS_A, n, m);

// Grupo B: el 2 entró antes que el 6 (el 2 perdió la colisión en A, pero acá gana).
const WS_B = uuid(101);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo B', 'ws-b', $2)`, [WS_B, uuid(2)]);
await q(`update public.workspace_members set joined_at = '2026-01-01T00:00:00Z' where workspace_id = $1 and user_id = $2`, [WS_B, uuid(2)]);
await joined(WS_B, 6, 5);
await joined(WS_B, 7, 6);

// Grupo C: 8 miembros, todos sin Pokémon de cuenta -> supera el pool de 6 (abre una segunda vuelta). Los usuarios 8-10 no tienen default.
const WS_C = uuid(102);
await q(`update public.users set default_avatar_id = null where id = any($1::uuid[])`, [[uuid(8), uuid(9), uuid(10)]]);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo C', 'ws-c', $2)`, [WS_C, uuid(8)]);
await q(`update public.workspace_members set joined_at = '2026-01-01T00:00:00Z' where workspace_id = $1 and user_id = $2`, [WS_C, uuid(8)]);
await joined(WS_C, 9, 1);
await joined(WS_C, 10, 2);
await joined(WS_C, 4, 3);
await joined(WS_C, 3, 4);
await joined(WS_C, 5, 5);
await joined(WS_C, 6, 6);
await joined(WS_C, 7, 7);
await setDefault(3, null); // el 3 sigue con AV[2] en el grupo A; acá no importa: se restaura después
await setDefault(3, AV[2]);

const defaultsBefore = await q(`select id, default_avatar_id from public.users order by id`);

// --- Antes de la migración no existe nada ---
ok(!(await one(`select to_regclass('public.workspace_member_avatars') as t`)).t, 'antes: no existe la tabla');

// --- 0177 (dos veces: idempotente; el bloque de verificación corre en cada una) ---
await db.exec(read(MIG));
const filasPrimera = await q(`select workspace_id, user_id, default_avatar_id, is_shiny, cycle from public.workspace_member_avatars order by workspace_id, user_id`);
await db.exec(read(MIG));
const filasSegunda = await q(`select workspace_id, user_id, default_avatar_id, is_shiny, cycle from public.workspace_member_avatars order by workspace_id, user_id`);
ok(JSON.stringify(filasPrimera) === JSON.stringify(filasSegunda), 'idempotente: la segunda corrida no cambia nada');

const row = async (ws, n) => one(`select * from public.workspace_member_avatars where workspace_id = $1 and user_id = $2`, [ws, uuid(n)]);

// --- Backfill, grupo A ---
const a1 = await row(WS_A, 1), a2 = await row(WS_A, 2), a3 = await row(WS_A, 3), a4 = await row(WS_A, 4), a5 = await row(WS_A, 5);
ok(a1.default_avatar_id === AV[1], 'A: el 1 (entró primero) conserva su Pokémon de cuenta');
ok(a3.default_avatar_id === AV[2] && a5.default_avatar_id === AV[3], 'A: los que no colisionan heredan');
ok(a2.default_avatar_id !== AV[1] && ALLOWED.has(a2.default_avatar_id), 'A: el 2 (perdió la colisión) se re-sortea dentro del pool');
ok(a4.default_avatar_id !== null && ALLOWED.has(a4.default_avatar_id), 'A: el 4 (sin Pokémon de cuenta) recibe uno del pool');
ok(![AV[1], AV[2], AV[3]].includes(a2.default_avatar_id) && ![AV[1], AV[2], AV[3]].includes(a4.default_avatar_id), 'A: el re-sorteo no pisa lo que heredan otros');
ok(a2.default_avatar_id !== a4.default_avatar_id, 'A: los dos re-sorteados reciben Pokémon distintos');
ok([a1, a2, a3, a4, a5].every((r) => r.cycle === 1), 'A: todo en la vuelta 1');
ok([a1, a3, a5].every((r) => r.is_shiny === false), 'A: lo heredado no es shiny');

// --- Grupo B: el 2 gana acá, aunque perdió en A ---
const b2 = await row(WS_B, 2), b6 = await row(WS_B, 6), b7 = await row(WS_B, 7);
ok(b2.default_avatar_id === AV[1], 'B: el 2 entró antes que el 6 y conserva su Pokémon (la colisión es por grupo)');
ok(b6.default_avatar_id !== AV[1] && ALLOWED.has(b6.default_avatar_id), 'B: el 6 se re-sortea');
ok(b7.default_avatar_id === inactivo, 'B: se hereda aunque el Pokémon ya no esté activo (a nadie se le cambia)');

// --- Grupo C: más miembros que el pool ---
const c = await q(`select user_id, default_avatar_id, cycle from public.workspace_member_avatars where workspace_id = $1 order by cycle, user_id`, [WS_C]);
ok(c.length === 8, 'C: los 8 miembros tienen Pokémon', c.length);
const c1 = c.filter((r) => r.cycle === 1), c2 = c.filter((r) => r.cycle === 2);
ok(c.some((r) => r.cycle > 2) === false, 'C: solo dos vueltas');
ok(new Set(c1.map((r) => r.default_avatar_id)).size === c1.length, 'C: únicos dentro de la vuelta 1');
ok(new Set(c2.map((r) => r.default_avatar_id)).size === c2.length && c2.length >= 1, 'C: únicos dentro de la vuelta 2');

// --- La migración no toca users.default_avatar_id ---
const defaultsAfter = await q(`select id, default_avatar_id from public.users order by id`);
ok(JSON.stringify(defaultsBefore) === JSON.stringify(defaultsAfter), 'users.default_avatar_id queda intacto');

// --- Cuenta nueva: sin Pokémon de cuenta ---
await q(`insert into auth.users (id, email) values ($1, 'nuevo@x.test')`, [uuid(50)]);
const nuevo = await one(`select default_avatar_id from public.users where id = $1`, [uuid(50)]);
ok(nuevo && nuevo.default_avatar_id === null, 'handle_new_user: la cuenta nueva queda con default_avatar_id null');

// --- Alta por las 3 rutas ---
// 1) creación del grupo
const WS_D = uuid(103);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo D', 'ws-d', $2)`, [WS_D, uuid(50)]);
const d50 = await row(WS_D, 50);
ok(d50 && ALLOWED.has(d50.default_avatar_id) && d50.cycle === 1, 'alta 1 (crear grupo): el organizer recibe un Pokémon del pool');
// 2) aprobación de solicitud
await q(`insert into auth.users (id, email) values ($1, 'j@x.test')`, [uuid(51)]);
await q(`insert into public.workspace_join_requests (workspace_id, user_id) values ($1, $2)`, [WS_D, uuid(51)]);
await q(`update public.workspace_join_requests set status = 'approved' where workspace_id = $1 and user_id = $2`, [WS_D, uuid(51)]);
const d51 = await row(WS_D, 51);
ok(d51 && ALLOWED.has(d51.default_avatar_id) && d51.default_avatar_id !== d50.default_avatar_id, 'alta 2 (solicitud aprobada): recibe uno del pool, distinto al del organizer');
// 3) redeem_invite_code
await q(`insert into auth.users (id, email) values ($1, 'k@x.test')`, [uuid(52)]);
await q(`insert into public.workspace_invites (workspace_id, code, created_by) values ($1, 'ABCDEF12', $2)`, [WS_D, uuid(50)]);
await db.exec(`select set_config('request.jwt.claim.sub', '${uuid(52)}', false);`);
await q(`select public.redeem_invite_code('ABCDEF12')`);
const d52 = await row(WS_D, 52);
ok(d52 && ALLOWED.has(d52.default_avatar_id) && ![d50.default_avatar_id, d51.default_avatar_id].includes(d52.default_avatar_id), 'alta 3 (código de invitación): recibe uno del pool, único en el grupo');
ok(intrusosIds.length > 100, 'hay Gen 3 y formas de Unown activas que no deben entrar al pool', intrusosIds.length);
const intrusos = await one(`select count(*)::int as n from public.workspace_member_avatars where default_avatar_id = any($1::uuid[])`, [intrusosIds]);
ok(intrusos.n === 0, 'nunca se sortea Gen 3 ni una forma de Unown que no sea la a');

// --- Salir del grupo conserva la fila; volver recupera el mismo ---
const antes = await row(WS_D, 51);
await q(`delete from public.workspace_members where workspace_id = $1 and user_id = $2`, [WS_D, uuid(51)]);
ok((await row(WS_D, 51)) !== undefined, 'al irse conserva su fila');
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_D, uuid(51)]);
const despues = await row(WS_D, 51);
ok(despues.default_avatar_id === antes.default_avatar_id && despues.is_shiny === antes.is_shiny, 'al volver recupera el mismo Pokémon');
// El Pokémon de quien se fue sigue "tomado": el siguiente no lo recibe.
await q(`delete from public.workspace_members where workspace_id = $1 and user_id = $2`, [WS_D, uuid(51)]);
for (const n of [53, 54, 55]) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [uuid(n), `z${n}@x.test`]);
  await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_D, uuid(n)]);
}
const tomados = await q(`select default_avatar_id, cycle from public.workspace_member_avatars where workspace_id = $1`, [WS_D]);
ok(tomados.length === 6 && new Set(tomados.map((r) => r.default_avatar_id)).size === 6 && tomados.every((r) => r.cycle === 1), 'el Pokémon de quien se fue sigue tomado: 6 miembros/filas, 6 Pokémon distintos en la vuelta 1');
// Pool agotado: el siguiente abre la vuelta 2.
await q(`insert into auth.users (id, email) values ($1, 'z56@x.test')`, [uuid(56)]);
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_D, uuid(56)]);
ok((await row(WS_D, 56)).cycle === 2, 'pool agotado: el siguiente miembro abre la vuelta 2');
await q(`insert into auth.users (id, email) values ($1, 'z57@x.test')`, [uuid(57)]);
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_D, uuid(57)]);
const w56 = await row(WS_D, 56), w57 = await row(WS_D, 57);
ok(w57.cycle === 2 && w57.default_avatar_id !== w56.default_avatar_id, 'vuelta 2: sigue siendo único dentro de la vuelta');

// --- Unicidad por (grupo, vuelta, Pokémon) ---
let dup = false;
try {
  await q(`insert into public.workspace_member_avatars (workspace_id, user_id, default_avatar_id, cycle) values ($1, $2, $3, 1)`, [WS_D, uuid(10), d50.default_avatar_id]);
} catch {
  dup = true;
}
ok(dup, 'el unique (grupo, vuelta, Pokémon) impide repetir en la misma vuelta');

// --- Shiny: solo probabilidad base ---
await db.exec(`create or replace function public.shiny_chance_basal_pct() returns numeric language sql immutable as $$ select 100::numeric $$;`);
await q(`insert into auth.users (id, email) values ($1, 'sh@x.test')`, [uuid(60)]);
await q(`update public.users set birthday = (now() at time zone 'America/Argentina/Buenos_Aires')::date where id = $1`, [uuid(60)]);
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_B, uuid(60)]);
ok((await row(WS_B, 60)).is_shiny === true, 'shiny: con probabilidad base 100 % sale shiny');
await db.exec(`create or replace function public.shiny_chance_basal_pct() returns numeric language sql immutable as $$ select 0::numeric $$;`);
await q(`insert into auth.users (id, email) values ($1, 'sh2@x.test')`, [uuid(61)]);
await q(`update public.users set birthday = (now() at time zone 'America/Argentina/Buenos_Aires')::date where id = $1`, [uuid(61)]);
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_B, uuid(61)]);
ok((await row(WS_B, 61)).is_shiny === false, 'shiny: con base 0 % no sale shiny aunque sea su cumpleaños (sin aumento)');
await db.exec(`create or replace function public.shiny_chance_basal_pct() returns numeric language sql immutable as $$ select 100.0 / 4096.0 $$;`);

// --- Un fallo del sorteo no bloquea el alta; la reparación lo arregla ---
const poolIds = (await q(`select id from public.default_avatars where is_active and coalesce(generation,1) <= 2 and (unown_form is null or unown_form = 'a')`)).map((r) => r.id);
await db.exec(`update public.default_avatars set is_active = false`);
await q(`insert into auth.users (id, email) values ($1, 'vacio@x.test')`, [uuid(62)]);
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`, [WS_B, uuid(62)]);
ok((await q(`select 1 from public.workspace_members where workspace_id = $1 and user_id = $2`, [WS_B, uuid(62)])).length === 1, 'pool vacío: el alta del miembro igual se completa');
ok((await row(WS_B, 62)) === undefined, 'pool vacío: queda sin fila (se verá la inicial)');
await q(`update public.default_avatars set is_active = true where id = any($1::uuid[])`, [poolIds]);
const reparados = (await one(`select public.ensure_workspace_member_avatars($1) as n`, [WS_B])).n;
ok(reparados === 1 && (await row(WS_B, 62)) !== undefined, 'ensure_workspace_member_avatars repara al miembro sin fila');
ok((await one(`select public.ensure_workspace_member_avatars(null) as n`)).n === 0, 'la reparación es idempotente');

// --- RLS y permisos ---
const asUser = async (n, sql, params) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${n == null ? '' : uuid(n)}', false); select set_config('request.jwt.claim.role', 'authenticated', false); set role authenticated;`);
  try {
    return await q(sql, params);
  } finally {
    await db.exec(`reset role;`);
  }
};
const visibles = await asUser(1, `select user_id from public.workspace_member_avatars where workspace_id = $1`, [WS_A]);
ok(visibles.length === 5, 'RLS: un miembro del grupo ve los Pokémon del grupo', visibles.length);
const ajenos = await asUser(60, `select user_id from public.workspace_member_avatars where workspace_id = $1`, [WS_A]);
ok(ajenos.length === 0, 'RLS: quien no es miembro no ve nada');
let escribe = 'ejecutó';
try {
  await asUser(1, `update public.workspace_member_avatars set default_avatar_id = $1 where workspace_id = $2`, [AV[6], WS_A]);
} catch {
  escribe = 'denegado';
}
ok(escribe === 'denegado', 'authenticated no puede escribir en la tabla');
let fn = 'ejecutó';
try {
  await asUser(1, `select public.assign_workspace_avatar($1, $2)`, [WS_A, uuid(1)]);
} catch {
  fn = 'denegado';
}
ok(fn === 'denegado', 'authenticated no puede ejecutar assign_workspace_avatar');

// --- El Pokémon rotado por evento no cambia: assign_rotated_avatar sigue siendo el de 0157 ---
const rot = await one(`select prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname = 'assign_rotated_avatar'`);
ok(rot && /special_unlock_claim/.test(rot.prosrc) && !/workspace_member_avatars/.test(rot.prosrc), 'assign_rotated_avatar no se tocó (sigue con la recompensa de 0157)');

console.log(fails ? `\n${fails} FALLO(S)` : '\nTodo OK');
process.exit(fails ? 1 : 0);
