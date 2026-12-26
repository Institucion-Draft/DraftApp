// 0182: el wrap (season_recap) queda disponible siempre para una temporada cerrada + season_recap_seen / mark_season_recap_seen.
// Aplica la cadena REAL de migraciones (hasta la 0182) y la 0182 una segunda vez (idempotencia).
// Uso:  cd supabase/tests && node resumen-temporada-todos.test.mjs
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
const fatal = (e) => { console.log('ERROR:', String(e && e.message).slice(0, 600)); process.exit(2); };
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);

await db.exec(`
  create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
  create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
  create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
`);
const MIG = '0182_resumen_temporada_para_todos.sql';
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x <= MIG)) {
  let sql = read(f);
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  await db.exec(sql);
}
ok(true, 'la cadena completa (con la 0182) aplica');
await db.exec(read(MIG));
ok(true, 'la 0182 aplica dos veces sin errores (idempotente)');
await db.exec(`drop trigger if exists limit_workspaces_per_user on public.workspaces;`);

const def = (await one(`select pg_get_functiondef('public.season_recap(uuid,boolean)'::regprocedure) d`)).d;
ok(!/now\(\) >= v_closes_at/.test(def), 'season_recap ya no tiene el tope de 21 días');
ok(/closed_at/.test(def) && /v_closed_at is null/.test(def), 'season_recap sigue exigiendo temporada cerrada');

await db.exec(`grant all on all tables in schema public to authenticated; grant usage on schema public to authenticated, anon;`);
const as = async (user, fn) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user ?? ''}', false); select set_config('request.jwt.claim.role', '${user ? 'authenticated' : 'anon'}', false); set role ${user ? 'authenticated' : 'anon'};`);
  try { return await fn(); } finally { await db.exec(`reset role;`); }
};
const err = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message); } };

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const [ORG, M1, M2, OUT] = [1, 2, 3, 4].map(uuid);
for (const [i, u] of [ORG, M1, M2, OUT].entries()) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `u${i}@x.test`]);
  await q(`insert into public.users (id, display_name, username) values ($1, $2, $2) on conflict (id) do update set display_name = $2`, [u, `usuario_${i}`]);
}
const WS = uuid(100);
await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, 'Grupo', 'grupo-x', $2)`, [WS, ORG]);
for (const [u, role] of [[ORG, 'organizer'], [M1, 'member'], [M2, 'member']]) {
  await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,$3) on conflict (workspace_id, user_id) do update set role = excluded.role`, [WS, u, role]);
}

// Temporadas: Otoño (cerrada hace > 21 días), Invierno (cerrada hace < 21 días), Primavera (abierta).
const cfg = (await one(`select id from public.point_configs where is_default`)).id;
let sn = 500;
const season = async (name, closedAt) => {
  const cal = await one(`select starts_at from public.season_calendar where name = $1`, [name]);
  const id = uuid((sn += 1));
  await q(`insert into public.seasons (id, workspace_id, starts_at, point_config_id, closed_at) values ($1, $2, $3, $4, $5)`, [id, WS, cal.starts_at, cfg, closedAt]);
  return id;
};
const OTONO = await season('Otoño 2026', new Date(Date.now() - 100 * 86400000).toISOString());
const INVIERNO = await season('Invierno 2026', new Date(Date.now() - 3 * 86400000).toISOString());
const PRIMAVERA = await season('Primavera 2026', null);

const recap = (id, user = M1, preview = false) => as(user, async () => (await one(`select public.season_recap($1, $2) r`, [id, preview])).r);

// --- disponibilidad ---
const rOtono = await recap(OTONO);
ok(rOtono.available === true, 'cerrada hace > 21 días: available:true (sin preview)', rOtono.available);
ok(rOtono.preview === false, 'no es vista previa');
ok(rOtono.season_id === OTONO && Array.isArray(rOtono.ranking) && 'achievements' in rOtono, 'trae el contenido completo del wrap');
const rInv = await recap(INVIERNO);
ok(rInv.available === true, 'cerrada hace < 21 días: available:true');
const rPrim = await recap(PRIMAVERA);
ok(rPrim.available === false && rPrim.closed_at === null, 'sin cerrar: available:false y nada más');
ok(Object.keys(rPrim).sort().join() === 'available,closed_at,closes_at,season_id,season_name', 'sin cerrar: no filtra datos');
const rPrimMember = await recap(PRIMAVERA, M1, true);
ok(rPrimMember.available === false, 'preview de un miembro no organizador se ignora');
const rPrimOrg = await recap(PRIMAVERA, ORG, true);
ok(rPrimOrg.available === true && rPrimOrg.preview === true, 'preview de la organización sigue funcionando');
ok((await err(() => recap(OTONO, OUT)))?.includes('no sos miembro'), 'un ajeno al grupo no ve el wrap');
ok((await err(() => as(null, () => q(`select public.season_recap($1, false)`, [OTONO])))) !== null, 'anon no ve el wrap');

// --- season_recap_seen ---
ok((await as(M1, () => q(`select * from public.season_recap_seen`))).length === 0, 'al principio nadie vio nada');
await as(M1, () => q(`select public.mark_season_recap_seen($1)`, [INVIERNO]));
const seen1 = await q(`select user_id, season_id, seen_at from public.season_recap_seen`);
ok(seen1.length === 1 && seen1[0].user_id === M1 && seen1[0].season_id === INVIERNO && seen1[0].seen_at, 'mark_season_recap_seen guarda user, temporada y fecha');
await as(M1, () => q(`select public.mark_season_recap_seen($1)`, [INVIERNO]));
const seen2 = await q(`select seen_at from public.season_recap_seen`);
ok(seen2.length === 1 && String(seen2[0].seen_at) === String(seen1[0].seen_at), 'repetirlo no duplica ni pisa la primera vez');
ok((await as(M1, () => q(`select * from public.season_recap_seen`))).length === 1, 'cada uno ve lo suyo');
ok((await as(M2, () => q(`select * from public.season_recap_seen`))).length === 0, 'otro miembro NO ve el visto ajeno (RLS)');
await as(M2, () => q(`select public.mark_season_recap_seen($1)`, [INVIERNO]));
ok((await as(M2, () => q(`select * from public.season_recap_seen`))).length === 1, 'el visto de M2 es independiente del de M1');
ok((await err(() => as(OUT, () => q(`select public.mark_season_recap_seen($1)`, [INVIERNO])))) === 'Sin permiso', 'un ajeno al grupo no puede marcar');
ok((await err(() => as(M1, () => q(`select public.mark_season_recap_seen($1)`, [uuid(999)])))) === 'Sin permiso', 'temporada inexistente: sin permiso');
ok((await err(() => as(null, () => q(`select public.mark_season_recap_seen($1)`, [INVIERNO])))) !== null, 'anon no puede marcar');
ok((await err(() => as(M1, () => q(`insert into public.season_recap_seen (user_id, season_id) values ($1, $2)`, [M2, OTONO])))) !== null, 'no se puede insertar el visto de otro usuario');
ok((await err(() => as(null, () => q(`select * from public.season_recap_seen`)))) !== null, 'anon sin acceso a la tabla');
// Sin policies de update/delete: (el harness da todos los grants) RLS deja las filas intactas.
const antes = (await q(`select * from public.season_recap_seen`)).length;
await as(M1, () => q(`update public.season_recap_seen set seen_at = now() - interval '1 year'`));
await as(M1, () => q(`delete from public.season_recap_seen`));
const despues = await q(`select seen_at from public.season_recap_seen`);
ok(despues.length === antes && despues.every((r) => new Date(r.seen_at).getTime() > Date.now() - 86400000), 'authenticated no puede actualizar ni borrar vistos (RLS)');

// Borrar la temporada o el usuario limpia el visto
await q(`delete from public.seasons where id = $1`, [INVIERNO]);
ok((await q(`select * from public.season_recap_seen`)).length === 0, 'borrar la temporada borra sus vistos (cascade)');

if (fails) { console.log(`\n${fails} fallas`); process.exit(1); }
console.log('\nTodo OK');
