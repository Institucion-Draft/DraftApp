// Liberación de la fase siguiente con cruces irrelevantes (0170), puntos de temporada y Ranking Global con campeón definido (0171/0172)
// y reparación manual del desempate Eli-Martín.
// Corre el CÓDIGO REAL del cliente (roundRobinFirstPlaceTiebreak / roundRobinTop4Bracket) contra PGlite con la
// cadena de migraciones del repo; sólo se reemplaza el cliente de Supabase por uno mínimo.
// Uso:  cd supabase/tests && node rr-liberar-fase.test.mjs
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

/** Lo justo del cliente de Supabase que usan las dos libs: select/eq/in/order/limit/maybeSingle, update y rpc. */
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
const { computeAndCreateFirstPlaceTiebreakGroup } = await import(lib('roundRobinFirstPlaceTiebreak.ts'));
const { computeAndCreateTop4Bracket } = await import(lib('roundRobinTop4Bracket.ts'));

let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};

const NEW = '0170_rr_liberar_fase_con_pendientes_irrelevantes.sql';
const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Eli', 'Martín', 'To', 'Esteban', 'Karen', 'Fede'];
const USERS = NAMES.map((_, i) => uuid(i + 1));

/** Base con la cadena de migraciones. 0149 es un snapshot que "falla si ya existe": se le tolera para probar sobre él. */
async function setup({ with0170 }) {
  db = await newDb();
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68|70)_/.test(x))) {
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
  if (with0170) await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, NEW), 'utf8'));
  // Drift conocido: en producción 'tiebreak' es un match_type válido.
  await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
  for (const [i, id] of USERS.entries()) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i] })]);
  }
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ('WS uno','ws-uno',$1) returning id`, [USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [USERS[0]]);
  return ws;
}

/** Puestos y puntos de un evento en la temporada: { nombre: puesto }. */
async function seasonPositions(ev) {
  const rows = await q(`select user_id, position from public.v_season_positions where event_id = $1`, [ev]);
  return Object.fromEntries(rows.map((r) => [NAMES[USERS.indexOf(r.user_id)], r.position]).sort());
}
const seasonPoints = async () => Object.fromEntries((await q(`select user_id, points from public.v_season_points`))
  .map((r) => [NAMES[USERS.indexOf(r.user_id)], r.points]).sort());
/** Ranking Global de un evento: { nombre: puesto }. */
async function globalPositions(ev) {
  const rows = await q(`select user_id, position from public.v_workspace_points_breakdown where event_id = $1`, [ev]);
  return Object.fromEntries(rows.map((r) => [NAMES[USERS.indexOf(r.user_id)], r.position]).sort());
}
const globalTotals = async (user) => ({
  points: (await one(`select points from public.v_workspace_points where user_id = $1`, [user]))?.points ?? 0,
  second: Number((await one(`select second_places from public.v_workspace_placements where user_id = $1`, [user]))?.second_places ?? 0),
  events: Number((await one(`select completed_events_as_player n from public.v_player_workspace_stats where user_id = $1`, [user]))?.n ?? 0),
});

let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 9, 1, 22, 0) + ++clock * 600000).toISOString();

/** Evento round_robin en juego con todos los cruces creados. Devuelve helpers. */
async function newEvent(ws, n, { topSize = null, format = 'bo3' } = {}) {
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, top_size, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'E','2026-10-01',$2,'round_robin',$3,$4,'playing',true,'2026-10-01 20:00:00-03','2026-10-01 21:00:00-03') returning id`,
    [ws, USERS[0], format, topSize])).id;
  const p = [];
  for (let i = 0; i < n; i++) {
    p.push((await one(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player') returning id`, [ev, USERS[i]])).id);
  }
  const pairing = {};
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const [a, b] = p[i] < p[j] ? [p[i], p[j]] : [p[j], p[i]];
      pairing[`${i}-${j}`] = (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [ev, a, b])).id;
    }
  }
  const pr = (i, j) => pairing[i < j ? `${i}-${j}` : `${j}-${i}`];
  let mn = 100;
  /** Una partida como la juega la app: se inserta en curso y se completa. */
  const game = async (i, j, winner, type = 'draft') => {
    const id = (await one(
      `insert into public.matches (pairing_id, match_number, match_type, status, started_at, tiebreak_round)
       values ($1,$2,$3,'in_progress',$4,$5) returning id`,
      [pr(i, j), ++mn, type, stamp(), type === 'tiebreak' ? 1 : null])).id;
    await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = $3 where id = $1`, [id, p[winner], stamp()]);
    return id;
  };
  /** Cruce oficial: el ganador (primer índice) se lo lleva 2-0. */
  const beat = async (w, l) => {
    await game(w, l, w);
    await game(w, l, w);
  };
  const players = () => q(`select id, left_event_at from public.event_participants where event_id = $1`, [ev]);
  const state = () => one(`select status, champion_user_id, champion_decided_by, final_pending, event_ended_at from public.draft_events where id = $1`, [ev]);
  const groups = () => q(`select id, group_origin, group_type, status from public.event_tiebreak_groups where event_id = $1 order by created_at`, [ev]);
  const bracket = (gid) => q(`select bracket_phase, participant_a_id a, participant_b_id b, winner_participant_id w from public.event_tiebreak_bracket_matches where group_id = $1`, [gid]);
  const first = async () => computeAndCreateFirstPlaceTiebreakGroup(ev, format === 'bo2', await players());
  const top4 = async () => computeAndCreateTop4Bracket(ev, format === 'bo2', await players());
  const idx = (pid) => p.indexOf(pid);
  return { ev, p, pr, game, beat, state, groups, bracket, first, top4, idx };
}

// ── 1. El caso real: Esteban/To relevante, Esteban/Karen irrelevante ────────────────────────────────────────
const [ELI, MAR, TO, EST, KAR, FED] = [0, 1, 2, 3, 4, 5];
async function playRealCase(E) {
  await E.beat(ELI, TO); await E.beat(ELI, EST); await E.beat(ELI, KAR);
  await E.beat(MAR, ELI); await E.beat(MAR, EST); await E.beat(MAR, KAR);
  await E.beat(TO, MAR); await E.beat(TO, KAR);
}

{
  const ws = await setup({ with0170: true });
  console.log('\n# Caso real (desempate de 1er puesto)');
  const E = await newEvent(ws, 5);
  await playRealCase(E);
  ok((await E.state()).final_pending === false, 'faltan Esteban/To y Esteban/Karen: no se libera');
  ok((await E.first()).kind === 'no_dispute' && (await E.groups()).length === 0, 'el cliente tampoco arma el desempate');

  await E.beat(EST, TO); // To pierde: Esteban/Karen queda irrelevante
  ok((await E.state()).final_pending === true, 'jugado Esteban/To: final_pending con Esteban/Karen pendiente');
  const out = await E.first();
  ok(out.kind === 'group_created' && out.tiedParticipantIds.map(E.idx).sort().join() === '0,1', 'desempate armado sólo entre Eli y Martín', out);

  await E.game(ELI, MAR, ELI, 'tiebreak');
  await E.game(ELI, MAR, ELI, 'tiebreak');
  let s = await E.state();
  ok(s.champion_user_id === USERS[ELI] && s.champion_decided_by === 'tiebreak', 'Eli campeón por desempate', s);
  ok(s.status === 'playing' && s.event_ended_at === null, 'el evento sigue en juego mientras falte Esteban/Karen', s);
  ok((await E.groups())[0].status === 'resolved', 'grupo resuelto');

  const live = await seasonPositions(E.ev);
  ok(live.Eli === 1 && live['Martín'] === 2 && live.To === 3, 'en juego con campeón: ya está en las posiciones de temporada', live);
  ok((await seasonPoints()).Eli > 0, 'y suma puntos', await seasonPoints());
  ok((await one(`select completed_events_as_player n from public.v_season_player_stats where user_id = $1`, [USERS[ELI]])).n === 1, 'cuenta como #PE de la temporada');
  const season = (await one(`select season_id id from public.v_event_season where event_id = $1`, [E.ev])).id;
  const recap = (await one(`select public.season_recap($1, true) r`, [season])).r;
  const mine = recap.per_draft.find((x) => x.user_id === USERS[ELI]);
  ok(mine?.drafts === 1 && mine.points > 0, 'el resumen de temporada lo cuenta en el rédito por draft', mine);
  ok((await q(`select * from public.season_unfinished_events($1)`, [season])).some((x) => x.event_id === E.ev), 'el cierre de temporada sigue viéndolo inconcluso');
  const gl = await globalPositions(E.ev);
  ok(JSON.stringify(gl) === JSON.stringify(live), 'Ranking Global: mismos puestos que la temporada con el evento en juego', gl);
  const mg = await globalTotals(USERS[MAR]);
  ok(mg.points > 0 && mg.second === 1 && mg.events === 1, 'Global: puntos, medalla de 2º y #PE', mg);
  const opts = await one(`select reloptions from pg_class where relname = 'v_player_workspace_stats'`);
  ok(opts.reloptions?.includes('security_invoker=true'), 'la vista de estadísticas conserva security_invoker', opts);

  await E.beat(KAR, EST); // el irrelevante, jugado después y además cambiando la tabla
  s = await E.state();
  ok(s.status === 'completed' && s.champion_user_id === USERS[ELI] && s.champion_decided_by === 'tiebreak' && s.event_ended_at !== null, 'al jugarse el último: concluye con el mismo campeón', s);
  ok((await E.groups()).length === 1, 'no se regenera nada');
  ok(Object.keys(await globalPositions(E.ev)).length === 3 && (await globalTotals(USERS[MAR])).events === 1 && (await seasonPositions(E.ev)).Eli === 1, 'concluido: sigue en los dos rankings, sin duplicar');
  ok((await one(`select count(*)::int n from public.v_season_positions where event_id = $1`, [E.ev])).n === 3, 'tres filas de posición, ni una más');
  ok((await one(`select count(*)::int n from public.pairings where event_id = $1 and official_winner_participant_id is null`, [E.ev])).n === 0, 'el cruce irrelevante quedó con resultado oficial');

  console.log('\n# Orden inverso: primero el irrelevante');
  const E2 = await newEvent(ws, 5);
  await playRealCase(E2);
  await E2.beat(EST, KAR);
  ok((await E2.state()).final_pending === false && (await E2.first()).kind === 'no_dispute', 'con Esteban/To pendiente no se libera nada');
  await E2.beat(TO, EST); // To alcanza: triple empate
  const g = await E2.first();
  ok(g.kind === 'group_created' && g.tiedParticipantIds.map(E2.idx).sort().join() === '0,1,2', 'To gana: desempate de 3', g);

  console.log('\n# Puntos que se recalculan al jugar un pendiente');
  const R = await newEvent(ws, 6);
  await R.beat(ELI, TO); await R.beat(ELI, EST); await R.beat(ELI, KAR); await R.beat(ELI, FED);
  await R.beat(MAR, ELI); await R.beat(MAR, EST); await R.beat(MAR, KAR); await R.beat(MAR, FED);
  await R.beat(TO, MAR); await R.beat(TO, FED); await R.beat(EST, TO); await R.beat(KAR, TO);
  ok((await R.first()).kind === 'group_created', 'desempate armado con tres cruces pendientes');
  await R.game(ELI, MAR, ELI, 'tiebreak');
  await R.game(ELI, MAR, ELI, 'tiebreak');
  let pos = await seasonPositions(R.ev);
  ok((await R.state()).status === 'playing' && pos.To === 3, '3º hoy: To', pos);
  await R.beat(EST, KAR);
  pos = await seasonPositions(R.ev);
  // Métrica = enfrentamientos ganados (fase 2): Esteban y To quedan con 2 ganados cada uno y COMPARTEN el 3º.
  ok((await R.state()).status === 'playing' && pos.Est === undefined && pos.Esteban === 3 && pos.To === 3, 'jugado un pendiente: Esteban iguala a To (2 ganados) y comparten el 3º, sin concluir', pos);
  const gpos = await globalPositions(R.ev);
  ok(gpos.Esteban === 3 && gpos.To === 3, 'y el Ranking Global se recalcula igual', gpos);

  console.log('\n# Empate de 3 con un pendiente irrelevante');
  const E3 = await newEvent(ws, 5);
  await E3.beat(ELI, MAR); await E3.beat(MAR, TO); await E3.beat(TO, ELI);
  for (const top of [ELI, MAR, TO]) { await E3.beat(top, EST); await E3.beat(top, KAR); }
  ok((await E3.state()).final_pending === true, 'final_pending con Esteban/Karen pendiente');
  const g3 = await E3.first();
  ok(g3.kind === 'group_created' && g3.tiedParticipantIds.length === 3, 'grupo de 3', g3);
  const gid = (await E3.groups())[0].id;
  let bm = await E3.bracket(gid);
  const semi = bm.find((m) => m.bracket_phase === 'semi');
  await E3.game(E3.idx(semi.a), E3.idx(semi.b), E3.idx(semi.a), 'tiebreak');
  bm = await E3.bracket(gid);
  const fin = bm.find((m) => m.bracket_phase === 'final');
  await E3.game(E3.idx(fin.a), E3.idx(fin.b), E3.idx(fin.a), 'tiebreak');
  await E3.game(E3.idx(fin.a), E3.idx(fin.b), E3.idx(fin.a), 'tiebreak');
  let s3 = await E3.state();
  ok(s3.champion_user_id === USERS[E3.idx(fin.a)] && s3.status === 'playing', 'final jugada: campeón, evento en juego', s3);
  await E3.beat(KAR, EST);
  s3 = await E3.state();
  ok(s3.status === 'completed' && s3.champion_user_id === USERS[E3.idx(fin.a)], 'concluye al jugarse el pendiente', s3);

  console.log('\n# Sin empate: el campeón único no cambia de criterio (concluye con todo jugado)');
  const E4 = await newEvent(ws, 4);
  await E4.beat(ELI, MAR); await E4.beat(ELI, TO); await E4.beat(ELI, EST); await E4.beat(MAR, TO); await E4.beat(MAR, EST);
  let s4 = await E4.state();
  ok(s4.status === 'playing' && s4.final_pending === false && (await E4.groups()).length === 0, 'líder solo con un pendiente: sigue en juego', s4);
  await E4.beat(TO, EST);
  ok((await E4.state()).status === 'completed', 'con todo jugado concluye como siempre');

  console.log('\n# Guardas del servidor');
  const E5 = await newEvent(ws, 5);
  await playRealCase(E5);
  const bad = await globalThis.__supabase.rpc('create_round_robin_first_place_tiebreak_group', {
    p_event_id: E5.ev,
    p_matches: [{ round: 1, a: { participantId: E5.p[0] }, b: { participantId: E5.p[1] }, winnerAdvancesTo: 'final_4th' }],
    p_tied_participants_ordered: [E5.p[0], E5.p[1]],
  });
  ok(bad.data === false, 'con un pendiente relevante el RPC rechaza aunque lo llamen directo', bad);

  console.log('\n# Top 4: pendiente relevante que pasa a irrelevante');
  const T = await newEvent(ws, 6, { topSize: 4 });
  // Tabla transitiva salvo ELI/MAR (los dos clasificados) y TO/KAR (cruza el corte).
  const order = [ELI, MAR, TO, EST, KAR, FED];
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) {
      if ((order[i] === ELI && order[j] === MAR) || (order[i] === TO && order[j] === KAR)) continue;
      await T.beat(order[i], order[j]);
    }
  }
  ok((await T.top4()).kind === 'no_dispute' && (await T.groups()).length === 0, 'TO/KAR relevante: no se arma nada');
  const direct = await globalThis.__supabase.rpc('create_round_robin_top4_bracket', { p_event_id: T.ev, p_top4_ordered: [T.p[0], T.p[1], T.p[3], T.p[4]] });
  ok(direct.data === false, 'el RPC rechaza un top 4 que un pendiente puede desarmar por puntos (el empate posible lo filtra la app)', direct);
  await T.beat(TO, KAR);
  const b = await T.top4();
  ok(b.kind === 'bracket_created' && b.top4ParticipantIds.map(T.idx).sort().join() === '0,1,2,3', 'TO gana: top 4 armado con ELI/MAR pendiente', b);

  const tg = (await T.groups())[0].id;
  const play = async (m, wins) => { for (let k = 0; k < wins; k++) await T.game(T.idx(m.a), T.idx(m.b), T.idx(m.a), 'tiebreak'); };
  const wins = async (phase) => (await one(`select public.topcut_wins_needed($1,$2) n`, [T.ev, phase])).n;
  for (const m of (await T.bracket(tg)).filter((x) => x.bracket_phase === 'semi')) await play(m, await wins('semi'));
  for (const phase of ['final', 'third_place']) await play((await T.bracket(tg)).find((x) => x.bracket_phase === phase), await wins(phase));
  let st = await T.state();
  ok(st.champion_user_id !== null && st.status === 'playing', 'final jugada con ELI/MAR sin jugar: campeón, evento en juego', st);
  ok((await T.top4()).kind !== 'error' && (await T.groups()).length === 1, 'no se arma un segundo top 4');
  const tpos = await seasonPositions(T.ev);
  ok(Object.values(tpos).sort().join() === '1,2,3', 'con top 4: 1º a 3º de la llave ya suman en la temporada', tpos);
  ok(JSON.stringify(await globalPositions(T.ev)) === JSON.stringify(tpos), 'y en el Ranking Global', await globalPositions(T.ev));
  await T.beat(MAR, ELI);
  const st2 = await T.state();
  ok(st2.status === 'completed' && st2.champion_user_id === st.champion_user_id, 'el pendiente jugado después concluye sin cambiar al campeón', st2);
  ok((await T.groups()).length === 1 && (await T.bracket(tg)).length === 4, 'llaves intactas');

  console.log('\n# Top 4: desempate de 4to puesto con un pendiente irrelevante');
  const F = await newEvent(ws, 6, { topSize: 4 });
  // ELI, MAR, TO arriba; EST-KAR-FED en ciclo (empate triple por el 4to); ELI/MAR pendiente.
  for (const top of [ELI, MAR, TO]) for (const low of [EST, KAR, FED]) await F.beat(top, low);
  await F.beat(ELI, TO); await F.beat(MAR, TO);
  await F.beat(EST, KAR); await F.beat(KAR, FED); await F.beat(FED, EST);
  const f = await F.top4();
  ok(f.kind === 'fourth_place_group_created' && f.tiedParticipantIds.map(F.idx).sort().join() === '3,4,5', 'desempate de 4to armado con ELI/MAR pendiente', f);
  const fg = (await F.groups())[0].id;
  const s1 = (await F.bracket(fg)).find((x) => x.bracket_phase === 'semi');
  await F.game(F.idx(s1.a), F.idx(s1.b), F.idx(s1.a), 'tiebreak');
  const s2 = (await F.bracket(fg)).find((x) => x.bracket_phase === 'final');
  await F.game(F.idx(s2.a), F.idx(s2.b), F.idx(s2.a), 'tiebreak');
  ok((await F.groups()).some((x) => x.group_origin === 'round_robin_topcut' && x.status === 'active'), 'resuelto el desempate, el servidor arma el top 4 con el pendiente vivo', await F.groups());
}

// ── 2. Reparación del evento real (estado generado SIN 0170, como en producción) ────────────────────────────
for (const apply0170 of [false, true]) {
  console.log(`\n# Reparación ${apply0170 ? 'después' : 'antes'} de aplicar 0170`);
  const ws = await setup({ with0170: false });
  const E = await newEvent(ws, 5);
  await playRealCase(E);
  const rev1 = await E.game(ELI, MAR, ELI, 'revenge');
  const rev2 = await E.game(ELI, MAR, ELI, 'revenge');
  // Datos asociados a cada partida: quién empezó, vidas y turnos.
  for (const id of [rev1, rev2]) {
    await db.query(`update public.matches set who_started_participant_id = $2 where id = $1`, [id, E.p[MAR]]);
    await db.query(`insert into public.life_events (match_id, participant_id, delta, resulting_life) values ($1,$2,-20,0), ($1,$3,-3,17)`, [id, E.p[MAR], E.p[ELI]]);
    await db.query(`insert into public.match_turns (match_id, turn_number, attacker_user_id, attacker_participant_id, life_a_before, life_b_before, life_a_after, life_b_after)
      values ($1,1,$2,$3,20,20,20,0)`, [id, USERS[ELI], E.p[ELI]]);
  }
  const data = async () => q(`select to_jsonb(m) - 'match_type' - 'tiebreak_round' m,
      (select jsonb_agg(to_jsonb(l) order by l.id) from public.life_events l where l.match_id = m.id) l,
      (select jsonb_agg(to_jsonb(t) order by t.id) from public.match_turns t where t.match_id = m.id) t
    from public.matches m where m.pairing_id = $1 order by m.match_number`, [E.pr(ELI, MAR)]);
  await E.beat(EST, TO);
  await E.beat(EST, KAR);
  // El código viejo armaba el grupo recién acá: mismo RPC, con todo jugado.
  const made = await E.first();
  ok(made.kind === 'group_created', 'estado de partida: desempate pendiente', made);
  const pairing = () => one(`select super_cup_winner_participant_id sc, tiebreak_winner_participant_id tw, official_winner_participant_id ow from public.pairings where id = $1`, [E.pr(ELI, MAR)]);
  ok((await pairing()).sc === E.p[ELI], 'las dos venganzas habían dado la Súper Copa a Eli');
  if (apply0170) await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, NEW), 'utf8'));
  const before = { ev: await E.state(), pr: await pairing() };

  const script = (name) => fs.readFileSync(path.join(MIGRATIONS_DIR, '..', 'manual_ops', 'desempate_eli_martin', `reparar_desempate_${name}.sql`), 'utf8');
  const rows = await q(script('1_vista_previa'));
  ok(rows.find((r) => r.campo === 'candidatos')?.antes === '1', 'vista previa: 1 candidato', rows.slice(0, 3));
  const changed = rows.filter((r) => r.seccion === '2 partida (matches)' && r.cambia).map((r) => `${r.partida}:${r.campo}`).sort();
  ok(changed.length === 4 && changed.every((c) => /:(match_type|tiebreak_round)$/.test(c)), 'por partida sólo cambian tipo y ronda', changed);
  ok(rows.filter((r) => r.campo === 'life_events: filas' && r.antes === '2').length === 2 && rows.filter((r) => r.campo === 'match_turns: filas' && r.antes === '1').length === 2, 'muestra vidas y turnos de las dos partidas');
  const dataBefore = await data();
  await db.exec(script('2_correccion'));
  ok(JSON.stringify(await data()) === JSON.stringify(dataBefore), 'partidas, vidas y turnos idénticos, sin filas de más ni de menos');
  const pos = await seasonPositions(E.ev);
  ok(pos.Eli === 1 && pos['Martín'] === 2, 'la temporada toma el resultado', pos);

  const s = await E.state();
  ok(s.status === 'completed' && s.champion_user_id === USERS[ELI] && s.champion_decided_by === 'tiebreak' && s.final_pending === false, 'evento concluido, Eli campeón', s);
  ok((await E.groups())[0].status === 'resolved', 'grupo resuelto');
  const bm = await E.bracket((await E.groups())[0].id);
  ok(bm.length === 1 && bm[0].w === E.p[ELI], 'llave: ganó Eli');
  const after = await pairing();
  ok(after.tw === E.p[ELI] && after.sc === null && after.ow === before.pr.ow, 'pairing: desempate Eli, sin Súper Copa espuria, oficial intacto', after);
  const types = await q(`select match_type, tiebreak_round from public.matches where pairing_id = $1 and match_number > 100 order by match_number`, [E.pr(ELI, MAR)]);
  ok(types.filter((t) => t.match_type === 'tiebreak' && t.tiebreak_round === 1).length === 2 && !types.some((t) => t.match_type === 'revenge'), 'las dos partidas son de desempate', types);
  const ended = await one(`select event_ended_at = (select max(official_resolved_at) from public.pairings where event_id = $1) x from public.draft_events where id = $1`, [E.ev]);
  ok(ended.x === true, 'fecha de cierre = último cruce oficial resuelto');
  const pts = await q(`select user_id from public.v_participant_official_results where won and event_id = $1 and user_id = $2`, [E.ev, USERS[ELI]]).catch((e) => e.message);
  ok(Array.isArray(pts) && pts.length > 0, 'las vistas de resultados siguen consultables', pts);
  let again = null;
  try { await db.exec(script('2_correccion')); } catch (e) { again = e.message; await db.exec('rollback'); }
  ok(again !== null, 'correrlo dos veces falla sin cambiar nada', again);
  ok((await q(script('1_vista_previa'))).find((r) => r.campo === 'candidatos')?.antes === '0', 'la vista previa ya no encuentra candidatos');

  await db.exec(script('3_rollback_NO_CORRER'));
  ok(JSON.stringify(await data()) === JSON.stringify(dataBefore), 'rollback: partidas y datos asociados intactos');
  const back = { ev: await E.state(), pr: await pairing() };
  ok(JSON.stringify(back) === JSON.stringify(before), 'rollback deja el estado anterior', { before, back });
  ok((await one(`select match_type from public.matches where id = $1`, [rev1])).match_type === 'revenge', 'rollback: vuelven a ser venganzas');
}

if (fails) { console.log(`\n${fails} fallas`); process.exit(1); }
console.log('\nTodo OK');
