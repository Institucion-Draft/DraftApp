// 0183 (fase 1 de docs/concluir-posiciones-plan.md): concluir congela las posiciones y cierra la carga de resultados.
// Corre la cadena REAL de migraciones en PGlite.  Uso:  cd supabase/tests && node concluir-fase1.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Esteban', 'Juanma', 'Juan', 'Martín', 'Xul', 'Yani'];
const USERS = NAMES.map((_, i) => uuid(i + 1));

async function setup() {
  db = await newDb();
  await db.exec(`
    create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
    create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
    create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
  `);
  // Para esta prueba se puede aplicar todo salvo analytics; 0183 se aplica sobre la cadena completa.
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
    let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    if (f.startsWith('0149')) {
      sql = sql
        .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
        .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
    }
    try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
  }
  await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
  await db.exec('create or replace function public.limit_workspaces_per_user() returns trigger language plpgsql as $f$ begin return new; end $f$;');
  for (const [i, id] of USERS.entries()) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i] })]);
  }
}
const login = (u) => db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [u]);

let wsSeq = 0;
let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 9, 1, 22, 0) + ++clock * 60000).toISOString();

async function newEvent(n, wins, { format = 'round_robin', top = null } = {}) {
  await login(USERS[0]);
  wsSeq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`ws-${wsSeq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, top_size, match_format, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'E','2026-10-01',$2,$3,$4,'bo3','playing',true,'2026-10-01 20:00:00-03','2026-10-01 21:00:00-03') returning id`,
    [ws, USERS[0], format, top])).id;
  const p = [];
  for (let i = 0; i < n; i++) {
    p.push((await one(`insert into public.event_participants (id, event_id, user_id, role) values ($1,$2,$3,'player') returning id`,
      [uuid(wsSeq * 100 + i + 1), ev, USERS[i]])).id);
  }
  const pairing = {};
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    pairing[`${i}-${j}`] = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [ev, p[i], p[j]])).id;
  }
  let mn = 100;
  const game = async (i, j, winner) => {
    const id = (await one(
      `insert into public.matches (pairing_id, match_number, match_type, status, started_at) values ($1,$2,'draft','in_progress',$3) returning id`,
      [pairing[i < j ? `${i}-${j}` : `${j}-${i}`], ++mn, stamp()])).id;
    await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = $3 where id = $1`, [id, p[winner], stamp()]);
    return id;
  };
  for (const [w, l] of wins) { await game(w, l, w); await game(w, l, w); }
  return { ws, ev, p, game, pairing };
}

const positions = (E, view = 'v_event_final_positions') =>
  q(`select user_id, position from public.${view} where event_id = $1 order by position, user_id`, [E.ev]);
const norm = (rows) => rows.map((r) => `${NAMES[USERS.indexOf(r.user_id)]}:${r.position}`).join(',');
const status = (E) => one(`select status, positions_frozen_at is not null as frozen, champion_user_id from public.draft_events where id = $1`, [E.ev]);

await setup();

console.log('# La vista envuelta');
{
  const cols = (await q(`select column_name from information_schema.columns where table_name = 'v_event_final_positions' order by ordinal_position`)).map((r) => r.column_name);
  ok(cols.join() === 'user_id,workspace_id,event_id,player_count,position', 'mismas columnas y orden', cols);
  ok(!!(await one(`select to_regclass('public.v_event_final_positions_computed') as r`)).r, 'existe la copia calculada');
}

console.log('\n# Todos contra todos con campeón definido: concluir congela lo mismo que pagaba');
const A = await newEvent(4, [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3]]);
{
  await db.query(`update public.draft_events set champion_user_id = $2 where id = $1`, [A.ev, USERS[0]]);
  const before = norm(await positions(A, 'v_event_final_positions_computed'));
  ok(before.startsWith('Esteban:1'), 'antes de concluir paga con el campeón', before);
  await login(USERS[0]);
  await db.query(`select public.conclude_event($1, $2)`, [A.ev, USERS[0]]);
  const st = await status(A);
  ok(st.status === 'concluded' && st.frozen, 'queda concluido y congelado', st);
  ok((await one(`select champion_decided_by d from public.draft_events where id = $1`, [A.ev])).d === 'conclude', "el campeón decidido al concluir queda con champion_decided_by = 'conclude'", (await one(`select champion_user_id, champion_decided_by from public.draft_events where id = $1`, [A.ev])));
  ok(norm(await positions(A)) === before, 'las posiciones congeladas son las mismas que pagaba', norm(await positions(A)));
  const stored = await q(`select user_id, position from public.event_concluded_positions where event_id = $1`, [A.ev]);
  ok(stored.length === (await positions(A)).length && stored.length > 0, 'se guardaron en la tabla', stored.length);
  // La vista lee de la tabla, no de la cuenta viva.
  await db.query(`delete from public.event_concluded_positions where event_id = $1 and position = 1`, [A.ev]);
  ok(!norm(await positions(A)).includes(':1'), 'una vez congelado, la vista lee de la tabla');
  await db.query(`insert into public.event_concluded_positions (event_id, user_id, position) values ($1,$2,1)`, [A.ev, USERS[0]]);
}

console.log('\n# Candado: un evento concluido no recibe resultados');
{
  // El cruce 2-3 quedó sin jugar: una partida oficial ahí no se puede completar. (En un cruce ya resuelto, la base
  // convierte las partidas nuevas en venganzas.)
  const msg1 = await rejects(() => A.game(2, 3, 3));
  ok(msg1 && /concluido/.test(msg1), 'no se completa una partida', msg1);
  const msg2 = await rejects(() => db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [A.pairing['1-2'], A.p[2]]));
  ok(msg2 && /concluido/.test(msg2), 'no se cambia el ganador oficial de un cruce', msg2);
  const insertedInProgress = await rejects(() => db.query(
    `insert into public.matches (pairing_id, match_number, match_type, status) values ($1, 900, 'draft', 'in_progress')`, [A.pairing['1-2']]));
  ok(insertedInProgress === null, 'abrir una partida en curso no se bloquea (sólo completarla)');
  // 0184: una venganza (también sobre el cruce oficial sin jugar) sí se juega y se completa.
  const rv = await rejects(async () => {
    const id = (await one(`insert into public.matches (pairing_id, match_number, match_type, status, started_at) values ($1, 901, 'revenge', 'in_progress', now()) returning id`, [A.pairing['2-3']])).id;
    await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = now() where id = $1`, [id, A.p[2]]);
  });
  ok(rv === null, 'una venganza se juega y se completa en un evento concluido', rv);
  const stillOpen = await one(`select official_winner_participant_id as w from public.pairings where id = $1`, [A.pairing['2-3']]);
  ok(stillOpen.w === null, 'la venganza no resuelve el cruce oficial');
  const msg3 = await rejects(() => db.query(`select public.conclude_event($1, $2)`, [A.ev, USERS[0]]));
  ok(msg3 && /ya no está en juego/.test(msg3), 'no se concluye dos veces', msg3);
}

console.log('\n# Corrección a mano: volver a "playing" descongela y reabre');
{
  await db.query(`update public.draft_events set status = 'playing' where id = $1`, [A.ev]);
  const st = await status(A);
  ok(st.status === 'playing' && !st.frozen, 'sin marca de congelado', st);
  ok((await one(`select count(*)::int as n from public.event_concluded_positions where event_id = $1`, [A.ev])).n === 0, 'sin filas guardadas');
  const msg = await rejects(() => A.game(1, 2, 2));
  ok(msg === null, 'se pueden volver a cargar resultados', msg);
}

console.log('\n# Permisos y estado');
{
  const B = await newEvent(4, [[0, 1], [0, 2], [0, 3]]);
  await db.query(`update public.draft_events set champion_user_id = $2 where id = $1`, [B.ev, USERS[0]]);
  await login(USERS[3]);
  const msg = await rejects(() => db.query(`select public.conclude_event($1, $2)`, [B.ev, USERS[0]]));
  ok(msg && /permiso/.test(msg), 'quien no gestiona el evento no puede concluir', msg);
  await login(USERS[0]);
  const msg2 = await rejects(() => db.query(`select public.conclude_event($1, $2)`, [B.ev, USERS[5]]));
  ok(msg2 && /no participa/.test(msg2), 'el campeón tiene que participar', msg2);
  const N = await newEvent(3, [[0, 1]]);
  const msg3 = await rejects(() => db.query(`select public.conclude_event($1, null)`, [N.ev]));
  ok(msg3 && /Falta el campeón/.test(msg3), 'RR sin campeón: se usa el RPC por siembra', msg3);
  const T = await newEvent(4, [[0, 1]], { top: 4 });
  // Fase 3 (0186): un top 4 sin semis formadas se concluye trunco, sin campeón y sin posiciones.
  const msg4 = await rejects(() => db.query(`select public.conclude_event($1, $2)`, [T.ev, USERS[0]]));
  ok(msg4 === null, 'top 4 sin semis formadas concluye (trunco)', msg4);
}

console.log('\n# Una conclusión por UPDATE directo (app vieja) también congela');
{
  const C = await newEvent(4, [[0, 1], [0, 2], [0, 3]]);
  await db.query(`update public.draft_events set champion_user_id = $2 where id = $1`, [C.ev, USERS[0]]);
  const before = norm(await positions(C, 'v_event_final_positions_computed'));
  await db.query(`update public.draft_events set status = 'concluded', event_ended_at = now() where id = $1`, [C.ev]);
  ok((await status(C)).frozen && norm(await positions(C)) === before, 'queda congelado igual', norm(await positions(C)));
}

console.log('\n# Copa: el campeón sale de la final y un evento truncado queda sin puntos');
{
  const K = await newEvent(4, [], { format: 'knockout' });
  await login(USERS[0]);
  const g = (await one(
    `insert into public.event_tiebreak_groups (event_id, round_number, group_type, group_origin, status)
     values ($1, 1, 'fourth_place', 'knockout_bracket', 'active') returning id`, [K.ev])).id;
  // Sin nadie en semis (0188): la copa queda trunca.
  await db.query(`select public.conclude_event($1)`, [K.ev]);
  const st = await status(K);
  ok(st.status === 'concluded' && st.frozen && st.champion_user_id === null, 'sin semis: concluido, sin campeón', st);
  ok((await positions(K)).length === 0, 'nadie suma');
  ok((await one(`select champion_decided_by d from public.draft_events where id = $1`, [K.ev])).d === null, 'trunca (sin campeón): champion_decided_by no se toca');
  await db.query(`update public.draft_events set status = 'playing' where id = $1`, [K.ev]);
  await db.query(
    `insert into public.event_tiebreak_bracket_matches (group_id, bracket_phase, participant_a_id, participant_b_id, winner_participant_id, resolved_at) values ($1,'final',$2,$3,$2,now())`,
    [g, K.p[0], K.p[1]]);
  await db.query(`select public.conclude_event($1)`, [K.ev]);
  ok((await status(K)).champion_user_id === USERS[0], 'con la final resuelta, el campeón es su ganador');
}

console.log('\n# Idempotencia');
{
  await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0183_concluir_posiciones_persistidas.sql'), 'utf8'));
  ok(true, '0183 se puede volver a correr');
}

console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
