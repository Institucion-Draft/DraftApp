// 0192 (Fase 3): 5 o más empatados por el 1º en un todos contra todos SIN top. Corre el CÓDIGO REAL del cliente
// (concludeRoundRobin / roundRobinFirstPlaceTiebreak / computePodium) contra PGlite con la cadena de migraciones del repo.
// Uso:  cd supabase/tests && node rr-cinco-empatados.test.mjs            (con la 0192)
//       cd supabase/tests && node rr-cinco-empatados.test.mjs --before   (sin la 0192: muestra el comportamiento anterior)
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
const NAMES = ['Esteban', 'Juanma', 'Juan', 'Martín', 'Xul', 'Yani', 'Zeta', 'Omar'];
const BEFORE = process.argv.includes('--before');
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
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && !(BEFORE && x.startsWith('0192')))) {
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
  // 0192 va después de re-aplicar la 0174 (que pisa vistas y función).
  if (!BEFORE) await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0192_rr_cinco_empatados_por_el_primero.sql'), 'utf8'));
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

// ── Casos ──────────────────────────────────────────────────────────────────────────────────────────────────
/** Cinco empatados en el 1º: cada uno le gana a los dos siguientes del círculo (2 victorias) y a todos los de abajo. */
function cinco(n) {
  const r = [];
  for (let i = 0; i < 5; i++) { r.push([i, (i + 1) % 5]); r.push([i, (i + 2) % 5]); }
  for (let i = 0; i < 5; i++) for (let j = 5; j < n; j++) r.push([i, j]);
  for (let i = 5; i < n; i++) for (let j = i + 1; j < n; j++) r.push([i, j]);
  return r;
}

const positions = async (E) => sorted((await q(`select user_id, position from public.v_event_final_positions where event_id = $1`, [E.ev])).map((r) => [nameOfUser(r.user_id), Number(r.position)]));
const frozenPositions = async (E) => sorted((await q(`select user_id, position from public.event_concluded_positions where event_id = $1`, [E.ev])).map((r) => [nameOfUser(r.user_id), Number(r.position)]));

await setup();

// ── 1. Desempate JUGADO con 5 empatados: los cortados quedan por debajo de los que disputaron ───────────────
console.log('\n== 1. Jugado, 6 jugadores y 5 empatados por el 1º ==');
{
  const E = await newEvent(6, cinco(6));
  const st = await computeFirstPlaceStanding(E.ev, false, await E.players());
  const tiedPids = st.cutoffTieGroup;
  ok(tiedPids.length === 5, 'hay 5 empatados por el 1º', tiedPids.length);
  const out = await createGroup(E);
  ok(out.kind === 'group_created' && out.tiedParticipantIds.length === 4, 'el desempate se arma con los 4 mejores de la cascada', out);
  const seeds = await E.seeds();
  const nameOf = (pid) => NAMES[E.idx(pid)];
  const cut = tiedPids.slice(4).map(nameOf);
  ok(cut.length === 1 && !seeds.includes(cut[0]), 'el 5º de la cascada queda afuera del recorte', { seeds, cut });
  await playBracket(E);
  const gid = (await E.groups())[0].id;
  const bm = await E.bracket(gid);
  const finalRow = bm.find((x) => x.bracket_phase === 'final');
  const champ = nameOf(finalRow.w);
  const finalist = nameOf(finalRow.w === finalRow.a ? finalRow.b : finalRow.a);
  const semiLosers = bm.filter((x) => x.bracket_phase === 'semi').map((x) => nameOf(x.w === x.a ? x.b : x.a)).sort();
  const pos = await positions(E);
  console.log('INFO campeón', champ, '· finalista', finalist, '· perdieron semi', semiLosers.join(', '), '· cortado', cut[0], '· posiciones', JSON.stringify(pos));
  ok(pos[champ] === 1, 'el campeón es 1º', pos);
  ok(pos[finalist] === 2, 'el perdedor de la final es 2º', pos);
  ok(semiLosers.every((n) => pos[n] === 3), 'los perdedores de semi comparten el 3º', pos);
  ok((pos[cut[0]] ?? 99) > pos[semiLosers[0]], 'el cortado queda POR DEBAJO de los que disputaron', { cortado: pos[cut[0]], semi: pos[semiLosers[0]] });
  if (BEFORE) console.log('INFO (sin 0192) el cortado cobraba por encima del finalista:', pos[cut[0]], 'vs', pos[finalist]);
  const p = await podium(E);
  ok(same(p.slice(0, 3), [[champ], [finalist], semiLosers]), 'el podio en vivo muestra campeón, finalista y los dos perdedores de semi', p);
  ok(!p.flat().includes(cut[0]), 'el cortado no aparece en el podio', p);
}

// ── 2. "Dar por concluido" con 5 empatados: no se juega nada ─────────────────────────────────────────────
console.log('\n== 2. Concluido sin jugar, 7 jugadores y 5 empatados por el 1º ==');
{
  const E = await newEvent(7, cinco(7));
  const st = await computeFirstPlaceStanding(E.ev, false, await E.players());
  const tied = st.cutoffTieGroup.map((pid) => NAMES[E.idx(pid)]);
  ok(tied.length === 5, 'hay 5 empatados por el 1º', tied);
  const antes = await podium(E);
  console.log('INFO podio antes de concluir (5 empatados por el 1o, sin campeon):', JSON.stringify(antes));
  ok(antes.every((st) => st.length === 0), 'sin campeon y con 5 en disputa por el 1o: NO hay podio (ni 1o, ni 2o, ni 3o)', antes);
  const out = await conclude(E);
  if (BEFORE) { console.log('INFO (sin 0192) concluir con 5 empatados da:', JSON.stringify(out)); }
  else {
    ok(out.kind === 'concluded', 'concluye sin error', out);
    const ev = await E.state();
    ok(nameOfUser(ev.champion_user_id) === tied[0], 'el campeón es el mejor de la cascada', { campeon: nameOfUser(ev.champion_user_id), cascada: tied });
    const pos = await positions(E);
    console.log('INFO posiciones', JSON.stringify(pos));
    ok(pos[tied[0]] === 1, 'el mejor de la cascada es 1º', pos);
    ok(tied.slice(1).every((n) => pos[n] === 2), 'TODOS los demás empatados (también el 5º, que el desempate jugado cortaría) comparten el 2º', pos);
    const lows = NAMES.slice(0, 7).filter((n) => !tied.includes(n));
    ok(lows.every((n) => (pos[n] ?? 99) > 2), 'los de menos victorias quedan por debajo', pos);
    const pd = await podium(E);
    console.log('INFO podio en vivo (concluido sin cruces):', JSON.stringify(pd));
    ok(same(pd[0], [tied[0]]) && same(pd[1], tied.slice(1).map((n) => n).sort()), 'el podio en vivo muestra campeón y los 4 compartiendo el 2º', pd);
    ok(same(await frozenPositions(E), pos), 'las posiciones quedan congeladas igual', await frozenPositions(E));
    const g = await E.groups();
    ok(g.length === 1 && g[0].status === 'resolved' && g[0].concluded_by_seed, 'queda un grupo resuelto por siembra', g);
    const nb = (await E.bracket(g[0].id)).length;
    ok(nb === 0, 'sin cruces simulados (no se jugó ni se simuló nada)', nb);
    ok(ev.status === 'concluded' && ev.champion_decided_by === 'conclude', 'el evento queda concluido', ev);
  }
}

// ── 3. Hay un desempate armado (4 de 5) y se da por concluido: manda su siembra, el cortado queda abajo ─────
console.log('\n== 3. Desempate ya armado con 4 de 5 empatados y se concluye ==');
{
  const E = await newEvent(6, cinco(6));
  const st = await computeFirstPlaceStanding(E.ev, false, await E.players());
  const cut = NAMES[E.idx(st.cutoffTieGroup[4])];
  await createGroup(E);
  const out = await conclude(E);
  ok(out.kind === 'concluded', 'concluye', out);
  const pos = await positions(E);
  const seeds = await E.seeds();
  console.log('INFO siembra', seeds.join(' > '), '· cortado', cut, '· posiciones', JSON.stringify(pos));
  ok(pos[seeds[0]] === 1 && pos[seeds[1]] === 2 && pos[seeds[2]] === 3 && pos[seeds[3]] === 3, 'campeón, finalista y semis según la siembra', pos);
  ok((pos[cut] ?? 99) > 3, 'el cortado queda por debajo de los que disputaron', pos);
}

// ── 4. Con 4 empatados nada cambia ────────────────────────────────────────────────────────────────────────
console.log('\n== 4. 4 empatados: igual que antes ==');
{
  const TRAICION = [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [3, 0], [0, 4], [5, 0], [1, 4], [5, 1], [2, 4], [2, 5], [3, 4], [3, 5], [4, 5]];
  const E = await newEvent(6, TRAICION);
  const out = await conclude(E);
  ok(out.kind === 'concluded', 'concluye', out);
  const pos = await positions(E);
  ok(pos.Esteban === 1 && pos.Juanma === 2 && pos.Juan === 3 && pos['Martín'] === 3, 'campeón, 2º y los dos de semi compartiendo el 3º', pos);
}

// ── 5. Como el escenario del evento 2: 5 empatados con el círculo SIN jugar (cruces pendientes que importan) ──
console.log('\n== 5. 8 jugadores, 5 empatados con 3 victorias y el círculo pendiente ==');
{
  const res = [];
  for (let i = 0; i < 5; i++) for (let j = 5; j < 8; j++) res.push([i, j]);
  res.push([5, 6], [5, 7], [6, 7]);
  const E = await newEvent(8, res);
  const rel = await createGroup(E);
  ok(rel.kind === 'no_dispute', 'con cruces pendientes que importan NO se arma el desempate al abrir', rel);
  const st = await computeFirstPlaceStanding(E.ev, false, await E.players());
  const tied = st.cutoffTieGroup.map((pid) => NAMES[E.idx(pid)]);
  ok(tied.length === 5, 'hay 5 empatados por el 1º', tied);
  const before = await podium(E);
  console.log('INFO podio antes de concluir:', JSON.stringify(before));
  const out = await conclude(E);
  ok(out.kind === 'concluded', 'concluye', out);
  const pos = await positions(E);
  console.log('INFO posiciones', JSON.stringify(pos));
  ok(pos[tied[0]] === 1 && tied.slice(1).every((n) => pos[n] === 2), '1º el mejor de la cascada y los otros 4 comparten el 2º', pos);
  const lows = NAMES.slice(0, 8).filter((n) => !tied.includes(n));
  ok(lows.every((n) => (pos[n] ?? 99) > 2), 'los 3 de abajo quedan por debajo', pos);
  const pd = await podium(E);
  ok(same(pd[0], [tied[0]]) && same(pd[1], tied.slice(1).sort()), 'podio: un solo 1º y los 4 compartiendo el 2º', pd);
}

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
