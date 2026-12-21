// Prueba (PGlite, cadena REAL de migraciones) de supabase/manual_ops/transferir_draft_yapa_a_inesperado:
// vista previa, correccion (con abortos), controles y rollback. Datos sinteticos con los ids reales del caso.
// Uso: cd supabase/tests && node transferir-draft-yapa.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };
const OPS = new URL('../manual_ops/transferir_draft_yapa_a_inesperado/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, OPS), 'utf8');

const db = await newDb();
for (const f of listMigrations().filter((x) => !/^01(50|51|55|56|58|59|61|68)_/.test(x))) {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
  if (f.startsWith('0149')) sql = sql.replace(/^CREATE TRIGGER/gm, 'CREATE OR REPLACE TRIGGER').replace(/^CREATE CONSTRAINT TRIGGER (\S+)([^;]*?) ON (public\.\w+)/gm, 'drop trigger if exists $1 on $3; CREATE CONSTRAINT TRIGGER $1$2 ON $3');
  try { await db.exec(sql); } catch (e) { throw new Error(`Falló ${f}: ${e.message}`); }
}
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const run = async (sql) => { try { await db.exec(sql); return null; } catch (e) { try { await db.exec('rollback'); } catch {} return e.message; } };

const O = '5033b42b-fc22-4c90-b678-844f130a4318', D = 'e815e725-919e-4ca2-9f32-4daa98073957', WS = '804dbb96-c97d-4be5-a017-691657d5ece0';
const u = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const NAMES = ['Eli', 'Esteban', 'Karen', 'To'];   // Eli=1 Esteban=2 Karen=3 To=4
for (let i = 1; i <= 4; i++) await db.query(`insert into auth.users (id,email,raw_user_meta_data) values ($1,$2,$3)`, [u(i), `u${i}@x.com`, JSON.stringify({ display_name: NAMES[i - 1] })]);
await db.query(`insert into public.workspaces (id,name,slug,created_by) values ($1,'WS uno','ws-uno',$2)`, [WS, u(1)]);

// ORIGEN: Yapa, individual, no oficial, con draft, sorteo, 35 logs, 3 giros, 8 overrides
await db.query(`insert into public.draft_events (id,workspace_id,name,scheduled_for,created_by,competition_format,match_format,status,is_official,starting_life,is_timed_draft,timer_packs,random_seating_enabled)
  values ($1,$2,'Draft de Yapa','2026-10-10',$3,'round_robin','bo3','playing',false,20,false,null,false)`, [O, WS, u(1)]);
const po = {}; for (const i of [1, 2, 3, 4]) po[i] = (await one(`insert into public.event_participants (event_id,user_id,role) values ($1,$2,'player') returning id`, [O, u(i)])).id;
await db.query(`update public.draft_events set draft_started_at='2026-10-10 20:00:00-03', draft_ended_at='2026-10-10 21:10:00-03', is_timed_draft=true, timer_packs='{15,15,15}' where id=$1`, [O]);
// sorteo fisico: 1 Esteban, 2 Karen, 3 To, 4 Eli
const orden = [2, 3, 4, 1];
await db.query(`insert into public.event_seating (event_id,n,direction,seats,drawn_by,drawn_at,published_at,is_current) values ($1,4,'cw',$2::jsonb,$3,'2026-10-10 19:50:00-03','2026-10-10 19:51:00-03',true)`,
  [O, JSON.stringify(orden.map((i, k) => ({ seat: k + 1, participant_id: po[i], member: 'a', user_id: u(i) }))), u(1)]);
for (let i = 1; i <= 35; i++) await db.query(`insert into public.draft_timer_logs (event_id,global_pick,pack_index,pick_in_pack,estimated_seconds,actual_seconds,created_at) values ($1,$2,1,$2,40,$3,'2026-10-10 20:10:00-03')`, [O, i, 20 + i]);
const cubes = [];
for (let i = 1; i <= 8; i++) cubes.push((await one(`insert into public.cubes (workspace_id,name,created_by) values ($1,$2,$3) returning id`, [WS, `Cubo ${i}`, u(1)])).id);
await db.query(`alter table public.cube_roulette_spins disable trigger user`);
for (let i = 0; i < 3; i++) await db.query(`insert into public.cube_roulette_spins (event_id,spun_by,roulette_type,result_type,selected_cube_id,spun_at) values ($1,$2,'cubes','cube',$3,now() + $4 * interval '1 minute')`, [O, u(1), cubes[i], i]);
for (const c of cubes) await db.query(`insert into public.event_cube_overrides (event_id,cube_id,created_by,is_enabled) values ($1,$2,$3,false)`, [O, c, u(1)]);
await db.query(`insert into public.participant_colors (participant_id,color) values ($1,'W')`, [po[1]]);

// DESTINO: Inesperado, 2HG oficial, 2 equipos (Eli+To, Esteban+Karen), draft de relleno de 3 s, starting_life 30
await db.query(`insert into public.draft_events (id,workspace_id,name,scheduled_for,created_by,competition_format,match_format,status,is_official,event_type,starting_life,random_seating_enabled,giant_randomization_done,cube_id)
  values ($1,$2,'Draft inesperado','2026-10-10',$3,'round_robin','bo3','playing',true,'two_headed_giant',30,false,true,$4)`, [D, WS, u(1), cubes[0]]);
const t1 = (await one(`insert into public.event_participants (event_id,user_id,member_b_user_id,role,giant_name) values ($1,$2,$3,'player','Equipo 1') returning id`, [D, u(1), u(4)])).id;
const t2 = (await one(`insert into public.event_participants (event_id,user_id,member_b_user_id,role,giant_name) values ($1,$2,$3,'player','Equipo 2') returning id`, [D, u(2), u(3)])).id;
await db.query(`update public.draft_events set draft_started_at='2026-10-09 10:00:00-03', draft_ended_at='2026-10-09 10:00:03-03' where id=$1`, [D]);
await db.query(`insert into public.participant_colors (participant_id,color,member) values ($1,'U','a')`, [t1]);

const sinTs = (r) => { const x = { ...r }; delete x.updated_at; return x; };
const snap = async () => ({
  d: sinTs(await one(`select * from public.draft_events where id=$1`, [D])), o: sinTs(await one(`select * from public.draft_events where id=$1`, [O])),
  parts: await q(`select * from public.event_participants where event_id=$1 order by id`, [D]),
  colors: await q(`select pc.* from public.participant_colors pc join public.event_participants e on e.id=pc.participant_id where e.event_id=$1 order by pc.id`, [D]),
});
const antes = await snap();

// ---- vista previa
const prev = await q(read('1_vista_previa.sql'));
const sup = prev.filter((r) => r.seccion === 'A supuestos');
ok(sup.length === 12 && sup.every((r) => r.estado === 'OK'), 'vista previa: los 12 supuestos en OK', sup.filter((r) => r.estado !== 'OK'));
const f = (sec, campo) => prev.find((r) => r.seccion === sec && r.campo === campo);
ok(f('B draft_events', 'DESTINO.draft_started_at').estado === 'CAMBIA' && f('B draft_events', 'DESTINO.starting_life').estado.startsWith('IGUAL'), 'vista previa: cambia el draft, no starting_life');
ok(f('D event_seating', 'asiento 01').despues.includes('Esteban (miembro b)') || f('D event_seating', 'asiento 01').despues.includes('Esteban (miembro a)'), 'vista previa: asiento 1 = Esteban');
console.log(prev.filter((r) => ['D event_seating', 'B draft_events'].includes(r.seccion)).map((r) => [r.campo, r.antes, r.despues, r.estado].join(' | ')).join('\n'));
ok(f('B draft_events', 'DESTINO.random_seating_enabled (no se toca)').estado.startsWith('AVISO'), 'vista previa: avisa que el toggle de mesa esta apagado');
const idemAntes = JSON.stringify(await snap());
ok(idemAntes === JSON.stringify(antes), 'la vista previa no escribe nada');

// ---- abortos (cada uno deja todo igual)
const corr = read('2_correccion.sql');
const abort = async (nombre, prep, esperado, undo) => {
  await db.exec(prep);
  const err = await run(corr);
  await db.exec(undo);
  ok(err && esperado.test(err), `aborta si ${nombre}`, err);
  ok(JSON.stringify(await snap()) === JSON.stringify(antes), `  y no deja nada aplicado (${nombre})`);
};
await abort('el destino tiene starting_life 20', `update public.draft_events set starting_life=20 where id='${D}'`, /starting_life/, `update public.draft_events set starting_life=30 where id='${D}'`);
await abort('el destino ya tiene un log', `insert into public.draft_timer_logs (event_id,global_pick,pack_index,pick_in_pack,estimated_seconds,actual_seconds) values ('${D}',1,1,1,1,1)`, /ya tiene logs/, `delete from public.draft_timer_logs where event_id='${D}'`);
await abort('el draft del destino no es de relleno', `update public.draft_events set draft_ended_at = draft_started_at + interval '1 hour' where id='${D}'`, /relleno corto/, `update public.draft_events set draft_ended_at = draft_started_at + interval '3 seconds' where id='${D}'`);
await abort('un usuario del sorteo no esta en el destino', `update public.event_participants set member_b_user_id = null where id='${t1}'`, /personas activas/, `update public.event_participants set member_b_user_id='${u(4)}' where id='${t1}'`);
await abort('al origen le falta un log', `delete from public.draft_timer_logs where event_id='${O}' and global_pick=35`, /se esperaban 35, 3 y 8/, `insert into public.draft_timer_logs (event_id,global_pick,pack_index,pick_in_pack,estimated_seconds,actual_seconds,created_at) values ('${O}',35,1,35,40,55,'2026-10-10 20:10:00-03')`);
const antes2 = JSON.stringify(await snap());
const errId = await run(corr.replaceAll(D, '99999999-9999-4999-8999-999999999999'));
ok(errId && /no existe el evento DESTINO/.test(errId), 'aborta si un id no existe', errId);
ok(JSON.stringify(await snap()) === antes2, '  y no deja nada aplicado (id inexistente)');
// el toggle ON sin sorteo vigente no rompe: el sorteo se reemplaza antes de tocar draft_events
await db.query(`update public.draft_events set random_seating_enabled = true where id=$1 and draft_started_at is null`, [D]);

// ---- correccion
const e1 = await run(corr);
ok(e1 === null, 'la correccion corre sin errores', e1);
const despues = await snap();
ok(despues.d.draft_started_at.getTime() === antes.o.draft_started_at.getTime() && despues.d.draft_ended_at.getTime() === antes.o.draft_ended_at.getTime()
   && despues.d.is_timed_draft === true && JSON.stringify(despues.d.timer_packs) === JSON.stringify(antes.o.timer_packs), 'el destino recibe inicio, fin, cronometro y packs');
const keep = (r) => { const x = { ...r }; for (const k of ['draft_started_at', 'draft_ended_at', 'is_timed_draft', 'timer_packs']) delete x[k]; return JSON.stringify(x); };
ok(keep(despues.d) === keep(antes.d), 'el resto del destino no cambia (starting_life 30, cube_id, 2HG, oficial, status, etc.)');
ok(despues.d.starting_life === 30 && despues.d.is_official && despues.d.event_type === 'two_headed_giant', 'sigue oficial, 2HG y con vida 30');
ok(JSON.stringify(despues.parts) === JSON.stringify(antes.parts) && JSON.stringify(despues.colors) === JSON.stringify(antes.colors), 'inscripciones y colores del destino intactos');
const logsD = await q(`select global_pick, actual_seconds from public.draft_timer_logs where event_id=$1 order by global_pick`, [D]);
ok(logsD.length === 35 && logsD[34].actual_seconds === 55 && (await one(`select count(*)::int n from public.draft_timer_logs where event_id=$1`, [O])).n === 35, '35 logs copiados al destino y los 35 siguen en Yapa');
const seat = await one(`select * from public.event_seating where event_id=$1`, [D]);
const seats = seat.seats;
ok(seat.n === 4 && seat.direction === 'cw' && seat.is_current && seats.length === 4, 'sorteo vigente del destino: n=4, cw');
const nombre = (uid) => NAMES[parseInt(uid.slice(0, 8), 16) - 1];
ok(seats.map((s) => nombre(s.user_id)).join() === 'Esteban,Karen,To,Eli', 'orden fisico: 1 Esteban, 2 Karen, 3 To, 4 Eli', seats);
const esperado = { Eli: [t1, 'a'], To: [t1, 'b'], Esteban: [t2, 'a'], Karen: [t2, 'b'] };
ok(seats.every((s) => esperado[nombre(s.user_id)][0] === s.participant_id && esperado[nombre(s.user_id)][1] === s.member), 'cada asiento apunta al equipo del destino con su miembro a/b original', seats);
ok((await one(`select count(*)::int n from public.event_seating where event_id=$1`, [O])).n === 1, 'el sorteo de Yapa queda en Yapa');
ok((await one(`select count(*)::int n from public.cube_roulette_spins where event_id=$1`, [D])).n === 3 && (await one(`select count(*)::int n from public.cube_roulette_spins where event_id=$1`, [O])).n === 0, 'los 3 giros se mueven (no se duplican)');
ok((await one(`select count(*)::int n from public.event_cube_overrides where event_id=$1`, [D])).n === 8 && (await one(`select count(*)::int n from public.event_cube_overrides where event_id=$1`, [O])).n === 0, 'los 8 overrides se mueven (no se duplican)');
ok(despues.o.deleted_at !== null && JSON.stringify({ ...despues.o, deleted_at: 0 }) === JSON.stringify({ ...antes.o, deleted_at: 0 }), 'Yapa: solo cambia deleted_at');
ok((await one(`select count(*)::int n from admin_private.event_copy_backup where tabla like 'yapa_inesperado/%'`)).n >= 14, 'hay respaldo en admin_private');
const e2 = await run(corr);
ok(e2 && /ya esta borrado/.test(e2), 'correrla otra vez aborta (Yapa ya esta borrado)', e2);

// ---- rollback
const rb = read('3_rollback_NO_CORRER.sql');
ok(/NO CORRER/.test(rb.split('\n').slice(0, 3).join('\n')), 'el rollback dice NO CORRER arriba de todo');
const e3 = await run(rb);
ok(e3 === null, 'el rollback corre sin errores', e3);
const vuelta = await snap();
ok(keep(vuelta.d) === keep(antes.d) && vuelta.d.draft_started_at.getTime() === antes.d.draft_started_at.getTime() && vuelta.d.draft_ended_at.getTime() === antes.d.draft_ended_at.getTime() && vuelta.d.is_timed_draft === antes.d.is_timed_draft,
   'rollback: el destino vuelve al draft de relleno');
ok(vuelta.o.deleted_at === null, 'rollback: Yapa vuelve a estar visible');
ok((await one(`select count(*)::int n from public.draft_timer_logs where event_id=$1`, [D])).n === 0 && (await one(`select count(*)::int n from public.draft_timer_logs where event_id=$1`, [O])).n === 35, 'rollback: logs 0 en destino y 35 en Yapa');
ok((await one(`select count(*)::int n from public.cube_roulette_spins where event_id=$1`, [O])).n === 3 && (await one(`select count(*)::int n from public.event_cube_overrides where event_id=$1`, [O])).n === 8, 'rollback: giros y overrides vuelven a Yapa');
ok((await one(`select count(*)::int n from public.event_seating where event_id=$1`, [D])).n === 0, 'rollback: el destino vuelve a no tener sorteo (como estaba)');
const e4 = await run(corr);
ok(e4 === null, 'despues del rollback se puede volver a correr la correccion', e4);

console.log(fails ? `\n${fails} FALLA(S)` : '\nTodo OK');
process.exit(fails ? 1 : 0);
