-- diagnostico_podio_si_se_concluye_SOLO_LECTURA.sql
--
-- SOLO LECTURA (un único SELECT, no escribe nada). Reproduce lo que pasaría si hoy se apretara "Dar por concluido"
-- en un round robin sin top, mirando el evento del workspace 804dbb96-... cuyo nombre contiene "traici".
-- Si el nombre no es ese, cambiar '%traici%' en el CTE prm (única cosa editable).
--
-- Qué reproduce (fuente: app/src/screens/EventDetailScreen.tsx concludeEvent, app/src/lib/podium.ts computePodium):
--   1. Métricas por jugador (todos los role='player', también los que se fueron: así arma el cliente su mapa):
--        cruces BO3 ganados / jugados (pairings con ganador), winrate BO3, partidas ganadas / jugadas (matches draft+final
--        completados con ganador, SIN excluir walkovers), winrate de partidas, OMW y OGW = promedio, sobre TODOS los
--        cruces del jugador (jugados o no), del winrate BO3 / de partidas del rival (rival sin datos = 0).
--   2. Elegibilidad: cruces jugados >= ceil((jugadores-1)*4/7).
--   3. Orden del 1º: cruces ganados, winrate BO3, winrate de partidas, OMW, OGW (tolerancia 1e-10). Si 2+ empatan en
--      los 5 => "Empate máximo por el primer lugar" y NO concluye. Si el evento ya tiene campeón por desempate
--      (champion_decided_by='tiebreak'), concluye con ese campeón sin recalcular.
--   4. Podio en pantalla (podio_cliente) tras concluir con ese campeón: computePodium, con el último grupo de desempate
--      del evento (sin grupo: campeón declarado; desempate de 1er puesto: final/semis ya resueltas y el resto por
--      winrate BO3 compartiendo escalón). Otros tipos de grupo no se reproducen (se avisa).
--   5. Posición y puntos que contarían de verdad (pos_base, pts_*): son los de la BASE, v_event_final_positions
--      (campeón = 1º; v_rr_no_top_regular_rank: 2º y 3º por winrate de cruces ganados/jugados SIN los que se fueron,
--      con empate compartido y el desempate real resuelto como criterio secundario). Puede diferir del podio en pantalla.
--      pts_temporada = config de la temporada del evento (o la eterna si todavía no hay fila de temporada);
--      pts_global = config eterna (la que usa el Ranking Global).
--   Limitaciones: BO2 y formatos con top/copa devuelven "no aplica"; el desempate viejo (group_type='round_robin')
--   no se reproduce en pos_base.
--
-- Cómo correr: pegar el archivo completo en el SQL Editor de Supabase y ejecutar.

with
prm as (
  select '804dbb96-c97d-4be5-a017-691657d5ece0'::uuid as ws, '%traici%'::text as pat
),
ev as (
  select de.*
  from public.draft_events de, prm
  where de.workspace_id = prm.ws and de.deleted_at is null and de.name ilike prm.pat
),
pl as (
  select ep.id as pid, ep.user_id, ep.event_id, ep.left_event_at,
         coalesce(u.display_name, u.username, 'Jugador') as nm
  from public.event_participants ep
  join ev on ev.id = ep.event_id
  left join public.users u on u.id = ep.user_id
  where ep.role = 'player'
),
n as (select event_id, count(*)::int as n from pl group by event_id),
pr as (
  select p.id, p.event_id, p.participant_a_id as a, p.participant_b_id as b,
         p.official_winner_participant_id as w, coalesce(p.official_draw, false) as dr
  from public.pairings p join ev on ev.id = p.event_id
),
mt as (
  select pr.event_id, pr.a, pr.b, m.winner_participant_id as w
  from public.matches m join pr on pr.id = m.pairing_id
  where m.match_type in ('draft', 'final') and m.status = 'completed' and m.winner_participant_id is not null
),
s0 as (
  select pl.*,
    (select count(*) from pr where (pr.a = pl.pid or pr.b = pl.pid) and pr.w is not null)::int as bo3c,
    (select count(*) from pr where pr.w = pl.pid)::int as bo3w,
    (select count(*) from mt where mt.w = pl.pid)::int as mw,
    (select count(*) from mt where mt.a = pl.pid or mt.b = pl.pid)::int as mc
  from pl
),
s1 as (
  select s0.*,
    case when bo3c > 0 then bo3w::float8 / bo3c else 0 end as wr,
    case when mc > 0 then mw::float8 / mc else 0 end as mwr
  from s0
),
opp as (
  select s1.pid, case when pr.a = s1.pid then pr.b else pr.a end as o
  from s1 join pr on pr.a = s1.pid or pr.b = s1.pid
),
s2 as (
  select s1.*,
    coalesce((select avg(coalesce(o1.wr, 0)) from opp left join s1 o1 on o1.pid = opp.o where opp.pid = s1.pid), 0) as omw,
    coalesce((select avg(coalesce(o1.mwr, 0)) from opp left join s1 o1 on o1.pid = opp.o where opp.pid = s1.pid), 0) as ogw
  from s1
),
s3 as (
  select s2.*, n.n, ceil((n.n - 1) * 4 / 7.0)::int as umbral, (s2.bo3c >= ceil((n.n - 1) * 4 / 7.0)) as elig
  from s2 join n using (event_id)
),
rk as (
  select s3.*,
    case when elig then row_number() over (
      partition by event_id, elig
      order by bo3w desc, round(wr::numeric, 9) desc, round(mwr::numeric, 9) desc,
               round(omw::numeric, 9) desc, round(ogw::numeric, 9) desc, pid
    ) end as ord
  from s3
),
fx as (
  select r.*,
    (r.elig and f.pid is not null
      and r.bo3w = f.bo3w
      and abs(r.wr - f.wr) <= 1e-10 and abs(r.mwr - f.mwr) <= 1e-10
      and abs(r.omw - f.omw) <= 1e-10 and abs(r.ogw - f.ogw) <= 1e-10) as tied
  from rk r
  left join rk f on f.event_id = r.event_id and f.ord = 1
),
grp as (
  select distinct on (g.event_id) g.*
  from public.event_tiebreak_groups g join ev on ev.id = g.event_id
  where g.group_origin <> 'knockout_second_chance' and g.status in ('active', 'resolved', 'failed')
  order by g.event_id, g.created_at desc
),
bm_all as (
  select b.group_id, b.bracket_phase as ph, b.participant_a_id as a, b.participant_b_id as b, b.winner_participant_id as w
  from public.event_tiebreak_bracket_matches b
  where b.group_id in (select g.id from public.event_tiebreak_groups g join ev on ev.id = g.event_id)
),
ev_v as (
  select ev.id as event_id, ev.name, ev.status, ev.champion_user_id, ev.champion_decided_by,
    (ev.competition_format = 'round_robin' and ev.top_size is null and coalesce(ev.match_format, 'bo3') <> 'bo2') as aplica,
    (select count(*) from fx where fx.event_id = ev.id and fx.elig)::int as n_elig,
    (select count(*) from fx where fx.event_id = ev.id and fx.tied)::int as n_tied,
    (select pid from fx where fx.event_id = ev.id and fx.ord = 1) as first_pid,
    case
      when grp.id is null then 'declarado'
      when grp.group_type = 'fourth_place' and grp.group_origin = 'round_robin_first_place' then 'desempate_1er_puesto'
      else 'otro'
    end as modo,
    case when grp.id is null then 'sin grupo de desempate'
         else format('grupo %s/%s/%s ronda %s', grp.group_type, grp.group_origin, grp.status, coalesce(grp.round_number::text, '-')) end as grupo_txt
  from ev left join grp on grp.event_id = ev.id
),
champ as (
  select v.event_id,
    case
      when not v.aplica then null
      when v.champion_decided_by = 'tiebreak' and v.champion_user_id is not null
        then (select pl.pid from pl where pl.event_id = v.event_id and pl.user_id = v.champion_user_id limit 1)
      when v.n_elig > 0 and v.n_tied = 1 then v.first_pid
    end as pid
  from ev_v v
),
dec as (
  select c.event_id, c.pid, 1 as pos from champ c where c.pid is not null
  union all
  select g.event_id, case when f.w = f.a then f.b else f.a end, 2
  from grp g
  join ev_v v on v.event_id = g.event_id and v.modo = 'desempate_1er_puesto'
  join champ c on c.event_id = g.event_id and c.pid is not null
  join lateral (select * from bm_all b where b.group_id = g.id and b.ph = 'final' limit 1) f on f.w is not null
  union all
  select g.event_id, case when s.w = s.a then s.b else s.a end, 3
  from grp g
  join ev_v v on v.event_id = g.event_id and v.modo = 'desempate_1er_puesto'
  join champ c on c.event_id = g.event_id and c.pid is not null
  join bm_all s on s.group_id = g.id and s.ph = 'semi' and s.w is not null
  where (select count(*) from bm_all x where x.group_id = g.id and x.ph = 'semi') in (1, 2)
    and (select count(*) from bm_all x where x.group_id = g.id and x.ph = 'semi')
      = (select count(*) from bm_all x where x.group_id = g.id and x.ph = 'semi' and x.w is not null)
),
pool as (
  select r.event_id, r.pid,
    case when r.bo3c <= 0 then -1::numeric else r.bo3w::numeric / r.bo3c end as k
  from rk r
  join champ c on c.event_id = r.event_id and c.pid is not null
  join ev_v v on v.event_id = r.event_id and v.modo in ('declarado', 'desempate_1er_puesto')
  where not exists (select 1 from dec d where d.event_id = r.event_id and d.pid = r.pid)
),
tier as (
  select pool.*, dense_rank() over (partition by event_id order by k desc) as t from pool
),
fill as (
  select t.event_id, t.pid,
    case
      when not exists (select 1 from dec d where d.event_id = t.event_id and d.pos = 2) and t.t = 1 then 2
      when not exists (select 1 from dec d where d.event_id = t.event_id and d.pos = 3)
        and t.t = (case when exists (select 1 from dec d where d.event_id = t.event_id and d.pos = 2) then 1 else 2 end) then 3
    end as pos
  from tier t
),
cp as (
  select event_id, pid, pos from dec
  union all
  select event_id, pid, pos from fill where pos is not null
),
dbs as (
  select pl.event_id, pl.pid,
    (select count(distinct pr.id) from pr where pr.w = pl.pid)::int as won,
    (select count(distinct pr.id) from pr where (pr.a = pl.pid or pr.b = pl.pid) and (pr.w is not null or pr.dr))::int as played
  from pl join champ c on c.event_id = pl.event_id and c.pid is not null
  where pl.left_event_at is null and pl.pid <> c.pid
),
dg as (
  select distinct on (g.event_id) g.id, g.event_id
  from public.event_tiebreak_groups g join ev on ev.id = g.event_id
  where g.group_type = 'fourth_place' and g.group_origin = 'round_robin_first_place' and g.status = 'resolved'
  order by g.event_id, g.round_number desc
),
dt as (
  select case when b.w = b.a then b.b else b.a end as pid, dg.event_id,
         min(case b.ph when 'final' then 1 else 2 end) as tier
  from dg join bm_all b on b.group_id = dg.id
  where b.ph in ('semi', 'final') and b.w is not null
  group by 1, 2
),
dbrank as (
  select d.event_id, d.pid,
    dense_rank() over (
      partition by d.event_id
      order by (case when d.played > 0 then d.won::numeric / d.played else 0 end) desc, coalesce(dt.tier, 0) asc
    ) as pos_rank
  from dbs d left join dt on dt.pid = d.pid and dt.event_id = d.event_id
),
dbpos as (
  select event_id, pid, 1 as pos from champ where pid is not null
  union all
  select event_id, pid, (pos_rank + 1)::int from dbrank where pos_rank <= 2
),
cfg as (
  select ev.id as event_id,
    (select id from public.point_configs where is_default) as eterna,
    s.point_config_id as season_cfg,
    (s.id is not null) as hay_temporada
  from ev
  left join public.v_event_season ves on ves.event_id = ev.id
  left join public.seasons s on s.id = ves.season_id
)
select
  v.name as evento,
  v.status as estado,
  case
    when not v.aplica then 'NO APLICA (BO2, top o copa): este diagnóstico no lo reproduce'
    when v.champion_decided_by = 'tiebreak' and v.champion_user_id is not null
      then 'CONCLUYE con el campeón ya definido por desempate'
    when v.n_elig = 0 then 'NO CONCLUIBLE: "Sin datos suficientes" (nadie llega al umbral)'
    when v.n_tied > 1 then 'NO CONCLUIBLE: "Empate máximo por el primer lugar" (' || v.n_tied || ' empatados en los 5 criterios)'
    else 'CONCLUIBLE: el empate se rompe, campeón ' || (select nm from pl where pl.pid = v.first_pid)
  end as veredicto,
  v.grupo_txt as desempate_en_base,
  f.ord as orden,
  f.nm as jugador,
  case when f.left_event_at is not null then 'se fue' else '' end as nota,
  f.elig as elegible,
  f.umbral as umbral_cruces,
  f.bo3w as "1_cruces_ganados",
  f.bo3c as cruces_jugados,
  round(f.wr::numeric, 4) as "2_winrate_bo3",
  f.mw as partidas_ganadas,
  f.mc as partidas_jugadas,
  round(f.mwr::numeric, 4) as "3_winrate_partidas",
  round(f.omw::numeric, 4) as "4_omw",
  round(f.ogw::numeric, 4) as "5_ogw",
  f.tied as empatado_con_el_1ro,
  (select min(pos) from cp where cp.pid = f.pid) as podio_cliente,
  (select pos from dbpos x where x.pid = f.pid) as pos_base,
  public.workspace_ranking_points(f.n, (select pos from dbpos x where x.pid = f.pid), coalesce(c.season_cfg, c.eterna)) as pts_temporada,
  public.workspace_ranking_points(f.n, (select pos from dbpos x where x.pid = f.pid), c.eterna) as pts_global,
  case when c.hay_temporada then 'config de la temporada' else 'sin fila de temporada: se usa la eterna' end as config_temporada
from fx f
join ev_v v on v.event_id = f.event_id
join cfg c on c.event_id = f.event_id
order by v.name, f.ord nulls last, f.nm;
