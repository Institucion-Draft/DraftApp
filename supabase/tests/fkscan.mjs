import fs from 'node:fs'; import path from 'node:path';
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
const r = await db.query(`select c.conrelid::regclass::text t, c.confrelid::regclass::text ref, c.confdeltype d, a.attname col
 from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum = any(c.conkey)
 where c.contype='f' and c.confrelid::regclass::text in ('draft_events','event_participants','pairings','matches','public.draft_events','public.event_participants','public.pairings','public.matches','event_tiebreak_groups','public.event_tiebreak_groups')
 order by 2,1`);
for (const x of r.rows) console.log(x.ref, '<-', x.t + '.' + x.col, x.d === 'c' ? 'CASCADE' : x.d === 'n' ? 'SET NULL' : x.d === 'a' ? 'NO ACTION' : x.d);
process.exit(0);
