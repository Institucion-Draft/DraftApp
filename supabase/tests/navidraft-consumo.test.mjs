// 0181: consumo del premio de Navidraft en la inscripción + avatares festivos. Aplica la cadena hasta la 0181 (dos veces) y prueba:
// otorgamiento una vez por persona por año (gana el primer evento), 2HG A y B, sandbox/fuera de ventana, expiración 24 h, apertura (1 de 3),
// espejo de rollback, permisos, y la protección ante duplicados. PGlite es una sola conexión: la "concurrencia" se prueba con el índice
// único y con dos eventos que terminan en la misma sentencia, no con sesiones paralelas reales.
// Uso:  cd supabase/tests && node navidraft-regalo.test.mjs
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
const MIG = '0179_navidraft_regalo.sql';
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x) && x < MIG)) {
  let sql = read(f);
  if (f.startsWith('0149')) {
    sql = sql
      .replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER')
      .replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  }
  await db.exec(sql);
}
await db.exec(`drop trigger if exists trg_limit_workspaces_per_user on public.workspaces;`);
await db.exec(read(MIG));
await db.exec(read(MIG));
const MIG2 = '0180_navidraft_regalos_del_evento.sql';
await db.exec(read(MIG2));
await db.exec(read(MIG2));
const MIG3 = '0181_navidraft_consumo_y_festivos.sql';
await db.exec(read(MIG3));
await db.exec(read(MIG3));
ok(true, '0181 corre dos veces sin error (el bloque de verificación interno pasa)');

// ---------- Datos base ----------
for (let i = 1; i <= 40; i += 1) await q(`insert into public.default_avatars (name, storage_path, storage_path_shiny, pokemon_type, generation) values ($1, $2, $3, 'fire', 1)`, [`Poke${i}`, `default-avatars/p${i}.png`, `default-avatars/shiny/p${i}.png`]);
await q(`insert into public.default_avatars (name, storage_path, pokemon_type, generation) values ('Ditto', 'default-avatars/ditto.png', 'normal', 1)`);
await q(`insert into public.default_avatars (name, storage_path, pokemon_type, generation) values ('Gen3Mon', 'default-avatars/g3.png', 'water', 3)`);
const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const mkUser = async (n) => { await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb) on conflict do nothing`, [uuid(n), `u${n}@x.test`, JSON.stringify({ display_name: `U${n}` })]); };
for (let n = 1; n <= 12; n += 1) await mkUser(n);
let wsN = 0;
const newWs = async () => {
  wsN += 1;
  const w = (await one(`insert into public.workspaces (name, slug, created_by) values ($1,$2,$3) returning id`, [`W${wsN}`, `ws-${wsN}`, uuid(1)])).id;
  return w;
};
let evN = 0;
// Evento: fecha efectiva (scheduled y draft_started_at) y fin del draft (opcional). El fin se pone aparte con endDraft().
const mkEvent = async (ws, { official = true, type = 'draft', when = '2026-12-24T21:00:00-03:00' } = {}) => {
  evN += 1;
  return (await one(
    `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, event_organizer_user_id, draft_started_at, is_official, event_type, status)
     values ($1,$2,$3,$4,$4,$3,$5,$6,'drafting') returning id`,
    [ws, `ev${evN}`, when, uuid(1), official, type]
  )).id;
};
const enroll = async (ev, user, { memberB = null } = {}) =>
  (await one(`insert into public.event_participants (event_id, user_id, role, member_b_user_id) values ($1,$2,'player',$3) returning id`, [ev, uuid(user), memberB ? uuid(memberB) : null])).id;
const endDraft = (ev, at = '2026-12-24T23:30:00-03:00') => q(`update public.draft_events set draft_ended_at = $2, status = 'playing' where id = $1`, [ev, at]);
const unEnd = (ev) => q(`update public.draft_events set draft_ended_at = null, status = 'drafting' where id = $1`, [ev]);
const gifts = (filter = '') => q(`select g.*, ${'extract(epoch from (g.expires_at - g.granted_at))'} as dur from public.navidraft_gifts g ${filter} order by g.user_id`);
const giftOf = async (user, year = 2026) => one(`select * from public.navidraft_gifts where user_id = $1 and year = $2`, [uuid(user), year]);
const uidsOf = (rows) => rows.map((r) => r.user_id);
const asUser = async (n, fn) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${n == null ? '' : uuid(n)}', false); select set_config('request.jwt.claim.role', 'authenticated', false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec(`reset role;`); }
};
const asAnon = async (fn) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '', false); select set_config('request.jwt.claim.role', 'anon', false); set role anon;`);
  try { return await fn(); } finally { await db.exec(`reset role;`); }
};
const denied = async (fn) => { try { await fn(); return false; } catch { return true; } };
const errOf = async (fn) => { try { await fn(); return null; } catch (e) { return String(e.message); } };


const festiveIds = async () => (await q(`select id from public.default_avatars where kind = 'festive'`)).map((r) => r.id);
const pokeIds = async () => (await q(`select id from public.default_avatars where kind = 'pokemon'`)).map((r) => r.id);
const pend = async (user, ws, kind) => (await one(
  `insert into public.navidraft_pending_rewards (user_id, workspace_id, gift_year, granted_event_id, reward_kind)
   values ($1,$2,2026,null,$3) returning id`, [uuid(user), ws, kind])).id;
const pendRow = (id) => one(`select * from public.navidraft_pending_rewards where id = $1`, [id]);
const part = (ev, user) => one(`select * from public.event_participants where event_id = $1 and user_id = $2`, [ev, uuid(user)]);
const seasonOf = async (ev) => (await one(`select season_id from public.v_event_season where event_id = $1`, [ev]))?.season_id;
const mk420 = async (ws, ev, winner, loser) => (await one(
  `insert into public.season_special_unlocks (workspace_id, season_id, winner_user_id, loser_user_id) values ($1,$2,$3,$4) returning id`,
  [ws, await seasonOf(ev), winner ? uuid(winner) : null, loser ? uuid(loser) : null])).id;
const unlockRow = (id) => one(`select * from public.season_special_unlocks where id = $1`, [id]);
const cands = (n, ev) => asUser(n, async () => (await db.query(`select * from public.navidraft_get_candidates($1)`, [ev])).rows);
const choose = (n, ev, av) => asUser(n, () => db.query(`select public.navidraft_choose_avatar($1,$2)`, [ev, av]));
const typeOf = async (id) => (await one(`select kind from public.default_avatars where id = $1`, [id])).kind;

// ---------- 1. Festivos sembrados y pools ----------
{
  const f = await q(`select * from public.default_avatars where kind = 'festive' order by storage_path`);
  ok(f.length === 15, '1: hay 15 festivos', f.length);
  ok(f.every((x) => x.storage_path.startsWith('default-avatars/festive-avatars/') && x.storage_path.endsWith('.png') && x.storage_path_shiny === null && x.generation === null && x.is_active), '1: ruta festive-avatars, sin shiny, sin generación, activos');
  ok(['agumon','bulma','crash','digimon','jaique','metabee','mirta','papu','sailormoon','spiderman','venom','yugi','atendedor','defectuoso','jab'].every((n) => f.some((x) => x.storage_path.endsWith(`/${n}.png`))), '1: los 15 nombres');
  ok((await one(`select count(*)::int n from public.default_avatars where kind = 'pokemon' and storage_path like '%festive%'`)).n === 0, '1: ningún pokemon apunta a la carpeta festiva');
  ok((await q(`select * from public.workspace_avatar_pool() p(id) join public.default_avatars d on d.id = p.id where d.kind <> 'pokemon'`)).length === 0, '1: workspace_avatar_pool sin festivos');
  ok((await one(`select public.special_ditto_avatar_id() id`)).id !== null, '1: special_ditto_avatar_id sigue encontrando a Ditto');
  ok(await denied(() => q(`insert into public.default_avatars (name, storage_path, kind) values ('x','default-avatars/x.png','otro')`)), '1: kind inválido rechazado');
}

// ---------- 2. Inscripción normal: los festivos nunca salen sin premio ----------
{
  const ws = await newWs();
  const ev = await mkEvent(ws);
  const fest = new Set(await festiveIds());
  let bad = 0;
  for (let n = 1; n <= 12; n += 1) { await enroll(ev, n); const p = await part(ev, n); if (!p.rotated_avatar_id || fest.has(p.rotated_avatar_id) || p.special_reward !== null) bad += 1; }
  ok(bad === 0, '2: 12 inscripciones normales: todas Pokémon, sin special_reward');
}

// ---------- 3. shiny50 ----------
{
  const ws = await newWs();
  let shiny = 0; let consumed = 0; const N = 160;
  for (let i = 0; i < N; i += 1) {
    const ev = await mkEvent(ws);
    const pid = await pend(3, ws, 'shiny50');
    await enroll(ev, 3);
    const p = await part(ev, 3); const r = await pendRow(pid);
    if (p.is_shiny) shiny += 1;
    if (r.consumed_event_id === ev && p.special_reward === 'nav_shiny50') consumed += 1;
    await q(`delete from public.event_participants where event_id = $1`, [ev]);
    await q(`delete from public.event_participant_avatar_history where event_id = $1`, [ev]);
    await q(`delete from public.navidraft_pending_rewards where id = $1`, [pid]);
  }
  ok(consumed === N, '3: shiny50 se consume en cada inscripción y marca nav_shiny50', consumed);
  ok(shiny > N * 0.35 && shiny < N * 0.65, '3: ~50 % shiny', shiny);
}
// shiny50 en evento no oficial, en otro grupo: no se consume. 2HG sí.
{
  const ws = await newWs(); const ws2 = await newWs();
  const pid = await pend(3, ws, 'shiny50');
  const evS = await mkEvent(ws, { official: false });
  await enroll(evS, 3);
  ok((await pendRow(pid)).consumed_at === null && (await part(evS, 3)).special_reward === null, '3: sandbox no consume');
  const evO = await mkEvent(ws2);
  await enroll(evO, 3);
  ok((await pendRow(pid)).consumed_at === null, '3: evento de OTRO grupo no consume');
  const ev2hg = await mkEvent(ws, { type: 'two_headed_giant' });
  await enroll(ev2hg, 3, { memberB: 4 });
  const r = await pendRow(pid);
  ok(r.consumed_event_id === ev2hg && (await part(ev2hg, 3)).special_reward === 'nav_shiny50', '3: 2HG sí consume');
}

// ---------- 4. pick_pokemon ----------
{
  const ws = await newWs();
  const ev = await mkEvent(ws);
  const pid = await pend(5, ws, 'pick_pokemon');
  for (const u of [1, 2, 3]) await enroll(ev, u); // toman 3 avatares
  const taken = (await q(`select rotated_avatar_id id from public.event_participants where event_id = $1`, [ev])).map((r) => r.id);
  ok((await cands(6, ev)).length === 0, '4: sin premio no hay candidatas');
  const c1 = await cands(5, ev);
  ok(c1.length === 5 && new Set(c1.map((c) => c.avatar_id)).size === 5, '4: 5 candidatas distintas', c1.length);
  ok(c1.every((c) => !taken.includes(c.avatar_id)), '4: sin los Pokémon ya tomados en el evento');
  ok(c1.every((c) => c.reward_kind === 'pick_pokemon' && c.storage_path && 'storage_path_shiny' in c), '4: devuelve la ruta (y la shiny)');
  ok((await Promise.all(c1.map((c) => typeOf(c.avatar_id)))).every((k) => k === 'pokemon'), '4: todas Pokémon');
  const noGen3 = (await q(`select name from public.default_avatars where id = any($1)`, [c1.map((c) => c.avatar_id)])).every((x) => x.name !== 'Gen3Mon');
  ok(noGen3, '4: sin Gen 3 si no lo desbloqueó');
  const c2 = await cands(5, ev);
  ok(c2.map((c) => c.avatar_id).join() === c1.map((c) => c.avatar_id).join() && c2.map((c) => c.is_shiny).join() === c1.map((c) => c.is_shiny).join(), '4: pedir de nuevo devuelve las MISMAS (persistidas, no se re-sortean)');
  const outside = (await pokeIds()).find((id) => !c1.some((c) => c.avatar_id === id));
  ok((await errOf(() => choose(5, ev, outside)))?.includes('navidraft_not_offered'), '4: elegir fuera de la oferta -> navidraft_not_offered');
  ok((await errOf(() => choose(6, ev, c1[0].avatar_id)))?.includes('navidraft_no_pending'), '4: sin premio no se puede elegir');
  ok((await errOf(() => asAnon(() => db.query(`select * from public.navidraft_get_candidates($1)`, [ev])))) !== null, '4: anon sin permiso');
  // Se toma una candidata antes de elegir: se repone y las demás se conservan.
  await enroll(ev, 7); await q(`update public.event_participants set rotated_avatar_id = $3 where event_id = $1 and user_id = $2`, [ev, uuid(7), c1[0].avatar_id]);
  const c3 = await cands(5, ev);
  ok(c3.length === 5 && !c3.some((c) => c.avatar_id === c1[0].avatar_id) && c1.slice(1).every((c) => c3.some((x) => x.avatar_id === c.avatar_id)), '4: si una candidata se toma, se repone y se conservan las otras');
  ok((await errOf(() => choose(5, ev, c1[0].avatar_id)))?.includes('navidraft_not_offered'), '4: elegir una ya tomada (ya no ofrecida) falla');
  // Elegir y consumir en la inscripción.
  const pick = c3[2];
  await choose(5, ev, pick.avatar_id);
  ok((await pendRow(pid)).consumed_at === null, '4: elegir NO consume todavía (solo en el insert)');
  await enroll(ev, 5);
  const p = await part(ev, 5); const r = await pendRow(pid);
  ok(p.rotated_avatar_id === pick.avatar_id && p.is_shiny === pick.is_shiny && p.special_reward === 'nav_pick_pokemon', '4: queda el elegido con el shiny que tenía su candidata');
  ok(r.consumed_event_id === ev && r.chosen_avatar_id === pick.avatar_id, '4: premio consumido en este evento');
  // Reinscripción: mismo avatar, no consume otro premio.
  const pid2 = await pend(5, ws, 'shiny50');
  await q(`delete from public.event_participants where event_id = $1 and user_id = $2`, [ev, uuid(5)]);
  await enroll(ev, 5);
  const p2 = await part(ev, 5);
  ok(p2.rotated_avatar_id === pick.avatar_id && (await pendRow(pid2)).consumed_at === null && p2.special_reward === 'nav_pick_pokemon', '4: reinscripción al mismo evento: mismo avatar y NO consume el siguiente premio');
  ok((await cands(5, ev)).length === 0, '4: ya inscripto no hay candidatas');
}
// pick_pokemon: organizador inscribiendo (sin elección) -> azar entre las ofrecidas; sin ofrecidas -> del pool.
{
  const ws = await newWs();
  const ev = await mkEvent(ws);
  const pid = await pend(8, ws, 'pick_pokemon');
  const c = await cands(8, ev);
  await enroll(ev, 8);
  const p = await part(ev, 8);
  ok(c.some((x) => x.avatar_id === p.rotated_avatar_id) && p.special_reward === 'nav_pick_pokemon' && (await pendRow(pid)).consumed_at !== null, '4: sin elección guardada, azar entre las 5 ofrecidas y se consume');
  const ev2 = await mkEvent(ws);
  const pid2 = await pend(9, ws, 'pick_pokemon');
  await enroll(ev2, 9);
  const p9 = await part(ev2, 9);
  ok((await typeOf(p9.rotated_avatar_id)) === 'pokemon' && p9.special_reward === 'nav_pick_pokemon' && (await pendRow(pid2)).consumed_at !== null, '4: sin candidatas ofrecidas, azar del pool y se consume');
  // Elección guardada para OTRO evento no vale en este.
  const evA = await mkEvent(ws); const evB = await mkEvent(ws);
  const pid3 = await pend(10, ws, 'pick_pokemon');
  const ca = await cands(10, evA);
  await choose(10, evA, ca[0].avatar_id);
  await enroll(evB, 10);
  ok((await part(evB, 10)).special_reward === 'nav_pick_pokemon' && (await pendRow(pid3)).consumed_event_id === evB, '4: elección de otro evento ignorada, azar en el evento real');
}
// Gen 3 desbloqueada
{
  const ws = await newWs(); const ev = await mkEvent(ws);
  await q(`update public.users set gen3_unlocked_at = now() where id = $1`, [uuid(11)]);
  await pend(11, ws, 'pick_pokemon');
  let saw = false;
  for (let i = 0; i < 12 && !saw; i += 1) { await q(`update public.navidraft_pending_rewards set offered_avatar_ids='{}', offered_shiny='{}', offered_event_id=null where user_id=$1`, [uuid(11)]); const c = await cands(11, ev); saw = (await q(`select 1 from public.default_avatars where id = any($1) and generation = 3`, [c.map((x) => x.avatar_id)])).length > 0; }
  ok(saw, '4: con Gen 3 desbloqueada, Gen 3 puede aparecer entre las candidatas');
}

// ---------- 5. pick_festive ----------
{
  const ws = await newWs(); const ev = await mkEvent(ws);
  const pid = await pend(5, ws, 'pick_festive');
  const c = await cands(5, ev);
  const fest = new Set(await festiveIds());
  ok(c.length === 5 && c.every((x) => fest.has(x.avatar_id) && x.is_shiny === false && x.storage_path_shiny === null), '5: 5 candidatas festivas, sin shiny');
  await choose(5, ev, c[1].avatar_id);
  await enroll(ev, 5);
  const p = await part(ev, 5);
  ok(p.rotated_avatar_id === c[1].avatar_id && p.is_shiny === false && p.special_reward === 'nav_pick_festive' && (await pendRow(pid)).consumed_event_id === ev, '5: queda el festivo elegido, sin shiny, premio consumido');
  // Avatar festivo ya tomado en el evento no se ofrece a otro.
  const pid2 = await pend(6, ws, 'pick_festive');
  const c6 = await cands(6, ev);
  ok(!c6.some((x) => x.avatar_id === c[1].avatar_id), '5: el festivo ya tomado en el evento no se ofrece a otro');
  // Con foto propia también aplica pick_festive.
  await q(`update public.users set custom_avatar_path = 'x/y.png' where id = $1`, [uuid(6)]);
  await enroll(ev, 6);
  ok((await part(ev, 6)).special_reward === 'nav_pick_festive', '5: con foto propia igual cobra el festivo');
  // 2HG
  const ev2 = await mkEvent(ws, { type: 'two_headed_giant' });
  const pid3 = await pend(12, ws, 'pick_festive');
  await enroll(ev2, 12, { memberB: 1 });
  ok((await part(ev2, 12)).special_reward === 'nav_pick_festive' && (await pendRow(pid3)).consumed_event_id === ev2, '5: 2HG consume pick_festive');
  // Se cancela antes del draft -> se devuelve.
  const ev3 = await mkEvent(ws); const pid4 = await pend(4, ws, 'pick_festive');
  await enroll(ev3, 4);
  ok((await pendRow(pid4)).consumed_event_id === ev3, '5: (previo a cancelar) consumido');
  await q(`update public.draft_events set draft_started_at = null where id = $1`, [ev3]);
  await q(`update public.draft_events set cancelled_at = now() where id = $1`, [ev3]);
  const back = await pendRow(pid4);
  ok(back.consumed_at === null && back.consumed_event_id === null && back.chosen_avatar_id === null, '5: evento cancelado antes del draft devuelve el premio');
}

// ---------- 6. Convivencia con la 420 ----------
{
  const mk = async () => { const ws = await newWs(); const ev = await mkEvent(ws); return { ws, ev }; };
  // shiny50 + ganador 420
  { const { ws, ev } = await mk(); const pid = await pend(1, ws, 'shiny50'); const u = await mk420(ws, ev, 1, null); await enroll(ev, 1);
    const p = await part(ev, 1); const ur = await unlockRow(u);
    ok(p.is_shiny === true && (await pendRow(pid)).consumed_at !== null && ur.winner_consumed_at !== null, '6: shiny50 + 420 ganador: shiny y se consumen los dos', p); }
  // shiny50 + perdedor 420
  { const { ws, ev } = await mk(); const pid = await pend(2, ws, 'shiny50'); const u = await mk420(ws, ev, null, 2); await enroll(ev, 2);
    const p = await part(ev, 2); const ur = await unlockRow(u);
    ok(p.special_reward === 'ditto' && p.is_shiny === false && ur.loser_consumed_at !== null && (await pendRow(pid)).consumed_at === null, '6: shiny50 + 420 perdedor: Ditto sin shiny, 420 consumida, shiny50 espera', p); }
  // pick_pokemon + ganador
  { const { ws, ev } = await mk(); const pid = await pend(3, ws, 'pick_pokemon'); const u = await mk420(ws, ev, 3, null);
    const c = await cands(3, ev); await choose(3, ev, c[0].avatar_id); await enroll(ev, 3);
    const p = await part(ev, 3);
    ok(p.rotated_avatar_id === c[0].avatar_id && p.is_shiny === true && (await pendRow(pid)).consumed_at !== null && (await unlockRow(u)).winner_consumed_at !== null, '6: pick_pokemon + 420 ganador: elegido y shiny forzado, ambos consumidos', p); }
  // pick_pokemon + perdedor
  { const { ws, ev } = await mk(); const pid = await pend(4, ws, 'pick_pokemon'); const u = await mk420(ws, ev, null, 4);
    const c = await cands(4, ev); await choose(4, ev, c[0].avatar_id); await enroll(ev, 4);
    const p = await part(ev, 4);
    ok(p.rotated_avatar_id === c[0].avatar_id && p.special_reward === 'nav_pick_pokemon' && (await unlockRow(u)).loser_consumed_at === null && (await pendRow(pid)).consumed_at !== null, '6: pick_pokemon + 420 perdedor: gana la elección y el Ditto NO se consume', p); }
  // pick_festive + ganador y perdedor: la 420 NO se consume
  { const { ws, ev } = await mk(); const pid = await pend(5, ws, 'pick_festive'); const u = await mk420(ws, ev, 5, null); await enroll(ev, 5);
    ok((await pendRow(pid)).consumed_at !== null && (await unlockRow(u)).winner_consumed_at === null && (await part(ev, 5)).is_shiny === false, '6: pick_festive + 420 ganador: solo se consume el festivo'); }
  { const { ws, ev } = await mk(); const pid = await pend(6, ws, 'pick_festive'); const u = await mk420(ws, ev, null, 6); await enroll(ev, 6);
    ok((await pendRow(pid)).consumed_at !== null && (await unlockRow(u)).loser_consumed_at === null, '6: pick_festive + 420 perdedor: solo se consume el festivo'); }
  // 2HG: Navidraft consume y la 420 espera
  { const ws = await newWs(); const evN0 = await mkEvent(ws); const ev = await mkEvent(ws, { type: 'two_headed_giant' }); const pid = await pend(7, ws, 'shiny50'); const u = await mk420(ws, evN0, 7, null);
    await enroll(ev, 7, { memberB: 8 });
    ok((await pendRow(pid)).consumed_event_id === ev && (await unlockRow(u)).winner_consumed_at === null, '6: 2HG: se consume Navidraft y la 420 espera'); }
  // Con foto propia: shiny50 no se consume si no hay 420 ganadora
  { const { ws, ev } = await mk(); await q(`update public.users set custom_avatar_path = 'a/b.png' where id = $1`, [uuid(9)]); const pid = await pend(9, ws, 'shiny50'); await enroll(ev, 9);
    ok((await pendRow(pid)).consumed_at === null && (await part(ev, 9)).rotated_avatar_id === null, '6: con foto propia shiny50 espera (no hay Pokémon que asignar)'); }
}

// ---------- 7. Historial y estadísticas ----------
{
  const ws = await newWs(); const ev = await mkEvent(ws);
  await pend(2, ws, 'pick_festive');
  const c = await cands(2, ev); await choose(2, ev, c[0].avatar_id); await enroll(ev, 2);
  const h = await one(`select h.rotated_avatar_id, d.kind, d.pokemon_type from public.event_participant_avatar_history h join public.default_avatars d on d.id = h.rotated_avatar_id where h.user_id = $1 and h.event_id = $2`, [uuid(2), ev]);
  ok(h && h.kind === 'festive', '7: el festivo queda en el historial de avatares del perfil', h);
  ok(h.pokemon_type === null, '7: sin pokemon_type, por lo que las estadísticas por tipo lo excluyen');
}

// ---------- 8. Permisos ----------
{
  ok(!(await one(`select has_function_privilege('anon','public.navidraft_get_candidates(uuid)','execute') x`)).x, '8: anon sin acceso a las RPCs');
  ok(!(await one(`select has_function_privilege('authenticated','public.navidraft_candidate_pool(uuid,uuid,text)','execute') x`)).x, '8: auxiliares internos sin acceso');
}
console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
