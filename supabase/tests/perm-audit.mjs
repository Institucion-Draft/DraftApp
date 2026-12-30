// Auditoría ad hoc: funciones sin EXECUTE para authenticated y quién las llama con derechos de invocador.
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';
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
const denied = (await db.query(`
  select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and not has_function_privilege('authenticated', p.oid, 'execute')`)).rows;
console.log('Funciones SIN execute para authenticated:', denied.map((d) => d.proname).join(', '));
for (const d of denied) {
  const callers = (await db.query(`
    select p.proname, p.prosecdef, p.prokind, (select count(*) from pg_trigger t where t.tgfoid = p.oid) as ntrg
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.oid <> $1 and p.prosrc ilike '%' || $2 || '%'`, [d.oid, d.proname])).rows;
  const bad = callers.filter((c) => !c.prosecdef);
  console.log(`- ${d.proname}: llamada por ${callers.length}; SIN security definer: ${bad.map((b) => b.proname + (Number(b.ntrg) > 0 ? '(trigger)' : '')).join(', ') || 'ninguna'}`);
}
process.exit(0);
