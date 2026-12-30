// 0191: bye común de Suizo (BO1/BO2/BO3) con contingencia y sin trabarse por el bye.
// Corre la cadena REAL de migraciones en PGlite.
// Uso:  cd supabase/tests && node swiss-bye.test.mjs            (con la 0191)
//       cd supabase/tests && node swiss-bye.test.mjs --before   (sin la 0191: muestra el bug de los byes repetidos)
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

const BEFORE = process.argv.includes('--before');
let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails += 1;
  console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
};
const info = (m) => console.log('INFO ' + m);
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NU = 12;
const USERS = Array.from({ length: NU }, (_, i) => uuid(i + 1));

async function setup() {
  db = await newDb();
  await db.exec(`
    create function extensions.gen_random_bytes(n integer) returns bytea language sql as $f$ select decode(substr(repeat(md5(random()::text), 4), 1, n * 2), 'hex') $f$;
    create function extensions.hmac(d text, k bytea, t text) returns bytea language sql immutable as $f$ select decode(md5(d || encode(k, 'hex')), 'hex') $f$;
    create function extensions.hmac(d text, k text, t text) returns bytea language sql immutable as $f$ select decode(md5(d || k), 'hex') $f$;
  `);
  for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && !(BEFORE && x.startsWith('0191')))) {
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
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: `J${i}` })]);
  }
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)`, [USERS[0]]);
}

let seq = 0;
/** Evento Suizo con n jugadores (p[0] tiene el menor id). rounds = swiss_rounds_manual. */
async function swissEvent(n, rounds, bo = 'bo1') {
  seq += 1;
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$1,$2) returning id`, [`sw-${seq}`, USERS[0]])).id;
  for (const u of USERS.slice(1)) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);
  const ev = (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, top_size, match_format, swiss_rounds_manual, status, is_official, draft_started_at, draft_ended_at)
     values ($1,'S',now(),$2,'swiss',4,$3,$4,'playing',true,now(),now()) returning id`,
    [ws, USERS[0], bo, rounds])).id;
  const p = [];
  for (let i = 0; i < n; i++) {
    p.push((await one(`insert into public.event_participants (id, event_id, user_id, role) values ($1,$2,$3,'player') returning id`,
      [uuid(seq * 1000 + i + 1), ev, USERS[i]])).id);
  }
  return { ev, p, bo };
}
const gen = (E, round) => db.query(E.bo === 'bo2' ? `select public.generate_swiss_bo2_round($1,$2)` : `select public.generate_swiss_round($1,$2)`, [E.ev, round]);

/** Juega todas las rondas: en cada cruce gana el de menor índice. Cada resultado dispara maybe_advance_swiss_round. */
async function playAll(E, rounds) {
  await gen(E, 1);
  for (let r = 1; r <= rounds; r++) {
    const prs = await q(`select id, participant_a_id a, participant_b_id b from public.pairings where event_id = $1 and swiss_round = $2 order by id`, [E.ev, r]);
    if (prs.length === 0) break;
    for (const pr of prs) {
      const w = E.p.indexOf(pr.a) < E.p.indexOf(pr.b) ? pr.a : pr.b;
      await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [pr.id, w]);
    }
  }
}
/** Byes por jugador: {ronda: índice del jugador} */
const byesByRound = async (E) => {
  const rows = await q(`select id, bye_rounds from public.event_participants where event_id = $1 and role = 'player'`, [E.ev]);
  const out = {};
  for (const r of rows) for (const rd of r.bye_rounds ?? []) out[rd] = E.p.indexOf(r.id);
  return out;
};
const repeatedPairs = async (E) => (await one(
  `select count(*)::int c from (select least(participant_a_id::text, participant_b_id::text) x, greatest(participant_a_id::text, participant_b_id::text) y
     from public.pairings where event_id = $1 and swiss_round is not null group by 1, 2 having count(*) > 1) t`, [E.ev])).c;
const byeCount = async (E) => (await q(`select coalesce(array_length(bye_rounds,1),0)::int c from public.event_participants where event_id = $1 and role = 'player'`, [E.ev])).map((r) => r.c);

await setup();

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 1. Reparto de byes: 5 jugadores, 3 y 4 rondas, BO1 / BO2 / BO3 ==');
for (const bo of ['bo1', 'bo2', 'bo3']) {
  for (const rounds of [3, 4]) {
    const E = await swissEvent(5, rounds, bo);
    await playAll(E, rounds);
    const b = await byesByRound(E);
    const counts = await byeCount(E);
    const maxC = Math.max(...counts);
    const played = (await one(`select max(current_swiss_round)::int r from public.draft_events where id = $1`, [E.ev])).r;
    info(`${bo} ${rounds} rondas -> byes por ronda: ${JSON.stringify(b)}; byes por jugador: ${JSON.stringify(counts)}; ronda actual ${played}`);
    if (BEFORE) continue;
    ok(played === rounds, `${bo}/${rounds} rondas: se generaron todas las rondas`, played);
    ok(maxC === 1, `${bo}/${rounds} rondas: nadie recibe un 2º bye (hay 5 jugadores y ${rounds} byes)`, counts);
    ok((await repeatedPairs(E)) === 0, `${bo}/${rounds} rondas: ningún cruce repetido`);
    ok(Object.keys(b).length === rounds, `${bo}/${rounds} rondas: hay un bye por ronda`, b);
  }
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 2. Ronda 1: desempate = sorteo estable por evento (md5 evento+participante) ==');
if (!BEFORE) {
  const E = await swissEvent(5, 3, 'bo1');
  await gen(E, 1);
  const b = await byesByRound(E);
  const expected = (await one(
    `select id from public.event_participants where event_id = $1 order by md5($1::text || id::text) limit 1`, [E.ev])).id;
  ok(E.p[b[1]] === expected, 'el bye de la ronda 1 es el de menor md5(evento || participante)', { b, expected });
  // Repetible: regenerar el mismo evento desde cero da el mismo bye.
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const F = await swissEvent(5, 3, 'bo1');
    await gen(F, 1);
    seen.add((await byesByRound(F))[1]);
  }
  ok(seen.size > 1, 'en 12 eventos distintos el bye de la ronda 1 NO le cae siempre al mismo jugador', [...seen]);
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 3. Contingencia: todos ya tuvieron un bye -> cae al que menos tuvo, no se traba ==');
if (!BEFORE) {
  const E = await swissEvent(5, 3, 'bo2');
  await db.query(`update public.event_participants set bye_rounds = '{9}' where event_id = $1`, [E.ev]);
  const err = await rejects(() => gen(E, 1));
  ok(err === null, 'generar la ronda con todos con 1 bye no lanza excepción', err);
  const c = await byeCount(E);
  ok(c.filter((x) => x === 2).length === 1 && c.filter((x) => x === 1).length === 4, 'exactamente uno pasa a 2 byes', c);
  // mezcla: dos con 1 bye, tres con 0 -> el bye va a uno de los que tienen 0
  const F = await swissEvent(5, 3, 'bo1');
  await db.query(`update public.event_participants set bye_rounds = '{9}' where id = any($1::uuid[])`, [[F.p[0], F.p[1]]]);
  await gen(F, 1);
  const fb = await byesByRound(F);
  ok(fb[1] >= 2, 'con dos que ya tuvieron bye, el bye va a uno de los que no tuvieron', fb);
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 4. Función pura swiss_pick_bye_and_pairing ==');
if (!BEFORE) {
  const [a, b, c, d] = [uuid(901), uuid(902), uuid(903), uuid(904)];
  const pick = async (players, cands, played) =>
    one(`select p_bye, p_pairs from public.swiss_pick_bye_and_pairing($1::uuid[], $2::uuid[], $3::uuid[])`, [players, cands, played]);

  let r = await pick([a, b, c, d], [d, c, b, a], []);
  ok(r.p_bye === null && r.p_pairs.length === 4, 'cantidad par: sin bye y con 2 cruces', r);

  r = await pick([a, b, c], [c, b, a], []);
  ok(r.p_bye === c && r.p_pairs.length === 2, 'impar sin restricciones: bye al primer candidato', r);

  // El primer candidato (c) deja a a-b ya jugados: no hay cruce posible -> pasa al siguiente (b), que deja a a-c libre.
  r = await pick([a, b, c], [c, b, a], [a, b]);
  ok(r.p_bye === b && r.p_pairs.includes(a) && r.p_pairs.includes(c), 'si el 1er candidato deja un resto imposible, prueba el siguiente', r);

  r = await pick([a, b, c], [c, b, a], [a, b, a, c, b, c]);
  ok(r.p_bye === null && r.p_pairs === null, 'si todos jugaron contra todos no existe emparejamiento (null/null)', r);

  r = await pick([], [], []);
  ok(r.p_bye === null && Array.isArray(r.p_pairs) && r.p_pairs.length === 0, 'sin jugadores: no hay nada que emparejar', r);

  r = await pick([a], [a], []);
  ok(r.p_bye === a && r.p_pairs.length === 0, 'un solo jugador: bye para él', r);
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 5. Sin combinación sin repetidos: el Suizo TERMINA con las rondas jugadas (no se traba) ==');
if (!BEFORE) {
  // 4 jugadores, 4 rondas pedidas (config imposible cargada directo, salteando la prevención): tras la ronda 3 jugaron todos contra todos.
  const E = await swissEvent(4, 4, 'bo1');
  await playAll(E, 4);
  const ev = await one(`select current_swiss_round r, swiss_rounds_manual m, swiss_rounds_total t, swiss_pairing_blocked_reason reason from public.draft_events where id = $1`, [E.ev]);
  ok(ev.r === 3 && ev.t === 3 && ev.m === null && ev.reason === null, 'queda en la ronda 3 y el torneo se acorta a 3 rondas, sin motivo de bloqueo', ev);
  const resolved = (await one(`select count(*)::int c from public.pairings where event_id = $1 and official_winner_participant_id is not null`, [E.ev])).c;
  ok(resolved === 6, 'los resultados de la ronda 3 se guardaron igual', resolved);
  ok((await repeatedPairs(E)) === 0, 'no se repitió ningún cruce');
  const err = await rejects(() => gen(E, 4));
  ok(err !== null && err.includes('No existe una combinación'), 'generar la ronda 4 directo sigue lanzando la excepción (SW001)', err);

  // BO2 y BO3 igual.
  for (const bo of ['bo2', 'bo3']) {
    const G = await swissEvent(4, 4, bo);
    await playAll(G, 4);
    const g = await one(`select current_swiss_round r, swiss_rounds_total t, swiss_rounds_manual m from public.draft_events where id = $1`, [G.ev]);
    ok(g.r === 3 && g.t === 3 && g.m === null, `${bo}: también termina en la ronda 3`, g);
  }

  // Caso dinámico real: arranca válido (6 jugadores, 4 rondas) y se van 3 después de la ronda 1: nunca queda trabado.
  const D = await swissEvent(6, 4, 'bo1');
  await gen(D, 1);
  for (const i of [3, 4, 5]) await db.query(`update public.event_participants set left_event_at = now() where id = $1`, [D.p[i]]);
  for (let r = 1; r <= 4; r++) {
    const prs = await q(`select id, participant_a_id a, participant_b_id b from public.pairings where event_id = $1 and swiss_round = $2 and official_winner_participant_id is null`, [D.ev, r]);
    for (const pr of prs) await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [pr.id, D.p.indexOf(pr.a) < D.p.indexOf(pr.b) ? pr.a : pr.b]);
  }
  const d = await one(`select current_swiss_round r, coalesce(swiss_rounds_manual, swiss_rounds_total) t, swiss_pairing_blocked_reason reason from public.draft_events where id = $1`, [D.ev]);
  info(`6 jugadores/4 rondas, se van 3: ronda actual ${d.r}, total ${d.t}`);
  ok(d.reason === null && d.r === d.t, 'con gente que se fue a mitad de evento el torneo cierra sin trabarse', d);
  ok((await repeatedPairs(D)) === 0, 'sin cruces repetidos');

  // Con byes de por medio nunca se traba mientras haya combinación posible: 7 jugadores, 5 rondas.
  const F = await swissEvent(7, 5, 'bo3');
  await playAll(F, 5);
  const fr = await one(`select current_swiss_round r, swiss_pairing_blocked_reason reason from public.draft_events where id = $1`, [F.ev]);
  info(`7 jugadores/5 rondas: ronda actual ${fr.r}, motivo ${fr.reason ?? 'ninguno'}, byes ${JSON.stringify(await byeCount(F))}`);
  ok(fr.r === 5 && fr.reason === null, '7 jugadores, 5 rondas: se arman todas las rondas sin trabarse', fr);
  ok(Math.max(...(await byeCount(F))) === 1, '7 jugadores, 5 rondas: nadie con 2 byes (hay 7 jugadores)', await byeCount(F));
  ok((await repeatedPairs(F)) === 0, '7 jugadores, 5 rondas: ningún cruce repetido');
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 6. Salidas: quien se fue no cuenta para el bye ni para el pool ==');
if (!BEFORE) {
  const E = await swissEvent(6, 4, 'bo1');
  await gen(E, 1);
  // se va uno antes de la ronda 2 -> quedan 5 activos (impar)
  await db.query(`update public.event_participants set left_event_at = now() where id = $1`, [E.p[5]]);
  const prs = await q(`select id, participant_a_id a, participant_b_id b from public.pairings where event_id = $1 and swiss_round = 1`, [E.ev]);
  for (const pr of prs) {
    const w = E.p.indexOf(pr.a) < E.p.indexOf(pr.b) ? pr.a : pr.b;
    await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [pr.id, w]);
  }
  const ev = await one(`select current_swiss_round r, swiss_pairing_blocked_reason reason from public.draft_events where id = $1`, [E.ev]);
  ok(ev.r === 2 && ev.reason === null, 'con un jugador que se fue, la ronda 2 se arma', ev);
  const b = await byesByRound(E);
  ok(b[2] !== undefined && b[2] !== 5, 'el bye de la ronda 2 no es para quien se fue', b);
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 7. Barrido con resultados pseudoaleatorios (semilla fija): segundos byes ==');
{
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const playRandom = async (E, rounds) => {
    await gen(E, 1);
    for (let r = 1; r <= rounds; r++) {
      const prs = await q(`select id, participant_a_id a, participant_b_id b from public.pairings where event_id = $1 and swiss_round = $2 order by id`, [E.ev, r]);
      if (prs.length === 0) break;
      for (const pr of prs) await db.query(`update public.pairings set official_winner_participant_id = $2 where id = $1`, [pr.id, rnd() < 0.5 ? pr.a : pr.b]);
    }
  };
  let withDouble = 0, blocked = 0, total = 0, repeated = 0;
  for (const [n, rounds] of [[5, 3], [5, 4], [7, 4], [7, 5], [9, 5]]) {
    for (const bo of ['bo1', 'bo3']) {
      for (let i = 0; i < 8; i++) {
        const E = await swissEvent(n, rounds, bo);
        await playRandom(E, rounds);
        const counts = await byeCount(E);
        const reason = (await one(`select swiss_pairing_blocked_reason r from public.draft_events where id = $1`, [E.ev])).r;
        total += 1;
        if (Math.max(...counts) > 1) withDouble += 1;
        if (reason) blocked += 1;
        if ((await repeatedPairs(E)) > 0) repeated += 1;
      }
    }
  }
  info(`${total} torneos: con 2º bye = ${withDouble}, rondas trabadas = ${blocked}, con cruces repetidos = ${repeated}`);
  if (!BEFORE) {
    ok(withDouble === 0, 'ningún torneo con 2º bye (7 y 9 jugadores tienen más jugadores que byes)', withDouble);
    ok(blocked === 0, 'ningún torneo se trabó', blocked);
    ok(repeated === 0, 'ningún cruce repetido', repeated);
  }
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 8. Escenario SQL para el SQL Editor (manual_ops/escenario_suizo_bye) ==');
if (!BEFORE) {
  const dir = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops', 'escenario_suizo_bye');
  const TO = '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc';
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,'to@x.com','{"display_name":"To"}')`, [TO]);
  for (let i = 1; i <= 8; i++) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`,
      [`a5e7a00${i}-0000-4000-8000-000000000000`, `p${i}@x.com`, JSON.stringify({ display_name: `Prueba ${i}` })]);
  }
  const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ('Grupo de prueba','grupo-de-prueba',$1) returning id`, [TO])).id;
  await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, TO]);
  // Como en el SQL Editor: sin usuario autenticado.
  await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false)`);
  const armar = fs.readFileSync(path.join(dir, 'armar_eventos_prueba.sql'), 'utf8');
  const borrar = fs.readFileSync(path.join(dir, 'borrar_eventos_prueba.sql'), 'utf8');
  const IDS = [1, 2, 3, 4].map((n) => `f1b7e000-0000-4000-8000-00000000000${n}`);
  const cnt = async () => (await one(`select count(*)::int c from public.draft_events where id = any($1::uuid[])`, [IDS])).c;

  let err = await rejects(() => db.exec(armar));
  ok(err === null, 'armar_eventos_prueba.sql corre sin errores', err);
  ok((await cnt()) === 4, 'quedan los 4 eventos');
  const rows = await q(`select id, current_swiss_round r, swiss_pairing_blocked_reason reason from public.draft_events where id = any($1::uuid[]) and status <> 'scheduled' order by id`, [IDS]);
  info(JSON.stringify(rows.map((x) => x.r)));
  ok(rows.length === 3 && rows[0].r === 1 && rows[1].r === 4 && rows[2].r === 2 && rows.every((x) => !x.reason), 'estado esperado de cada evento', rows);
  const ev5 = await one(`select status, swiss_rounds_manual r, (select count(*)::int from public.event_participants where event_id = $1 and role = 'player') n from public.draft_events where id = $1`, [IDS[3]]);
  ok(ev5.status === 'scheduled' && ev5.r === 4 && ev5.n === 4, 'evento 4: programado, 4 jugadores y 4 rondas (imposible)', ev5);
  const byes2 = await q(`select bye_rounds from public.event_participants where event_id = $1 and bye_rounds <> '{}'`, [IDS[1]]);
  ok(byes2.length === 4 && byes2.every((x) => x.bye_rounds.length === 1), 'evento 2: 4 byes en 4 jugadores distintos', byes2);

  err = await rejects(() => db.exec(armar));
  ok(err === null && (await cnt()) === 4, 're-correr armar es idempotente');
  err = await rejects(() => db.exec(borrar));
  ok(err === null && (await cnt()) === 0, 'borrar_eventos_prueba.sql deja todo limpio', err);
  err = await rejects(() => db.exec(armar));
  ok(err === null && (await cnt()) === 4, 'armar de nuevo después de borrar', err);
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 9. Entorno más parecido al SQL Editor real ==');
if (!BEFORE) {
  const dir = path.resolve(MIGRATIONS_DIR, '..', 'manual_ops', 'escenario_suizo_bye');
  const armar = fs.readFileSync(path.join(dir, 'armar_eventos_prueba.sql'), 'utf8');
  const borrar = fs.readFileSync(path.join(dir, 'borrar_eventos_prueba.sql'), 'utf8');
  const IDS = [1, 2, 3, 4].map((n) => `f1b7e000-0000-4000-8000-00000000000${n}`);
  const cnt = async () => (await one(`select count(*)::int c from public.draft_events where id = any($1::uuid[])`, [IDS])).c;
  await db.exec(borrar);

  // (a) Un texto pegado con otra normalización Unicode (NFD: "ó" = "o" + tilde suelta) o con CRLF y BOM tiene que correr igual.
  for (const [label, txt] of [
    ['NFD', armar.normalize('NFD')],
    ['CRLF + BOM', '\uFEFF' + armar.replace(/\n/g, '\r\n')],
  ]) {
    const e = await rejects(() => db.exec(txt.replace(/^\uFEFF/, '')));
    ok(e === null && (await cnt()) === 4, `el escenario pegado con ${label} corre sin errores`, e);
    await db.exec(borrar);
  }

  // (b) El script no compara textos de mensajes (frágil ante otra normalización Unicode).
  ok(!/v_reason[^;]*like/.test(armar), 'el escenario no compara el texto de ningún mensaje');
  ok(!/ronda trabada/i.test(armar), 'ya no arma el evento de ronda trabada');

  // (c) Como el rol postgres de Supabase: NO superusuario, con BYPASSRLS y miembro de anon/authenticated/service_role.
  await db.exec(`
    create role editor_sim nologin bypassrls;
    grant anon, authenticated, service_role to editor_sim;
    grant usage on schema public, auth, extensions to editor_sim;
    grant all on all tables in schema public to editor_sim;
    grant all on all sequences in schema public to editor_sim;
    grant execute on all functions in schema public to editor_sim;
    grant select on auth.users to editor_sim;
  `);
  await db.exec('set role editor_sim');
  const who = await one(`select current_user u, (select rolsuper from pg_roles where rolname = current_user) su, auth.uid() uid`);
  ok(who.u === 'editor_sim' && who.su === false && who.uid === null, 'sesión sin superusuario y sin auth.uid() (como el SQL Editor)', who);
  const e3 = await rejects(() => db.exec(armar));
  ok(e3 === null && (await cnt()) === 4, 'el escenario corre con un rol no superusuario', e3);
  const e4 = await rejects(() => db.exec(armar));
  ok(e4 === null && (await cnt()) === 4, 'y re-correrlo (idempotente) también', e4);
  const e5 = await rejects(() => db.exec(borrar));
  ok(e5 === null && (await cnt()) === 0, 'y el borrar también', e5);
  await db.exec('reset role');
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 10. Guardar resultado y avanzar ronda como usuario común (rol authenticated, sin superusuario) ==');
{
  const E = await swissEvent(6, 3);
  await gen(E, 1);
  await db.exec(`
    create role app_user nologin;
    grant authenticated to app_user;
    grant usage on schema public, auth, extensions to app_user;
    grant all on all tables in schema public to app_user;
    grant all on all sequences in schema public to app_user;
  `);
  const prs = (await db.query(`select p.id, p.participant_a_id a, ea.user_id ua from public.pairings p join public.event_participants ea on ea.id = p.participant_a_id where p.event_id = $1 and p.swiss_round = 1`, [E.ev])).rows;
  for (const pr of prs) pr.m = (await one(`insert into public.matches (pairing_id, match_number, match_type, status, started_at) values ($1, 1, 'draft', 'in_progress', now()) returning id`, [pr.id])).id;
  await db.exec('set role app_user');
  const who = await one(`select current_user u, (select rolsuper from pg_roles where rolname = current_user) su`);
  ok(who.u === 'app_user' && who.su === false, 'sesión como usuario común', who);
  let err = null;
  try {
    for (const pr of prs) {
      await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [pr.ua]);
      await db.query(`update public.matches set status = 'completed', winner_participant_id = $2, ended_at = now() where id = $1`, [pr.m, pr.a]);
    }
  } catch (e) { err = e.message; await db.exec('rollback').catch(() => {}); }
  ok(err === null, 'guardar un resultado en un Suizo en playing no da "permission denied"', err);
  await db.exec('reset role');
  if (err === null) {
    const cur = (await one(`select current_swiss_round r from public.draft_events where id = $1`, [E.ev])).r;
    ok(cur === 2, 'y la ronda 2 se armó sola', [cur, (await one(`select swiss_pairing_blocked_reason r from public.draft_events where id = $1`, [E.ev])).r]);
    const left = (await one(`select count(*)::int c from public.pairings where event_id = $1 and swiss_round = 1`, [E.ev])).c;
    ok(left === 3, 'con los 3 cruces de la ronda 1 guardados', left);
  }
}

// ---------------------------------------------------------------------------------------------------------
console.log('\n== 11. Prevención al arrancar: rondas pedidas vs inscriptos ==');
{
  async function sched(n, rounds) {
    const E = await swissEvent(n, rounds);
    await db.query(`update public.draft_events set status = 'scheduled', draft_started_at = null, draft_ended_at = null where id = $1`, [E.ev]);
    return E;
  }
  const tryStart = async (E) => rejects(() => db.query(`update public.draft_events set status = 'drafting', draft_started_at = now() where id = $1`, [E.ev]));
  const e1 = await tryStart(await sched(4, 4));
  ok(e1 && /como mucho 3 rondas/.test(e1), '4 jugadores y 4 rondas: se frena al arrancar', e1);
  const e2 = await tryStart(await sched(4, 3));
  ok(e2 === null, '4 jugadores y 3 rondas: arranca', e2);
  const e3 = await tryStart(await sched(5, 4));
  ok(e3 === null, '5 jugadores y 4 rondas: arranca', e3);
  const e4 = await tryStart(await sched(5, 5));
  ok(e4 && /como mucho 4 rondas/.test(e4), '5 jugadores y 5 rondas: se frena', e4);
}

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLA(S)`);
process.exit(fails === 0 ? 0 : 1);
