// Escenario manual del Resumen de temporada (supabase/manual_ops/escenario_resumen_temporada) contra PGlite con la cadena
// REAL de migraciones: armar, verificar como To, rearmar "sin ver" y revertir sin dejar rastro.
// Uso:  cd supabase/tests && node escenario-resumen-temporada.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

const db = await newDb();
const q = async (s, p) => (await db.query(s, p)).rows;
let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const fatal = (e) => { console.log('ERROR:', String(e && e.message).slice(0, 600)); process.exit(2); };
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const OPS = path.resolve(here, '..', 'manual_ops', 'escenario_resumen_temporada');
const block = (f) => fs.readFileSync(path.join(OPS, f), 'utf8');
const lastRows = async (sql) => { const r = await db.exec(sql); return r[r.length - 1].rows; };

await db.exec(`
  create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
  create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
  create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
`);
const MIG = '0182_resumen_temporada_para_todos.sql';
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x <= MIG)) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  await db.exec(sql);
}
await db.exec(`drop trigger if exists limit_workspaces_per_user on public.workspaces;`);

await db.exec(`grant all on all tables in schema public to authenticated; grant usage on schema public to authenticated;`);
const TO = '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
await q(`insert into auth.users (id, email) values ($1, 'to@x.test')`, [TO]);
await q(`insert into public.users (id, display_name, username) values ($1, 'To', 'usuario_to') on conflict (id) do nothing`, [TO]);
await q(`insert into public.workspaces (name, slug, created_by) values ('Grupo de prueba', 'ws-grupo-prueba', $1)`, [TO]);
const WS = (await q(`select id from public.workspaces where name = 'Grupo de prueba'`))[0].id;
await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'organizer') on conflict (workspace_id, user_id) do nothing`, [WS, TO]);

const snapshot = async () => JSON.stringify(await q(`select starts_at, closed_at, closed_forced from public.seasons where workspace_id = $1 order by starts_at`, [WS]));
await db.exec(`select public.ensure_workspace_seasons('${WS}')`);
const before = await snapshot();
const cfgsBefore = (await q(`select count(*)::int n from public.point_configs`))[0].n;

// Bloque 0 (solo lectura) y bloque 1 (armar)
await lastRows(block('bloque0_diagnostico.sql'));
ok(true, 'bloque 0 corre');
const armado = await lastRows(block('bloque1_armar.sql'));
const by = Object.fromEntries(armado.map((r) => [r.temporada, r]));
ok(armado.length === 3, 'quedan las tres temporadas', armado);
ok(by['Primavera 2026'].notificacion_esperada === true && by['Primavera 2026'].dias_desde_cierre >= 2.9 && by['Primavera 2026'].dias_desde_cierre <= 3.1, 'Primavera 2026: cerrada hace ~3 días, notificación esperada', by['Primavera 2026']);
ok(by['Otoño 2026'].notificacion_esperada === false && Number(by['Otoño 2026'].dias_desde_cierre) > 21, 'Otoño 2026: cerrada hace > 21 días, sin notificación');
ok(by['Invierno 2026'].notificacion_esperada === false && Number(by['Invierno 2026'].dias_desde_cierre) > 21, 'Invierno 2026: cerrada hace > 21 días, sin notificación');
ok(by['Primavera 2026'].phase === 'closed' && by['Otoño 2026'].phase === 'closed', 'las tres quedan en fase closed');

// Bloque 1 dos veces no pisa el respaldo original
await lastRows(block('bloque1_armar.sql'));
const backup = await q(`select existed, closed_at_original from public._escenario_resumen_temporada`);
ok(backup.length === 3 && backup.filter((b) => b.existed).every((b) => b.closed_at_original === null), 'el respaldo conserva el estado original tras correr el bloque dos veces', backup);

// Bloque 2: el RPC como To da available:true en las tres (también en las de hace > 21 días)
// El stub de auth del harness lee request.jwt.claim.sub (en Supabase real, auth.uid() sale de request.jwt.claims).
const asHarness = (sql) => sql.replace(/set_config\('request\.jwt\.claims', json_build_object\('sub', '([^']+)'[^;]*;/, "set_config('request.jwt.claim.sub', '$1', true);");
const r2 = (await db.exec(asHarness(block('bloque2_verificacion.sql')))).find((r) => r.rows.length && 'available' in r.rows[0]).rows;
ok(r2.length === 3 && r2.every((r) => r.available === 'true' && r.preview === 'false'), 'bloque 2: available:true y preview:false en las tres', r2);

// To marca Primavera como vista: la notificación esperada se apaga; Otoño sigue sin
const prim = (await q(`select id from public.seasons where workspace_id = $1 and closed_at > now() - interval '21 days'`, [WS]))[0].id;
await db.exec(`select set_config('request.jwt.claim.sub', '${TO}', false); select set_config('request.jwt.claim.role', 'authenticated', false); set role authenticated; select public.mark_season_recap_seen('${prim}'); reset role;`);
const d0 = await lastRows(block('bloque0_diagnostico.sql'));
const dp = d0.find((r) => r.temporada === 'Primavera 2026');
ok(dp.to_lo_vio === true && dp.notificacion_esperada === false, 'visto: se apaga la notificación de Primavera', dp);

// Bloque 3: volver a "sin ver"
const r3 = await lastRows(block('bloque3_rearmar_no_visto.sql'));
ok(Number(r3[0].vistos_de_to) === 0, 'bloque 3: To sin vistos');
const d1 = (await lastRows(block('bloque0_diagnostico.sql'))).find((r) => r.temporada === 'Primavera 2026');
ok(d1.notificacion_esperada === true, 'bloque 3: la notificación vuelve');

// Bloque 4: revertir deja todo como estaba
const rev = await lastRows(block('bloque4_revertir.sql'));
ok(rev[0].respaldo === null, 'bloque 4: se va la tabla de respaldo');
ok((await snapshot()) === before, 'bloque 4: las temporadas vuelven a su estado original');
ok((await q(`select count(*)::int n from public.point_configs`))[0].n === cfgsBefore, 'bloque 4: no quedan configs de puntos huérfanas');
ok((await q(`select count(*)::int n from public.season_recap_seen`))[0].n === 0, 'bloque 4: no quedan vistos');
await lastRows(block('bloque4_revertir.sql'));
ok(true, 'bloque 4 corrido otra vez no falla');

if (fails) { console.log(`\n${fails} fallas`); process.exit(1); }
console.log('\nTodo OK');
