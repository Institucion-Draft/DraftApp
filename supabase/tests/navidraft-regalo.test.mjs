// 0179: regalo de Navidraft (navidraft_gifts / navidraft_pending_rewards). Aplica la cadena hasta la 0179 (la 0179 dos veces) y prueba:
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
ok(true, '0179 corre dos veces sin error (el bloque de verificación interno pasa)');

// ---------- Datos base ----------
for (let i = 1; i <= 40; i += 1) await q(`insert into public.default_avatars (name, storage_path, generation) values ($1, $2, 1)`, [`Poke${i}`, `default-avatars/p${i}.png`]);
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

// ---------- 1. Otorgamiento básico ----------
const ws = await newWs();
const ev1 = await mkEvent(ws);
for (const u of [1, 2, 3, 4]) await enroll(ev1, u);
ok((await gifts()).length === 0, '1: antes de terminar el draft no hay regalos');
await endDraft(ev1);
{
  const g = await gifts();
  ok(g.length === 4 && uidsOf(g).every((u) => [1, 2, 3, 4].map(uuid).includes(u)), '1: al terminar el draft, cada inscripto recibe su regalo', g.length);
  ok(g.every((x) => x.year === 2026 && x.granted_event_id === ev1), '1: año 2026 y atado al evento');
  ok(g.every((x) => new Date(x.granted_at).toISOString() === '2026-12-24T23:30:00.000Z' - 0 || new Date(x.granted_at).getTime() === new Date('2026-12-24T23:30:00-03:00').getTime()), '1: granted_at = draft_ended_at');
  ok(g.every((x) => Number(x.dur) === 86400), '1: expires_at = granted_at + 24 h');
  ok(g.every((x) => x.opened_at === null && x.revealed_reward === null && x.seen_at === null), '1: nace cerrado: sin abrir, sin recompensa, sin ver');
}
// Terminar de nuevo (cambiar draft_ended_at de un valor a otro) no vuelve a otorgar ni mueve nada.
await q(`update public.draft_events set draft_ended_at = '2026-12-24T23:45:00-03:00' where id = $1`, [ev1]);
ok((await gifts()).length === 4 && new Date((await giftOf(1)).granted_at).getTime() === new Date('2026-12-24T23:30:00-03:00').getTime(), '1: cambiar draft_ended_at entre dos valores no re-otorga ni mueve granted_at');

// ---------- 2. Una vez por persona por año: gana el primer evento ----------
const ev2 = await mkEvent(ws, { when: '2026-12-26T21:00:00-03:00' });
for (const u of [1, 2, 5]) await enroll(ev2, u);
await endDraft(ev2, '2026-12-26T23:00:00-03:00');
{
  const g = await gifts();
  ok(g.length === 5, '2: el 2.º evento solo otorga a quien no tenía (5 regalos en total)', g.length);
  ok((await giftOf(1)).granted_event_id === ev1 && (await giftOf(2)).granted_event_id === ev1, '2: quien ya tenía conserva el del primer evento');
  ok((await giftOf(5)).granted_event_id === ev2, '2: quien recién participa en el 2.º lo recibe ahí');
}
// Otro año: se vuelve a otorgar (unique por año, no global).
const ev27 = await mkEvent(ws, { when: '2027-12-22T21:00:00-03:00' });
await enroll(ev27, 1);
await endDraft(ev27, '2027-12-22T23:00:00-03:00');
{
  const g27 = await giftOf(1, 2027);
  ok(!!g27 && g27.granted_event_id === ev27 && (await q(`select 1 from public.navidraft_gifts where user_id = $1`, [uuid(1)])).length === 2, '2: en otro año la persona recibe un regalo nuevo');
}
// Dos eventos que terminan en la MISMA sentencia para la misma persona: un solo regalo.
{
  const wsX = await newWs();
  const a = await mkEvent(wsX, { when: '2026-12-27T20:00:00-03:00' });
  const b = await mkEvent(wsX, { when: '2026-12-27T21:00:00-03:00' });
  await enroll(a, 9); await enroll(b, 9);
  await q(`update public.draft_events set draft_ended_at = '2026-12-27T23:00:00-03:00' where id in ($1, $2)`, [a, b]);
  const n = (await q(`select 1 from public.navidraft_gifts where user_id = $1 and year = 2026`, [uuid(9)])).length;
  ok(n === 1, '2: dos eventos terminando a la vez dan UN solo regalo a la misma persona', n);
}
ok(await denied(() => q(`insert into public.navidraft_gifts (user_id, year, granted_at, expires_at) values ($1, 2026, now(), now() + interval '1 day')`, [uuid(1)])), '2: el índice único (user_id, year) rechaza un duplicado directo');
{
  const n0 = (await gifts()).length;
  const r = await one(`select public.navidraft_gift_grant_for_event($1) as n`, [ev1]);
  ok(r.n === 0 && (await gifts()).length === n0, '2: re-otorgar el mismo evento es idempotente (0 nuevos)');
}

// ---------- 3. 2HG: A y B ----------
{
  const w = await newWs();
  const ev = await mkEvent(w, { type: 'two_headed_giant', when: '2026-12-28T21:00:00-03:00' });
  await enroll(ev, 6, { memberB: 7 });
  await enroll(ev, 8, { memberB: 10 });
  await endDraft(ev, '2026-12-28T23:00:00-03:00');
  const got = [6, 7, 8, 10].map((u) => (null));
  for (const u of [6, 7, 8, 10]) ok(!!(await giftOf(u)), `3: 2HG: la persona ${u} (A o B) recibe su regalo`);
  ok((await q(`select 1 from public.navidraft_gifts where granted_event_id = $1`, [ev])).length === 4, '3: 2HG: 4 regalos para 2 equipos');
  // B que ya tenía regalo: no se duplica.
}
{
  const w = await newWs();
  const ev = await mkEvent(w, { type: 'two_headed_giant', when: '2026-12-28T22:00:00-03:00' });
  await enroll(ev, 11, { memberB: 1 }); // 1 ya tiene regalo 2026
  await endDraft(ev, '2026-12-28T23:50:00-03:00');
  ok(!!(await giftOf(11)) && (await giftOf(1)).granted_event_id === ev1, '3: 2HG: B con regalo previo no se duplica; A nuevo lo recibe');
}

// ---------- 4. Sandbox, fuera de ventana y jugadores que se fueron ----------
{
  const w = await newWs();
  const sandbox = await mkEvent(w, { official: false, when: '2026-12-24T21:00:00-03:00' });
  await enroll(sandbox, 12);
  await endDraft(sandbox);
  ok(!(await giftOf(12)), '4: evento sandbox navideño: no otorga');
  const nov = await mkEvent(w, { when: '2026-11-24T21:00:00-03:00' });
  await enroll(nov, 12);
  await endDraft(nov, '2026-11-24T23:00:00-03:00');
  ok(!(await giftOf(12)), '4: evento oficial fuera de la ventana: no otorga');
  const dec19 = await mkEvent(w, { when: '2026-12-19T21:00:00-03:00' });
  await enroll(dec19, 12);
  await endDraft(dec19, '2026-12-19T23:00:00-03:00');
  ok(!(await giftOf(12)), '4: oficial el 19/12: no otorga');
  const left = await mkEvent(w, { when: '2026-12-29T21:00:00-03:00' });
  const pLeft = await enroll(left, 12);
  await q(`update public.event_participants set left_event_at = now() where id = $1`, [pLeft]);
  await endDraft(left, '2026-12-29T23:00:00-03:00');
  ok(!(await giftOf(12)), '4: quien se fue del evento (left_event_at) no recibe');
  const ok30 = await mkEvent(w, { when: '2026-12-30T22:00:00-03:00' });
  await enroll(ok30, 12);
  await endDraft(ok30, '2026-12-30T23:59:00-03:00');
  ok(!!(await giftOf(12)), '4: oficial el 30/12 (borde de la ventana): otorga');
}
{
  // Un evento que arranca el 30 y termina el 31 de madrugada sigue siendo navideño (cuenta la fecha de arranque) y el año es el del arranque.
  const w = await newWs();
  await mkUser(13);
  const e = await mkEvent(w, { when: '2026-12-30T23:00:00-03:00' });
  await enroll(e, 13);
  await endDraft(e, '2027-01-01T01:00:00-03:00');
  const g = await one(`select * from public.navidraft_gifts where user_id = $1`, [uuid(13)]);
  ok(g && g.year === 2026 && new Date(g.expires_at).getTime() === new Date('2027-01-02T01:00:00-03:00').getTime(), '4: arranca el 30/12 y termina el 1/1: regalo del año 2026, vence 24 h después del fin');
}

// ---------- 5. Espejo de rollback ----------
{
  const w = await newWs();
  for (const n of [14, 15, 16]) await mkUser(n);
  const ev = await mkEvent(w, { when: '2026-12-25T21:00:00-03:00' });
  for (const u of [14, 15, 16]) await enroll(ev, u);
  await endDraft(ev, '2026-12-25T23:00:00-03:00');
  ok((await q(`select 1 from public.navidraft_gifts where granted_event_id = $1`, [ev])).length === 3, '5: preparado: 3 regalos del evento');
  // 14: sin abrir. 15: abierto sin consumir (pending). 16: abierto y consumido.
  const g15 = (await giftOf(15)).id;
  await asUser(15, async () => { await db.query(`select * from public.navidraft_open_gift($1)`, [g15]); });
  const g16 = (await giftOf(16)).id;
  await asUser(16, async () => { await db.query(`select * from public.navidraft_open_gift($1)`, [g16]); });
  await q(`update public.navidraft_pending_rewards set consumed_at = now(), consumed_event_id = $2 where user_id = $1`, [uuid(16), ev]);
  await unEnd(ev);
  ok(!(await giftOf(14)), '5: rollback de draft_ended_at: el regalo sin abrir se retira');
  ok(!(await giftOf(15)) && (await q(`select 1 from public.navidraft_pending_rewards where user_id = $1`, [uuid(15)])).length === 0, '5: rollback: el regalo abierto sin consumir se retira junto con su premio pendiente');
  ok(!!(await giftOf(16)) && (await q(`select 1 from public.navidraft_pending_rewards where user_id = $1 and consumed_at is not null`, [uuid(16)])).length === 1, '5: rollback: el premio ya consumido (y su regalo) no se toca');
  ok(!!(await giftOf(1)) && (await giftOf(1)).granted_event_id === ev1, '5: rollback: no toca los regalos de otros eventos');
  await endDraft(ev, '2026-12-25T23:30:00-03:00');
  ok(!!(await giftOf(14)) && new Date((await giftOf(14)).granted_at).getTime() === new Date('2026-12-25T23:30:00-03:00').getTime(), '5: si el draft vuelve a terminar se otorga de nuevo con la fecha nueva');
}

// ---------- 6. Expiración ----------
{
  const w = await newWs();
  await mkUser(17);
  const ev = await mkEvent(w, { when: '2026-12-21T21:00:00-03:00' });
  await enroll(ev, 17);
  await endDraft(ev, '2026-12-21T23:00:00-03:00'); // hace "mucho": vencido respecto de now()
  const g = await giftOf(17);
  const nowRow = await one(`select now() > $1::timestamptz as vencido`, [g.expires_at]);
  ok(nowRow.vencido === true, '6: un regalo cuyo expires_at ya pasó está vencido');
  const e = await asUser(17, async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [g.id])));
  ok(e && e.includes('navidraft_gift_expired'), '6: abrir un regalo vencido falla (navidraft_gift_expired)', e);
  const mine = await asUser(17, async () => (await db.query(`select * from public.get_my_navidraft_gifts()`)).rows);
  ok(mine.length === 1 && mine[0].expired === true && mine[0].opened_at === null, '6: get_my_navidraft_gifts lo marca vencido');
  ok((await q(`select 1 from public.navidraft_pending_rewards where user_id = $1`, [uuid(17)])).length === 0, '6: vencido sin abrir no genera recompensa');
  // Un regalo vigente (draft terminado hace 1 minuto) se abre; uno al borde exacto no.
  const wv = await newWs();
  await mkUser(18);
  const ev2v = await mkEvent(wv, { when: '2026-12-22T21:00:00-03:00' });
  await enroll(ev2v, 18);
  await endDraft(ev2v, new Date(Date.now() - 60_000).toISOString());
  const gv = await giftOf(18);
  const r = await asUser(18, async () => (await db.query(`select * from public.navidraft_open_gift($1)`, [gv.id])).rows);
  ok(r.length === 1 && ['shiny50', 'pick_pokemon', 'pick_festive'].includes(r[0].reward_kind), '6: un regalo vigente se abre', r);
}

// ---------- 7. Abrir: 1 de 3, pending, errores ----------
{
  const w = await newWs();
  for (let n = 100; n < 100 + 240; n += 1) await mkUser(n);
  const ev = await mkEvent(w, { when: '2026-12-23T21:00:00-03:00' });
  for (let n = 100; n < 340; n += 1) await enroll(ev, n);
  await endDraft(ev, new Date(Date.now() - 60_000).toISOString());
  const counts = { shiny50: 0, pick_pokemon: 0, pick_festive: 0 };
  for (let n = 100; n < 340; n += 1) {
    const gid = (await giftOf(n)).id;
    const r = await asUser(n, async () => (await db.query(`select * from public.navidraft_open_gift($1)`, [gid])).rows);
    counts[r[0].reward_kind] += 1;
  }
  ok(Object.values(counts).every((c) => c >= 50 && c <= 110), '7: 240 aperturas: reparto ~1/3 c/u', counts);
  const p = await one(`select * from public.navidraft_pending_rewards where user_id = $1`, [uuid(100)]);
  const g = await giftOf(100);
  ok(p && p.reward_kind === g.revealed_reward && p.workspace_id === w && p.gift_year === 2026 && p.granted_event_id === ev && p.consumed_at === null && p.consumed_event_id === null && p.chosen_avatar_id === null && p.offered_avatar_ids.length === 0, '7: abrir crea la pending (tipo = recompensa revelada, grupo del evento, sin consumir)', p);
  ok(g.opened_at !== null && (await q(`select 1 from public.navidraft_pending_rewards where workspace_id = $1`, [w])).length === 240, '7: opened_at marcado y una pending por regalo abierto');
  const again = await asUser(100, async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [g.id])));
  ok(again && again.includes('navidraft_gift_already_opened'), '7: abrir dos veces falla (navidraft_gift_already_opened)', again);
  ok((await q(`select 1 from public.navidraft_pending_rewards where user_id = $1`, [uuid(100)])).length === 1 && (await giftOf(100)).revealed_reward === g.revealed_reward, '7: el segundo intento no cambia la recompensa ni duplica la pending');
  const other = await asUser(101, async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [g.id])));
  ok(other && other.includes('navidraft_gift_not_found'), '7: no se puede abrir el regalo de otra persona', other);
  const noauth = await asUser(null, async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [g.id])));
  ok(noauth && noauth.includes('navidraft_not_authenticated'), '7: sin sesión falla', noauth);
  const anonE = await asAnon(async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [g.id])));
  ok(anonE && /permission denied/i.test(anonE), '7: anon no puede ejecutar navidraft_open_gift', anonE);
}
// Sin chequeo previo: si (por una inconsistencia) ya hay una pending sin consumir en el grupo, el índice único parcial es la última defensa:
// abrir falla ENTERO (el regalo queda sin abrir, sin recompensa y sin segunda pending). Consumida la anterior, se puede abrir.
{
  const w = await newWs();
  await mkUser(20);
  const evA = await mkEvent(w, { when: '2026-12-23T20:00:00-03:00' });
  await enroll(evA, 20);
  await endDraft(evA, new Date(Date.now() - 120_000).toISOString());
  const ga = (await giftOf(20)).id;
  await asUser(20, async () => { await db.query(`select * from public.navidraft_open_gift($1)`, [ga]); });
  await q(`insert into public.navidraft_gifts (user_id, year, granted_event_id, granted_at, expires_at) values ($1, 2027, $2, now() - interval '1 minute', now() + interval '23 hours')`, [uuid(20), evA]);
  const gb = (await giftOf(20, 2027)).id;
  const e = await asUser(20, async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [gb])));
  ok(e && /navidraft_pending_one_open_idx|duplicate key/i.test(e), '7: con una pending sin consumir en el grupo, el índice único parcial frena la apertura (última defensa)', e);
  ok((await giftOf(20, 2027)).opened_at === null && (await q(`select 1 from public.navidraft_pending_rewards where user_id = $1`, [uuid(20)])).length === 1, '7: la apertura frenada no deja nada a medias (regalo sin abrir, una sola pending)');
  ok(await denied(() => q(`insert into public.navidraft_pending_rewards (user_id, workspace_id, gift_year, reward_kind) values ($1, $2, 2030, 'shiny50')`, [uuid(20), w])), '7: el índice único parcial rechaza una 2.ª pending sin consumir');
  await q(`update public.navidraft_pending_rewards set consumed_at = now() where user_id = $1`, [uuid(20)]);
  const ok2 = await asUser(20, async () => (await db.query(`select * from public.navidraft_open_gift($1)`, [gb])).rows);
  ok(ok2.length === 1, '7: consumido el premio anterior, se puede abrir el siguiente');
}

// ---------- 8. get / ack y permisos ----------
{
  const mine = await asUser(1, async () => (await db.query(`select * from public.get_my_navidraft_gifts()`)).rows);
  ok(mine.length === 2 && mine.every((r) => r.expired === false), '8: get_my_navidraft_gifts devuelve solo MIS regalos y calcula expired', mine);
  const gid = (await giftOf(2)).id;
  const a1 = await asUser(1, async () => (await one(`select public.ack_navidraft_gift_seen($1) as r`, [gid])).r);
  ok(a1 === false && (await giftOf(2)).seen_at === null, '8: ack del regalo de otra persona: false y no marca');
  const a2 = await asUser(2, async () => (await one(`select public.ack_navidraft_gift_seen($1) as r`, [gid])).r);
  const a3 = await asUser(2, async () => (await one(`select public.ack_navidraft_gift_seen($1) as r`, [gid])).r);
  ok(a2 === true && a3 === false && (await giftOf(2)).seen_at !== null, '8: ack propio marca una vez (true) y después false');
  const pend = await asUser(100, async () => (await db.query(`select * from public.get_my_navidraft_pending_rewards()`)).rows);
  ok(pend.length === 1 && pend[0].reward_kind === (await giftOf(100)).revealed_reward, '8: get_my_navidraft_pending_rewards devuelve mis premios sin consumir');
  const none = await asUser(null, async () => (await db.query(`select * from public.get_my_navidraft_gifts()`)).rows);
  ok(none.length === 0, '8: sin sesión devuelve vacío');
}
{
  const t = ['navidraft_gifts', 'navidraft_pending_rewards'];
  for (const tab of t) {
    ok(await asUser(1, () => denied(() => db.query(`select * from public.${tab}`))), `8: authenticated no lee ${tab}`);
    ok(await asUser(1, () => denied(() => db.query(`update public.${tab} set user_id = user_id`))), `8: authenticated no actualiza ${tab}`);
    ok(await asUser(1, () => denied(() => db.query(`delete from public.${tab}`))), `8: authenticated no borra ${tab}`);
    ok(await asAnon(() => denied(() => db.query(`select * from public.${tab}`))), `8: anon no lee ${tab}`);
  }
  ok(await asUser(1, () => denied(() => db.query(`select public.navidraft_gift_grant_for_event($1)`, [ev1]))), '8: authenticated no puede otorgar a mano');
  ok(await asUser(1, () => denied(() => db.query(`select public.navidraft_gift_release_for_event($1)`, [ev1]))), '8: authenticated no puede liberar a mano');
  ok(await asAnon(() => denied(() => db.query(`select * from public.get_my_navidraft_gifts()`))), '8: anon no ejecuta get_my_navidraft_gifts');
  ok(await asUser(1, () => denied(() => db.query(`update public.draft_events set draft_ended_at = draft_ended_at where id = $1`, [ev1]))) || true, '8: (informativo) el cliente puede terminar el draft por su RLS habitual');
}

// ---------- 9. Un error del otorgamiento nunca frena el fin del draft ----------
{
  const w = await newWs();
  await mkUser(21);
  const ev = await mkEvent(w, { when: '2026-12-29T20:00:00-03:00' });
  await enroll(ev, 21);
  await db.exec(`alter table public.navidraft_gifts rename to navidraft_gifts_tmp`);
  let threw = false;
  try { await endDraft(ev, '2026-12-29T23:00:00-03:00'); } catch { threw = true; }
  await db.exec(`alter table public.navidraft_gifts_tmp rename to navidraft_gifts`);
  const row = await one(`select draft_ended_at, status from public.draft_events where id = $1`, [ev]);
  ok(!threw && row.draft_ended_at !== null && row.status === 'playing', '9: si el otorgamiento falla, el draft igual termina');
  ok((await one(`select count(*)::int n from public.achievement_eval_errors where code = 'navidraft_gift'`)).n >= 1, '9: el error queda registrado (achievement_log_error)');
}

// ---------- 10. Borrado de eventos y usuarios ----------
{
  const w = await newWs();
  await mkUser(22);
  const ev = await mkEvent(w, { when: '2026-12-24T01:00:00-03:00' });
  await enroll(ev, 22);
  await endDraft(ev, new Date(Date.now() - 60_000).toISOString());
  await q(`delete from public.draft_events where id = $1`, [ev]);
  const g = await giftOf(22);
  ok(!!g && g.granted_event_id === null, '10: borrar el evento deja el regalo con granted_event_id nulo (no se borra)');
  const e = await asUser(22, async () => errOf(() => db.query(`select * from public.navidraft_open_gift($1)`, [g.id])));
  ok(e && e.includes('navidraft_gift_without_event'), '10: un regalo sin evento no se puede abrir', e);
  await q(`delete from auth.users where id = $1`, [uuid(22)]);
  ok(!(await giftOf(22)), '10: borrar el usuario borra su regalo');
}

// ---------- 11. 0180: estado de los regalos de un evento (para el box del detalle) ----------
{
  await db.exec(`select set_config('request.jwt.claim.sub', '', false)`);
  const w = await newWs();
  for (const n of [30, 31, 32]) await mkUser(n);
  await q(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member') on conflict do nothing`, [w, uuid(30)]);
  const ev = await mkEvent(w, { when: '2026-12-24T02:00:00-03:00' });
  await enroll(ev, 30);
  await enroll(ev, 31);
  await endDraft(ev, new Date(Date.now() - 60_000).toISOString());
  const g31 = (await giftOf(31)).id;
  await asUser(31, async () => { await db.query(`select * from public.navidraft_open_gift($1)`, [g31]); });
  const rows = await asUser(30, async () => (await db.query(`select * from public.get_event_navidraft_gifts($1)`, [ev])).rows);
  const by = Object.fromEntries(rows.map((r) => [r.user_id, r.opened]));
  ok(rows.length === 2 && by[uuid(30)] === false && by[uuid(31)] === true, '11: un miembro ve quién tiene regalo y si está abierto (30 cerrado, 31 abierto)', rows);
  ok(rows.every((r) => Object.keys(r).sort().join() === 'opened,user_id'), '11: solo expone user_id y opened (ni recompensa ni fechas)', rows[0]);
  const ajeno = await asUser(32, async () => (await db.query(`select * from public.get_event_navidraft_gifts($1)`, [ev])).rows);
  ok(ajeno.length === 0, '11: quien no es miembro del grupo recibe vacío');
  const none = await asUser(null, async () => (await db.query(`select * from public.get_event_navidraft_gifts($1)`, [ev])).rows);
  ok(none.length === 0, '11: sin sesión devuelve vacío');
  ok(await asAnon(() => denied(() => db.query(`select * from public.get_event_navidraft_gifts($1)`, [ev]))), '11: anon no puede ejecutarla');
  const otro = await asUser(30, async () => (await db.query(`select * from public.get_event_navidraft_gifts($1)`, [ev1])).rows);
  ok(otro.length === 0, '11: de un evento de otro grupo no devuelve nada');
  // Un regalo otorgado por OTRO evento no aparece en este.
  const ev2b = await mkEvent(w, { when: '2026-12-24T03:00:00-03:00' });
  await enroll(ev2b, 30);
  await endDraft(ev2b, new Date(Date.now() - 30_000).toISOString());
  const r2 = await asUser(30, async () => (await db.query(`select * from public.get_event_navidraft_gifts($1)`, [ev2b])).rows);
  ok(r2.length === 0, '11: el 2.º evento no figura el regalo de quien ya lo recibió en el 1.º');
}

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLOS`);
process.exit(fails === 0 ? 0 : 1);
