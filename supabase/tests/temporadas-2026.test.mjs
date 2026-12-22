// 0175: Otoño 2026 e Invierno 2026. Aplica la cadena hasta la 0174, carga eventos previos a Primavera y recién
// ahí corre la migración y su rollback.
// Uso:  cd supabase/tests && node temporadas-2026.test.mjs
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
const MIG = '0175_temporadas_otono_invierno_2026.sql';
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x < MIG)) {
  let sql = read(f);
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  await db.exec(sql);
}
// Los límites de alta de grupos no vienen al caso.
await db.exec(`drop trigger if exists limit_workspaces_per_user on public.workspaces;`);

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const USERS = [1, 2, 3, 4].map(uuid);
for (const [i, u] of USERS.entries()) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `u${i}@x.test`]);
  await q(`insert into public.users (id, display_name, username) values ($1, $2, $2) on conflict (id) do update set display_name = $2`, [u, `usuario_${i}`]);
}
const WS = uuid(100);
const WS_SIN = uuid(101);
for (const [id, name] of [[WS, 'Con historia'], [WS_SIN, 'Sin historia']]) {
  await q(`insert into public.workspaces (id, name, slug, created_by) values ($1, $2, $3, $4)`, [id, name, `ws-${id.slice(0, 8)}`, USERS[0]]);
}

let n = 200;
async function event(ws, name, startedAt, { status = 'completed', official = true } = {}) {
  const id = uuid((n += 1));
  await q(
    `insert into public.draft_events (id, workspace_id, name, event_type, competition_format, status, is_official, scheduled_for, draft_started_at, champion_user_id, created_by)
     values ($1, $2, $3, 'draft', 'round_robin', $4, $5, $6, $6, $7, $8)`,
    [id, ws, name, status, official, startedAt, status === 'completed' ? USERS[0] : null, USERS[0]]
  );
  for (const u of USERS) {
    await q(`insert into public.event_participants (event_id, user_id, role) values ($1, $2, 'player') on conflict do nothing`, [id, u]);
  }
  return id;
}
await event(WS, 'pretemporada', '2026-03-20T23:00:00-03:00');
await event(WS, 'otoño 1', '2026-03-21T00:00:00-03:00');
await event(WS, 'otoño 2', '2026-06-20T23:59:00-03:00');
await event(WS, 'invierno 1', '2026-06-21T00:00:00-03:00');
await event(WS, 'invierno 2', '2026-09-20T23:00:00-03:00');
await event(WS, 'sandbox', '2026-07-01T20:00:00-03:00', { official: false });
await event(WS, 'primavera', '2026-10-01T20:00:00-03:00');
await event(WS_SIN, 'solo primavera', '2026-10-01T20:00:00-03:00');

// La config de Primavera difiere de la eterna, para comprobar de cuál se copia.
const PRI = '2026-09-21 00:00:00-03';
await db.exec(`
  insert into public.point_configs (id, name) values ('${uuid(900)}', 'Primavera editada');
  insert into public.point_config_tiers (config_id, min_players, points)
    select '${uuid(900)}', t.min_players, t.points from public.point_config_tiers t
    join public.point_configs c on c.id = t.config_id and c.is_default;
  delete from public.point_config_tiers where config_id = '${uuid(900)}'
    and min_players = (select max(min_players) from public.point_config_tiers where config_id = '${uuid(900)}');
  alter table public.seasons disable trigger seasons_config_guard_trg;
  update public.seasons set point_config_id = '${uuid(900)}' where workspace_id = '${WS}' and starts_at = '${PRI}';
  alter table public.seasons enable trigger seasons_config_guard_trg;
`);

const global = () => q(`select workspace_id, user_id, points from public.v_workspace_points order by 1, 2`);
const tiers = (configId) => q(`select min_players, points::text from public.point_config_tiers where config_id = $1 order by 1`, [configId]);
const seasons = () =>
  q(`select s.id, s.workspace_id, c.name, s.closed_at, s.closed_forced, s.point_config_id
     from public.seasons s join public.season_calendar c on c.starts_at = s.starts_at
     where s.starts_at < $1 order by s.workspace_id, s.starts_at`, [PRI]);

const before = await global();
await db.exec(read(MIG));
await db.exec(read(MIG)); // dos veces: no duplica

const rows = await seasons();
ok(rows.map((r) => r.name).join() === 'Otoño 2026,Invierno 2026' && rows.every((r) => r.workspace_id === WS), 'solo el grupo con eventos previos, sin duplicados', rows);
ok(JSON.stringify(await global()) === JSON.stringify(before), 'el Ranking Global no cambia');
ok(new Date(rows[0].closed_at).toISOString() === '2026-06-21T03:00:00.000Z' && new Date(rows[1].closed_at).toISOString() === '2026-09-21T03:00:00.000Z', 'cerradas con fecha del fin de cada una', rows);
ok(rows.every((r) => !r.closed_forced), 'no figuran como cierre forzado');
const primavera = JSON.stringify(await tiers(uuid(900)));
for (const r of rows) {
  ok(r.point_config_id !== uuid(900) && JSON.stringify(await tiers(r.point_config_id)) === primavera, `${r.name}: copia propia de la config de Primavera`);
}
const assigned = await q(
  `select de.name, c.name as season from public.v_event_season es join public.draft_events de on de.id = es.event_id
   join public.season_calendar c on c.starts_at = es.season_starts_at where de.workspace_id = $1 and de.is_official order by de.draft_started_at`, [WS]);
ok(assigned.map((a) => `${a.name}=${a.season}`).join('; ') ===
  'otoño 1=Otoño 2026; otoño 2=Otoño 2026; invierno 1=Invierno 2026; invierno 2=Invierno 2026; primavera=Primavera 2026', 'asignación por corte; lo anterior al 21/03 sin temporada', assigned);
const pts = await q(`select season_id, count(*)::int as n from public.v_season_points where season_id = any($1) group by 1`, [rows.map((r) => r.id)]);
ok(pts.length === 2, 'las dos temporadas tienen puntos', pts);

await db.exec(read(MIG).match(/--   begin;[\s\S]*?--   commit;/)[0].replace(/^--/gm, ''));
ok((await seasons()).length === 0 && (await one(`select count(*)::int as n from public.season_calendar where starts_at < $1`, [PRI])).n === 0, 'el rollback deja todo como estaba');
ok(JSON.stringify(await global()) === JSON.stringify(before), 'Ranking Global intacto tras el rollback');

// Con un evento sin terminar, esa temporada queda abierta.
await event(WS, 'quedó abierto', '2026-05-01T20:00:00-03:00', { status: 'playing' });
await db.exec(read(MIG));
const open = await seasons();
ok(open[0].closed_at === null && open[1].closed_at !== null, 'Otoño con un evento sin terminar queda pendiente', open);

console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
