// Empates BO2 en las estadisticas (0167) y season_recap (0165/0166/0169), sobre la cadena REAL de migraciones en PGlite.
// Uso:  cd supabase/tests && node winrate-empates.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { newDb, listMigrations, MIGRATIONS_DIR } from './harness.mjs';

let fails = 0;
const ok = (c, m, extra) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };

const db = await newDb();
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const exec = async (f) => {
  try { await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8')); } catch (e) { throw new Error(`Fallo ${f}: ${e.message}`); }
};
// Igual que docs-analytics/prueba_pglite.mjs: se omiten las que no corren en PGlite; 0167/0169 se aplican despues de cargar datos
// (la 0171 parchea lo que dejan la 0167 y la 0169: va al final;
// 0168 necesita el esquema de analytics: se prueba en prueba_pglite.mjs).
for (const f of listMigrations().filter((x) => !/^01(49|50|51|55|56|58|59|61|67|68|69|71|72|74|83|84|85|88|89|90)_/.test(x))) await exec(f);
await db.exec('alter table public.matches drop constraint if exists matches_type_valid;');

const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const [A, B, C, D] = [1, 2, 3, 4].map(uuid);
for (const [i, id] of [A, B, C, D].entries()) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)`, [id, `u${i}@x.com`, JSON.stringify({ display_name: 'ABCD'[i] })]);
}
const ws = (await one(`insert into public.workspaces (name, slug, created_by) values ('WS uno','ws-uno',$1) returning id`, [A])).id;
for (const u of [B, C, D]) await db.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'member') on conflict do nothing`, [ws, u]);

let n = 0;
const event = async (format) => (await one(
  `insert into public.draft_events (workspace_id, name, scheduled_for, created_by, competition_format, match_format, status, is_official, draft_started_at, draft_ended_at)
   values ($1,$2,'2026-10-01',$3,'round_robin',$4,'playing',true,'2026-10-01 20:00:00-03','2026-10-01 21:00:00-03') returning id`,
  [ws, `E${++n}`, A, format])).id;
const join = async (ev, u) => (await one(`insert into public.event_participants (event_id, user_id, role) values ($1,$2,'player') returning id`, [ev, u])).id;
const pair = async (ev, x, y) => {
  const [a, b] = x < y ? [x, y] : [y, x];
  return (await one(`insert into public.pairings (event_id, participant_a_id, participant_b_id) values ($1,$2,$3) returning id`, [ev, a, b])).id;
};
let mn = 0;
const game = (pr, winner, walkover = false) => db.query(
  `insert into public.matches (pairing_id, match_number, match_type, winner_participant_id, status, started_at, ended_at, is_walkover)
   values ($1,$2,'draft',$3,'completed','2026-10-01 22:00:00-03','2026-10-01 22:20:00-03',$4)`, [pr, ++mn, winner, walkover]);
const resolve = (pr, winner, draw = false) => db.query(
  `update public.pairings set official_winner_participant_id = $2, official_draw = $3 where id = $1`, [pr, winner, draw]);

// E1 (terminado): empate A-B, A gana a C, walkover A-D con UNA partida real antes, B-C incompleto.
const e1 = await event('bo2');
const p1 = {}; for (const u of [A, B, C, D]) p1[u] = await join(e1, u);
const draw = await pair(e1, p1[A], p1[B]); await game(draw, p1[A]); await game(draw, p1[B]); await resolve(draw, null, true);
const win = await pair(e1, p1[A], p1[C]); await game(win, p1[A]); await game(win, p1[A]); await resolve(win, p1[A]);
const wo = await pair(e1, p1[A], p1[D]); await game(wo, p1[D]); await game(wo, p1[A], true); await resolve(wo, p1[A]);
const half = await pair(e1, p1[B], p1[C]); await game(half, p1[B]);
// E2 (en juego): A le gana a B.  E3/E4 (en juego): cierre forzado; E3 con posicion para A, E4 sin posiciones.
const e2 = await event('bo1'); const a2 = await join(e2, A); const b2 = await join(e2, B);
const p2 = await pair(e2, a2, b2); await game(p2, a2); await resolve(p2, a2);
const e3 = await event('bo1'); await join(e3, A); await join(e3, B);
const e4 = await event('bo1'); await join(e4, A);
await db.query(`update public.draft_events set status = 'completed' where id = $1`, [e1]);
await db.query(`update public.draft_events set status = 'playing', champion_user_id = null where id = any($1)`, [[e2, e3, e4]]);
await db.query(`select public.ensure_workspace_seasons($1)`, [ws]);
const season = (await one(`select season_id from public.v_event_season where event_id = $1`, [e1])).season_id;
for (const ev of [e3, e4]) await db.query(`insert into public.season_frozen_events (season_id, event_id, player_count) values ($1,$2,4)`, [season, ev]);
await db.query(`insert into public.season_frozen_positions (season_id, event_id, user_id, position) values ($1,$2,$3,1)`, [season, e3, A]);

const table = async (view, u, filter) => one(`select pairings_won::int w, pairings_lost::int l, pairings_pending::int p, draft_matches_won::int gw, draft_matches_lost::int gl from public.${view} where user_id = $1 and ${filter}`, [u, view === 'v_season_player_stats' ? season : ws]);
const seasonStats = (u) => table('v_season_player_stats', u, 'season_id = $2');
const profile = (u) => table('v_player_workspace_stats', u, 'workspace_id = $2');
const before = await seasonStats(A);
await exec('0167_empates_bo2_en_estadisticas.sql');
await exec('0169_resumen_temporada_redito_y_participaciones.sql');
await exec('0167_empates_bo2_en_estadisticas.sql'); // idempotente
await exec('0169_resumen_temporada_redito_y_participaciones.sql');
await exec('0171_temporada_suma_con_campeon_definido.sql');
await exec('0171_temporada_suma_con_campeon_definido.sql'); // idempotente
await exec('0172_ranking_global_suma_con_campeon_definido.sql');
await exec('0172_ranking_global_suma_con_campeon_definido.sql'); // idempotente

const res = await q(`select user_id, result_id, won from public.v_participant_official_results`);
const of = (u) => { const r = res.filter((x) => x.user_id === u); return `${r.filter((x) => x.won).length}/${r.length}`; };
ok(res.filter((r) => r.result_id === draw).length === 2 && res.filter((r) => r.result_id === draw).every((r) => r.won === false), 'empate BO2: un enfrentamiento por jugador, won = false');
ok(!res.some((r) => r.result_id === wo), 'walkover: no es enfrentamiento');
ok(!res.some((r) => r.result_id === half), 'cruce incompleto: no cuenta');
ok(of(A) === '2/3' && of(B) === '0/2' && of(C) === '0/1' && of(D) === '0/0', 'ganados/jugados por jugador', [of(A), of(B), of(C), of(D)]);
const gamesD = await q(`select won from public.v_participant_official_games where user_id = $1`, [D]);
ok(gamesD.length === 1 && gamesD[0].won === true, 'la partida real previa al walkover cuenta como partida', gamesD);

for (const [name, u] of [['A', A], ['B', B], ['C', C], ['D', D]]) {
  const s = await seasonStats(u); const w = await profile(u);
  const [won, total] = of(u).split('/').map(Number);
  const g = await one(`select count(*) filter (where won)::int w, count(*) filter (where not won)::int l from public.v_participant_official_games where user_id = $1`, [u]);
  ok(s.w === won && s.w + s.l === total && s.gw === g.w && s.gl === g.l, `tabla de temporada = vistas oficiales (${name})`, { s, won, total, g });
  ok(w.w === won && w.w + w.l === total && w.gw === g.w && w.gl === g.l, `perfil = vistas oficiales (${name})`, { w, won, total, g });
}
ok((await seasonStats(C)).p === 1 && (await seasonStats(A)).p === 0, 'pendientes: el empate ya no figura; el incompleto si');
ok(before.w === 3 && before.l === 0, 'antes de la 0167 la tabla contaba el walkover y no el empate', before);
const color = await one(`select c.relname, c.reloptions from pg_class c where c.oid = 'public.v_player_workspace_stats'::regclass`);
ok(String(color.reloptions).includes('security_invoker'), 'el perfil conserva security_invoker', color);

await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [A]);
const recap = (await one(`select public.season_recap($1, true) r`, [season])).r;
const by = (list, u) => list.find((x) => x.user_id === u);
const wa = by(recap.winrate, A);
ok(wa.pairings_won === 2 && wa.pairings_lost === 1 && wa.games_won === 4 && wa.games_lost === 2, 'resumen: empate en el denominador y partidas reales', wa);
ok(wa.events === 4 && by(recap.winrate, D).events === 1, 'participaciones = inscripciones, con o sin resultados', [wa.events, by(recap.winrate, D)]);
ok(by(recap.per_draft, A).drafts === 2, 'redito: terminado + congelado con posicion (no el en juego ni el congelado sin posicion)', by(recap.per_draft, A));
ok(by(recap.per_draft, B).drafts === 1, 'redito: congelado sin posicion para ese jugador no cuenta', by(recap.per_draft, B));
ok(by(recap.inscriptions, A).events === 4, 'pagina 3 sigue contando todo', by(recap.inscriptions, A));

console.log(fails ? `\n${fails} fallas` : '\nTodo OK');
process.exit(fails ? 1 : 0);
