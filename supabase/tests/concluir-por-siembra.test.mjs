// 0174: "Dar por concluido" reparte posiciones y copas igual que el desempate de 1er puesto jugado completo ganando
// siempre el mejor sembrado. Corre el CÓDIGO REAL del cliente (concludeRoundRobin / roundRobinFirstPlaceTiebreak /
// computePodium) contra PGlite con la cadena de migraciones del repo; sólo se reemplaza el cliente de Supabase.
// Uso:  cd supabase/tests && node concluir-por-siembra.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './supabase') return { url: 'mock:supabase', shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier) && context.parentURL?.includes('/app/src/')) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'mock:supabase') {
      return { format: 'module', source: 'export const supabase = globalThis.__supabase;', shortCircuit: true };
    }
    return next(url, context);
  },
});

let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

function builder(table) {
  const st = { cols: '*', where: [], params: [], order: '', limit: '', single: false, set: null };
  const param = (v) => `$${st.params.push(v)}`;
  const run = async () => {
    try {
      const where = () => (st.where.length ? ` where ${st.where.map((w) => w()).join(' and ')}` : '');
      let sql;
      if (st.set) {
        const sets = Object.entries(st.set).map(([k, v]) => `${k} = ${param(v)}`).join(', ');
        sql = `update public.${table} set ${sets}${where()}`;
      } else {
        sql = `select ${st.cols} from public.${table}${where()}${st.order}${st.limit}`;
      }
      const rows = await q(sql, st.params);
      return { data: st.single ? rows[0] ?? null : rows, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
  };
  const api = {
    select: (c) => ((st.cols = c), api),
    update: (o) => ((st.set = o), api),
    eq: (k, v) => (st.where.push(() => `${k} = ${param(v)}`), api),
    is: (k) => (st.where.push(() => `${k} is null`), api),
    in: (k, vs) => (st.where.push(() => (vs.length ? `${k} in (${vs.map(param).join(',')})` : 'false')), api),
    order: (k, o) => ((st.order = ` order by ${k} ${o?.ascending === false ? 'desc' : 'asc'}`), api),
    limit: (n) => ((st.limit = ` limit ${n}`), api),
    maybeSingle: () => ((st.single = true), api),
    then: (res, rej) => run().then(res, rej),
  };
  return api;
}
globalThis.__supabase = {
  from: builder,
  rpc: async (name, args) => {
    const keys = Object.keys(args);
    const values = keys.map((k) => (k === 'p_matches' ? JSON.stringify(args[k]) : args[k]));
    try {
      const rows = await q(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, values);
      return { data: rows[0]?.r ?? null, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
  },
};

const lib = (f) => new URL(`../../app/src/lib/${f}`, import.meta.url).href;
const { computeAndCreateFirstPlaceTiebreakGroup, computeFirstPlaceStanding } = await import(lib('roundRobinFirstPlaceTiebreak.ts'));
const { concludeRoundRobin } = await import(lib('concludeRoundRobin.ts'));
const { computePodium } = await import(lib('podium.ts'));

let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Esteban', 'Juanma', 'Juan', 'Martín', 'Xul', 'Yani'];
const USERS = NAMES.map((_, i) => uuid(i + 1));
const nameOfUser = (u) => NAMES[USERS.indexOf(u)];
const sorted = (entries) => Object.fromEntries(entries.sort((a, b) => a[0].localeCompare(b[0])));

async function setup() {
  db = await newDb();
  // La 0155 (analytics) usa pgcrypto, que PGlite no trae: alcanza con sustitutos para armar sus vistas.
  await db.exec(`
    create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
    create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
    create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
  `);
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
    let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    if (f.startsWith('0149')) {
      sql = sql
        .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
        .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
    }
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`Falló ${f}: ${e.message}`);
    }
  }
  // De analytics (0155) alcanza con lo que arma sus vistas base; el resto (roles, publicación) no corre en PGlite.
  const analytics = fs.readFileSync(path.join(MIGRATIONS_DIR, '0155_analytics.sql'), 'utf8');
  const sql = analytics.replace(/\r\n/g, '\n');
  const tramo = (desde, hasta) => sql.slice(sql.indexOf(desde), hasta);
  const finDe = (marca) => sql.indexOf(';\n\n', sql.indexOf(marca)) + 1;
  await db.exec(tramo('create schema if not exists analytics_private;', sql.indexOf('-- Sincroniza los mapas')));
  await db.exec(tramo('-- 5.0 Configuración', finDe('view analytics_private.v_partidas_base')));
  // Las vistas que parchea la 0174 ya estaban sin analytics: se vuelve a correr para que alcance a las de analytics.
  await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0174_concluir_round_robin_por_siembra.sql'), 'utf8'));
  // La 0174 pisa conclude_round_robin_by_seed con su versión original: se vuelve a aplicar la 0190 (idempotente).
  await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0190_champion_decided_by_conclude.sql'), 'utf8'));
  await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
  // Cada variante crea su workspace: el tope por cuenta no viene al caso.
  await db.exec('create or replace function public.limit_workspaces_per_user() returns trigger language plpgsql as $f$ begin return new; end $f$;');
  for (const [i, id] of USERS.entries()) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i] })]);
    await db.query(`insert into analytics_private.player_alias (alias_n, user_id) values ($1,$2)`, [i + 1, id]);
  }
}

const login = (u) => db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [u]);

/** Cada variante usa su propio workspace: así las copas y puntos totales se comparan sin mezclar. */
let wsSeq = 0;
async function newWorkspace() {
  await login(USERS[0]);
  wsSeq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`ws-${wsSeq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  return ws;
}

let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 9, 1, 22, 0) + ++clock * 60000).toISOString();

async function newEvent(n, results, { format = 'bo3' } = {}) {
  const ws = await newWorkspace();
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'E','2026-10-01',$2,'round_robin',$3,'playing',true,'2026-10-01 20:00:00-03','2026-10-01 21:00:00-03') returning id`,
    [ws, USERS[0], format])).id;
  const p = [];
  for (let i = 0; i < n; i++) {
    // Ids fijos por evento para que el hash de último recurso no cambie entre variantes.
    p.push((await one(`insert into public.event_participants (id, event_id, user_id, role) values ($1,$2,$3,'player') returning id`,
      [uuid(wsSeq * 100 + i + 1), ev, USERS[i]])).id);
  }
  const pairing = {};
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      pairing[`${i}-${j}`] = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [ev, p[i], p[j]])).id;
    }
  }
  let mn = 100;
  const game = async (i, j, winner, type = 'draft') => {
    const id = (await one(
      `insert into public.matches (pairing_id, match_number, match_type, status, started_at, tiebreak_round)
       values ($1,$2,$3,'in_progress',$4,$5) returning id`,
      [pairing[i < j ? `${i}-${j}` : `${j}-${i}`], ++mn, type, stamp(), type === 'tiebreak' ? 1 : null])).id;
    await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = $3 where id = $1`, [id, p[winner], stamp()]);
  };
  for (const [w, l, lost = 0] of results) {
    await game(w, l, w);
    if (lost) await game(w, l, l);
    await game(w, l, w);
  }
  const players = () => q(`select id, user_id, left_event_at from public.event_participants where event_id = $1 order by id`, [ev]);
  const state = () => one(`select status, champion_user_id, champion_decided_by, final_pending from public.draft_events where id = $1`, [ev]);
  const groups = () => q(`select id, status, group_origin, concluded_by_seed from public.event_tiebreak_groups where event_id = $1 order by created_at`, [ev]);
  const bracket = (gid) => q(`select bracket_phase, participant_a_id a, participant_b_id b, winner_participant_id w, is_simulated sim from public.event_tiebreak_bracket_matches where group_id = $1`, [gid]);
  const seeds = async () => (await q(
    `select gp.user_id from public.event_tiebreak_group_participants gp join public.event_tiebreak_groups g on g.id = gp.group_id
     where g.event_id = $1 order by gp.seed`, [ev])).map((r) => nameOfUser(r.user_id));
  return { ws, ev, p, n, format, game, players, state, groups, bracket, seeds, idx: (pid) => p.indexOf(pid) };
}

const createGroup = async (E) => computeAndCreateFirstPlaceTiebreakGroup(E.ev, E.format === 'bo2', await E.players());
const conclude = async (E) => concludeRoundRobin(E.ev, E.format === 'bo2', await E.players());

/** Juega un cruce del desempate como la app: gana el mejor sembrado. */
async function playMatch(E, m) {
  const seeds = await E.seeds();
  const [a, b] = [E.idx(m.a), E.idx(m.b)];
  const best = seeds.indexOf(NAMES[a]) < seeds.indexOf(NAMES[b]) ? a : b;
  const needed = m.bracket_phase === 'final' ? 2 : 1;
  for (let k = 0; k < needed; k++) await E.game(a, b, best, 'tiebreak');
}
async function playBracket(E) {
  const gid = (await E.groups())[0].id;
  for (const m of (await E.bracket(gid)).filter((x) => x.bracket_phase === 'semi' && !x.w)) await playMatch(E, m);
  for (const m of (await E.bracket(gid)).filter((x) => x.bracket_phase === 'final' && !x.w)) await playMatch(E, m);
}

/** Todo lo que se reparte: posiciones de temporada y globales, puntos, copas y podio de la app. */
async function outcome(E) {
  const byName = async (sql, col) => sorted((await q(sql, [E.ws])).map((r) => [nameOfUser(r.user_id), r[col]]));
  const season = await byName(`select p.user_id, p.position from public.v_season_positions p where p.workspace_id = $1`, 'position');
  const global = await byName(`select user_id, position from public.v_workspace_points_breakdown where workspace_id = $1`, 'position');
  const points = await byName(`select user_id, points from public.v_workspace_points where workspace_id = $1`, 'points');
  const cups = sorted((await q(`select * from public.v_workspace_placements where workspace_id = $1`, [E.ws]))
    .map(({ user_id, workspace_id, ...rest }) => [nameOfUser(user_id), rest]));
  return { season, global, points, cups, podium: await podium(E) };
}

async function podium(E) {
  const ev = await E.state();
  const parts = await E.players();
  const prs = await q(`select participant_a_id a, participant_b_id b, official_winner_participant_id w, official_draw d from public.pairings where event_id = $1`, [E.ev]);
  const players = parts.map((x) => {
    const mine = prs.filter((r) => (r.a === x.id || r.b === x.id) && (r.w || r.d));
    const won = mine.filter((r) => r.w === x.id).length;
    return {
      participantId: x.id, userId: x.user_id, displayName: nameOfUser(x.user_id), bo3Won: won, bo3Completed: mine.length,
      bo2Points: won * 3 + mine.filter((r) => r.d).length, leftEventAt: x.left_event_at,
    };
  });
  const g = await one(`select id, group_type, group_origin, round_number, champion_user_id from public.event_tiebreak_groups where event_id = $1 order by round_number desc limit 1`, [E.ev]);
  let group = null;
  let bm = [];
  if (g) {
    group = { ...g, participants: await q(`select participant_id, user_id, seed from public.event_tiebreak_group_participants where group_id = $1`, [g.id]) };
    bm = await q(`select bracket_phase, participant_a_id, participant_b_id, winner_participant_id from public.event_tiebreak_bracket_matches where group_id = $1`, [g.id]);
  }
  const remaining = prs.filter((r) => !r.w && !r.d).map((r) => ({ participantAId: r.a, participantBId: r.b, isBlocked: false }));
  const state = computePodium(players, remaining, players.length, ev.champion_user_id, group, [], ev.champion_decided_by, null, null, bm, 'round_robin', E.format);
  return state.steps.map((s) => s.players.map((x) => x.displayName).sort());
}

const [E_, JM, J, M, X, Y] = [0, 1, 2, 3, 4, 5];

// ── Casos ──────────────────────────────────────────────────────────────────────────────────────────────────
// "draft traición": Esteban, Juanma, Juan y Martín empatados. [ganador, perdedor, partidas que perdió el ganador]
const TRAICION = [
  [E_, JM], [E_, J], [JM, J], [JM, M], [J, M], [M, E_],
  [E_, X], [Y, E_], [JM, X], [Y, JM], [J, X], [J, Y], [M, X], [M, Y], [X, Y],
];
const TRES = [[E_, JM], [JM, J], [J, E_, 1], [E_, M], [JM, M], [J, M]];
const DOS = [[JM, E_], [E_, J], [E_, M], [J, JM], [JM, M], [M, J]];

const CASES = [
  { name: 'draft traición (4 empatados)', n: 6, results: TRAICION, seeds: ['Esteban', 'Juanma', 'Juan', 'Martín'], podium: [['Esteban'], ['Juanma'], ['Juan', 'Martín']] },
  { name: '3 empatados', n: 4, results: TRES, size: 3 },
  { name: '2 empatados', n: 4, results: DOS, size: 2 },
];

await setup();

for (const c of CASES) {
  console.log(`\n# ${c.name}`);

  // A. Desempate jugado completo.
  const played = await newEvent(c.n, c.results);
  const created = await createGroup(played);
  ok(created.kind === 'group_created', 'la app arma el desempate', created);
  const seeds = await played.seeds();
  if (c.seeds) ok(same(seeds, c.seeds), `siembra ${c.seeds.join(', ')}`, seeds);
  else ok(seeds.length === c.size, `grupo de ${c.size}`, seeds);
  await playBracket(played);
  ok((await played.state()).status === 'completed', 'jugado completo: evento terminado', await played.state());
  const real = await outcome(played);

  // B. Concluir sin grupo creado todavía.
  const direct = await newEvent(c.n, c.results);
  ok((await direct.groups()).length === 0, 'sin grupo antes de concluir');
  const r1 = await conclude(direct);
  ok(r1.kind === 'concluded', 'concluir arma y resuelve el desempate', r1);
  const s = await direct.state();
  ok(s.status === 'concluded' && s.champion_decided_by === 'conclude' && s.final_pending === false, 'evento concluido', s);
  const [g] = await direct.groups();
  ok(g.status === 'resolved' && g.concluded_by_seed, 'grupo resuelto y marcado como concluido por siembra', g);
  ok((await direct.bracket(g.id)).every((m) => m.sim && m.w) && (await direct.bracket(g.id)).length === seeds.length - 1, 'todos los cruces simulados');

  // C. Concluir con el grupo ya creado y sin jugar.
  const grouped = await newEvent(c.n, c.results);
  await createGroup(grouped);
  ok((await conclude(grouped)).kind === 'concluded' && (await grouped.groups()).length === 1, 'con el grupo creado: se reutiliza');

  for (const [label, E] of [['sin grupo', direct], ['con grupo', grouped]]) {
    const got = await outcome(E);
    for (const key of ['season', 'global', 'points', 'cups', 'podium']) {
      ok(same(got[key], real[key]), `${label}: ${key} igual que jugado`, { concluir: got[key], jugado: real[key] });
    }
  }
  if (c.podium) ok(same(real.podium, c.podium), 'podio Esteban / Juanma / Juan y Martín', real.podium);
  console.log('     reparto:', JSON.stringify({ podio: real.podium, temporada: real.season }));
}

/** Todo lo que cuenta resultados: estadísticas, rachas, head-to-head y analytics. */
async function stats(E) {
  // Analytics publica un solo workspace: el configurado.
  await db.query(`update analytics_private.config set value = $1 where key = 'workspace_id'`, [E.ws]);
  const rows = async (sql, params) => (await q(sql, params)).map((r) => JSON.stringify(r, (k, v) => (/_id$|^id$|_key$|^alias|_at$|fecha|scheduled|draft_started/.test(k) ? undefined : v))).sort();
  const out = {};
  for (const view of ['v_player_workspace_stats', 'v_season_player_stats', 'v_head_to_head_stats', 'v_player_streaks']) {
    const col = view === 'v_season_player_stats' ? `user_id in (select user_id from public.workspace_members where workspace_id = $1) and season_id in (select season_id from public.v_event_season v join public.draft_events d on d.id = v.event_id where d.workspace_id = $1)` : 'workspace_id = $1';
    out[view] = await rows(`select * from public.${view} where ${col}`, [E.ws]);
  }
  out.resultados = (await one(`select count(*)::int n from public.v_participant_official_results where event_id = $1`, [E.ev])).n;
  out.analytics = (await one(`select count(*)::int n from analytics_private.v_enfrentamientos_base where event_id = $1`, [E.ev])).n;
  return out;
}

console.log('\n# Los cruces simulados no son resultados');
for (const c of CASES) {
  const E = await newEvent(c.n, c.results);
  await createGroup(E);
  const before = await stats(E);
  // Control: concluido con el mismo campeón (cuenta como campeonato) pero sin ningún cruce de desempate resuelto.
  await db.query(`update public.draft_events set status = 'concluded', champion_user_id = (
    select gp.user_id from public.event_tiebreak_group_participants gp join public.event_tiebreak_groups g on g.id = gp.group_id
    where g.event_id = $1 and gp.seed = 1) where id = $1`, [E.ev]);
  const concludedNoBracket = await stats(E);
  await db.query(`update public.draft_events set status = 'playing', champion_user_id = null where id = $1`, [E.ev]);
  await conclude(E);
  const after = await stats(E);
  ok(same(after, concludedNoBracket), `${c.name}: mismas estadísticas que concluir sin ningún cruce de desempate`, Object.keys(after).filter((k) => !same(after[k], concludedNoBracket[k])).map((k) => [k, [after[k]].flat().filter((r) => ![concludedNoBracket[k]].flat().includes(r)), [concludedNoBracket[k]].flat().filter((r) => ![after[k]].flat().includes(r))]));
  ok(after.resultados === before.resultados && after.analytics === before.analytics, `${c.name}: ni resultados oficiales ni cruces de analytics nuevos`, { before: [before.resultados, before.analytics], after: [after.resultados, after.analytics] });
  const P = await newEvent(c.n, c.results);
  await createGroup(P);
  await playBracket(P);
  const real = await stats(P);
  ok(real.resultados > before.resultados && real.analytics > before.analytics, `${c.name}: el desempate jugado sí cuenta (control)`, [real.resultados, real.analytics]);
}

console.log('\n# Desempate a medio jugar: lo jugado se respeta');
{
  const E = await newEvent(6, TRAICION);
  await createGroup(E);
  const gid = (await E.groups())[0].id;
  const semi = (await E.bracket(gid)).find((m) => [E.idx(m.a), E.idx(m.b)].includes(E_));
  await E.game(E.idx(semi.a), E.idx(semi.b), M, 'tiebreak'); // Martín (seed 4) le gana a Esteban
  ok((await conclude(E)).kind === 'concluded', 'concluye');
  const p = await podium(E);
  ok(same(p, [['Juanma'], ['Martín'], ['Esteban', 'Juan']]), 'Juanma campeón, Martín 2º, Esteban y Juan 3º', p);
  const o = await outcome(E);
  ok(o.season.Juanma === 1 && o.season['Martín'] === 2 && o.season.Esteban === 3 && o.season.Juan === 3, 'mismas posiciones en la base', o.season);
}

console.log('\n# Empatados con cruces regulares sin jugar (winrates distintos)');
{
  // Esteban y Juanma con 2 puntos; a Juanma le falta un cruce (winrate 100% contra 67% de Esteban).
  const E = await newEvent(5, [[E_, JM], [E_, J], [M, E_], [JM, J], [JM, M], [J, M], [X, J], [M, X]]);
  const st = await computeFirstPlaceStanding(E.ev, false, await E.players());
  const order = st.cutoffTieGroup.map((pid) => NAMES[E.idx(pid)]);
  ok((await conclude(E)).kind === 'concluded', 'concluye', order);
  const o = await outcome(E);
  const pos = order.map((n) => o.season[n]);
  ok(order.length >= 2 && pos[0] === 1 && pos[1] === 2 && pos.slice(2).every((v) => v === 3), 'las posiciones siguen la siembra, no el winrate', { order, season: o.season });
  ok(Object.keys(o.season).length === order.length || order.length === 2, 'nadie de fuera del grupo se mete antes', o.season);
}

console.log('\n# Sin empate: campeón = primero de la tabla');
{
  const E = await newEvent(4, [[E_, JM], [E_, J], [E_, M], [JM, J], [JM, M]]);
  const r = await conclude(E);
  ok(r.kind === 'leader' && r.championUserId === USERS[E_] && (await E.groups()).length === 0, 'devuelve el líder y no arma nada', r);
  const empty = await newEvent(4, []);
  const r2 = await conclude(empty);
  ok(r2.kind === 'error' && r2.title === 'Sin datos suficientes', 'sin resultados: no inventa un campeón', r2);
}

console.log('\n# Logros, permisos y vista sin cambios para el resto');
{
  const E = await newEvent(4, DOS);
  await login(USERS[X]);
  const denied = await conclude(E);
  ok(denied.kind === 'error' && (await E.state()).status === 'playing', 'quien no gestiona el evento no puede concluir', denied);
  await login(USERS[0]);
  await conclude(E);
  const kinds = await q(`select kind from public.achv_participant_outcomes($1, $2)`, [E.ev, E.p[E_]]);
  ok(kinds.every((k) => k.kind === 'regular'), 'los cruces simulados no cuentan para logros', kinds);
  const again = await globalThis.__supabase.rpc('conclude_round_robin_by_seed', { p_event_id: E.ev, p_matches: [], p_tied_ordered: [] });
  ok(!!again.error, 'no se puede concluir dos veces', again);
  await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0174_concluir_round_robin_por_siembra.sql'), 'utf8'));
  // La 0174 pisa conclude_round_robin_by_seed con su versión original: se vuelve a aplicar la 0190 (idempotente).
  await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0190_champion_decided_by_conclude.sql'), 'utf8'));
  ok(true, '0174 se puede volver a correr');
  const opts = await one(`select reloptions from pg_class where relname = 'v_player_workspace_stats'`);
  ok(opts.reloptions?.includes('security_invoker=true'), 'las opciones de las vistas se conservan', opts);
}

console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
