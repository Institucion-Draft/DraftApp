-- verificacion-empates.sql  (SOLO LECTURA, solo ASCII). Pegar ENTERO en el SQL Editor y correr: devuelve UNA tabla.
-- Columnas: chequeo, jugador, fuente, valor, esperado, ok.  ok vacio = fila informativa (no hay contra que comparar).
-- "esperado" se calcula desde las tablas base (pairings, matches, bracket), sin usar las vistas que se prueban.
-- Correr ANTES de aplicar 0167/0168/0169 (hay filas en false) y DESPUES, y comparar las filas "puntos", "posicion",
-- "medallas" y "huella de puntos". Requiere season_recap (0165) y el esquema de analytics (0155).
-- Para las filas de analytics, correr antes: select analytics_private.refresh_analytics();

select set_config('request.jwt.claim.sub', '24b8c74b-dfeb-4446-a98f-1b1e4c672dfc', true),
       set_config('request.jwt.claims', '{"sub":"24b8c74b-dfeb-4446-a98f-1b1e4c672dfc","role":"authenticated"}', true);

with cfg as (
  select '75e0a711-3d81-4559-b0df-a389cf686f65'::uuid as season_id,
         '804dbb96-c97d-4be5-a017-691657d5ece0'::uuid as workspace_id
), yo as (
  select u.id as user_id, q.jugador
  from (values ('gri_chori'), ('Eli')) as q(jugador)
  join public.users u on u.username ilike q.jugador or u.display_name ilike q.jugador
), recap as materialized (
  select public.season_recap(c.season_id, true) as j from cfg c
), ev as (   -- eventos oficiales, no borrados, sin 2HG del workspace
  select de.id, de.status, coalesce(es.season_id = c.season_id, false) as en_temporada
  from cfg c
  join public.draft_events de on de.workspace_id = c.workspace_id
  left join public.v_event_season es on es.event_id = de.id
  where de.is_official and de.deleted_at is null and de.event_type <> 'two_headed_giant'
), cruces as (
  select ep.user_id, ev.id as event_id, ev.status, ev.en_temporada, 'pairing'::text as origen,
         p.participant_a_id as a_id, p.participant_b_id as b_id,
         exists (select 1 from public.matches w where w.pairing_id = p.id and w.is_walkover and w.match_type in ('draft', 'final')) as walkover,
         (p.official_draw is true) as empate,
         (p.official_winner_participant_id is not null or p.official_draw is true) as decidido,
         coalesce(p.official_winner_participant_id = ep.id, false) as ganado
  from ev
  join public.pairings p on p.event_id = ev.id and coalesce(p.stage::text, '') <> 'revenge'
  join public.event_participants ep on ep.role = 'player' and ep.id in (p.participant_a_id, p.participant_b_id)
  union all
  select ep.user_id, ev.id, ev.status, ev.en_temporada, 'bracket', bm.participant_a_id, bm.participant_b_id,
         exists (select 1 from public.matches w where w.pairing_id = bm.pairing_id and w.match_type = 'tiebreak'
                   and w.is_walkover and coalesce(w.tiebreak_round, 1) = g.round_number),
         false, bm.winner_participant_id is not null, coalesce(bm.winner_participant_id = ep.id, false)
  from ev
  join public.event_tiebreak_groups g on g.event_id = ev.id and g.status not in ('failed', 'superseded')
  join public.event_tiebreak_bracket_matches bm on bm.group_id = g.id
  join public.event_participants ep on ep.role = 'player' and ep.id in (bm.participant_a_id, bm.participant_b_id)
), jugadas as (
  select ep.user_id, ev.id as event_id, ev.status, ev.en_temporada, m.id as match_id,
         p.participant_a_id as a_id, p.participant_b_id as b_id, (m.winner_participant_id = ep.id) as ganada
  from ev
  join public.pairings p on p.event_id = ev.id
  join public.matches m on m.pairing_id = p.id and m.status = 'completed' and m.winner_participant_id is not null
    and m.is_walkover is not true and m.match_type in ('draft', 'tiebreak', 'final')
  join public.event_participants ep on ep.role = 'player' and ep.id in (p.participant_a_id, p.participant_b_id)
), base as (
  select y.user_id, al.alcance,
    (select count(*) from cruces x where x.user_id = y.user_id and x.decidido and not x.walkover and x.status <> 'cancelled'
       and (al.alcance = 'workspace' or x.en_temporada)) as ej,
    (select count(*) from cruces x where x.user_id = y.user_id and x.ganado and not x.walkover and x.status <> 'cancelled'
       and (al.alcance = 'workspace' or x.en_temporada)) as eg,
    (select count(*) from jugadas g where g.user_id = y.user_id and g.ganada and g.status <> 'cancelled'
       and (al.alcance = 'workspace' or g.en_temporada)) as pg,
    (select count(*) from jugadas g where g.user_id = y.user_id and not g.ganada and g.status <> 'cancelled'
       and (al.alcance = 'workspace' or g.en_temporada)) as pp
  from yo y cross join (values ('temporada'), ('workspace')) as al(alcance)
),
-- analytics: eventos publicados de la temporada y puesto de cada jugador
an_ev as (
  select v.event_id, v.evento_key
  from cfg c
  join public.v_event_season es on es.season_id = c.season_id
  join analytics_private.v_eventos_validos v on v.event_id = es.event_id
), an_yo as (
  select y.user_id, y.jugador, pp.pos
  from yo y
  join analytics_private.player_alias pa on pa.user_id = y.user_id
  join analytics_private.player_pos pp on pp.alias_n = pa.alias_n
), an_excluidos as (
  select ep.id from analytics_private.player_optout o join public.event_participants ep on ep.user_id = o.user_id
), an_cruces_wo as (   -- partidas de cruces con walkover: analytics no las publica
  select b.match_id from analytics_private.v_partidas_base b
  join analytics_private.v_enfrentamientos_base cz on cz.enf_key = b.enf_key
  where cz.es_walkover
), an_base as (   -- lo que analytics DEBERIA publicar
  select y.user_id,
    (select count(*) from cruces x join an_ev a on a.event_id = x.event_id
       where x.user_id = y.user_id and x.decidido and not x.walkover
         and not exists (select 1 from an_excluidos z where z.id in (x.a_id, x.b_id))) as ej,
    (select count(*) from cruces x join an_ev a on a.event_id = x.event_id
       where x.user_id = y.user_id and x.ganado and not x.walkover
         and not exists (select 1 from an_excluidos z where z.id in (x.a_id, x.b_id))) as eg,
    (select count(*) from jugadas g join an_ev a on a.event_id = g.event_id
       where g.user_id = y.user_id and g.ganada
         and not exists (select 1 from an_excluidos z where z.id in (g.a_id, g.b_id))
         and g.match_id not in (select match_id from an_cruces_wo)) as pg,
    (select count(*) from jugadas g join an_ev a on a.event_id = g.event_id
       where g.user_id = y.user_id and not g.ganada
         and not exists (select 1 from an_excluidos z where z.id in (g.a_id, g.b_id))
         and g.match_id not in (select match_id from an_cruces_wo)) as pp
  from an_yo y
), fuentes as (
  select y.jugador, 'v_season_player_stats'::text as fuente,
         t.pairings_won::bigint as eg, (t.pairings_won + t.pairings_lost)::bigint as ej,
         t.draft_matches_won::bigint as pg, t.draft_matches_lost::bigint as pp,
         b.eg as x_eg, b.ej as x_ej, b.pg as x_pg, b.pp as x_pp
  from yo y cross join cfg c
  join base b on b.user_id = y.user_id and b.alcance = 'temporada'
  left join public.v_season_player_stats t on t.season_id = c.season_id and t.user_id = y.user_id
  union all
  select y.jugador, 'v_player_workspace_stats (historial)',
         w.pairings_won, (w.pairings_won + w.pairings_lost), w.draft_matches_won, w.draft_matches_lost,
         b.eg, b.ej, b.pg, b.pp
  from yo y cross join cfg c
  join base b on b.user_id = y.user_id and b.alcance = 'workspace'
  left join public.v_player_workspace_stats w on w.workspace_id = c.workspace_id and w.user_id = y.user_id
  union all
  select y.jugador, 'season_recap',
         (w.x ->> 'pairings_won')::bigint, (w.x ->> 'pairings_won')::bigint + (w.x ->> 'pairings_lost')::bigint,
         (w.x ->> 'games_won')::bigint, (w.x ->> 'games_lost')::bigint,
         b.eg, b.ej, b.pg, b.pp
  from yo y cross join recap r
  join base b on b.user_id = y.user_id and b.alcance = 'temporada'
  left join lateral (select e as x from jsonb_array_elements(r.j -> 'winrate') e where e ->> 'user_id' = y.user_id::text) w on true
  union all
  select y.jugador, 'analytics',
    (select count(*) from analytics.enfrentamientos e join an_ev a on a.evento_key = e.evento_id where e.ganador_id = y.pos),
    (select count(*) from analytics.enfrentamientos e join an_ev a on a.evento_key = e.evento_id
       where y.pos in (e.jugador_a, e.jugador_b) and e.resultado in ('victoria', 'empate')),
    (select count(*) from analytics.partidas g join analytics.enfrentamientos e on e.id = g.enfrentamiento_id
       join an_ev a on a.evento_key = e.evento_id where y.pos in (g.jugador_a, g.jugador_b) and g.ganador_id = y.pos),
    (select count(*) from analytics.partidas g join analytics.enfrentamientos e on e.id = g.enfrentamiento_id
       join an_ev a on a.evento_key = e.evento_id where y.pos in (g.jugador_a, g.jugador_b) and g.ganador_id <> y.pos),
    b.eg, b.ej, b.pg, b.pp
  from an_yo y join an_base b on b.user_id = y.user_id
),
-- tabla de temporada de TODOS, ordenada como la app: puntos, copas, WRE, WRP, WRV, nombre
medallas as (
  select sp.user_id,
         count(*) filter (where sp.position = 1) as m1,
         count(*) filter (where sp.position = 2) as m2,
         count(*) filter (where sp.position = 3) as m3
  from cfg c join public.v_season_positions sp on sp.season_id = c.season_id
  group by sp.user_id
), tabla as (
  select coalesce(u.display_name, u.username) as jugador,
         coalesce(p.points, 0) as puntos,
         coalesce(m.m1, 0) || '/' || coalesce(m.m2, 0) || '/' || coalesce(m.m3, 0) as medallas,
         row_number() over (order by coalesce(p.points, 0) desc, coalesce(m.m1, 0) desc,
           coalesce(round(100.0 * t.pairings_won / nullif(t.pairings_won + t.pairings_lost, 0)), -1) desc,
           coalesce(round(100.0 * t.draft_matches_won / nullif(t.draft_matches_won + t.draft_matches_lost, 0)), -1) desc,
           coalesce(round(100.0 * t.revenge_matches_won / nullif(t.revenge_matches_won + t.revenge_matches_lost, 0)), -1) desc,
           lower(coalesce(u.display_name, u.username))) as posicion
  from cfg c
  join public.v_season_player_stats t on t.season_id = c.season_id
  join public.users u on u.id = t.user_id
  left join public.v_season_points p on p.season_id = c.season_id and p.user_id = t.user_id
  left join medallas m on m.user_id = t.user_id
),
filas(orden, sub, chequeo, jugador, fuente, valor, esperado) as (
  select 0, 0, 'jugador encontrado', q.jugador, 'users', (select count(*) from yo where yo.jugador = q.jugador)::text, '1'
  from (values ('gri_chori'), ('Eli')) as q(jugador)
  union all
  select 1, 0, k.chequeo, f.jugador, f.fuente, k.valor, k.esperado
  from fuentes f
  cross join lateral (values
    ('1 enfrentamientos ganados/jugados', f.eg || '/' || f.ej, f.x_eg || '/' || f.x_ej),
    ('2 winrate de enfrentamientos', coalesce(round(100.0 * f.eg / nullif(f.ej, 0))::text || '%', '-'),
                                     coalesce(round(100.0 * f.x_eg / nullif(f.x_ej, 0))::text || '%', '-')),
    ('3 partidas ganadas-perdidas', f.pg || '-' || f.pp, f.x_pg || '-' || f.x_pp)
  ) as k(chequeo, valor, esperado)
  union all
  -- numeros de tu diagnostico (si hubo eventos nuevos desde entonces, pueden haber subido)
  select 2, 0, d.chequeo, y.jugador, 'diagnostico', d.valor::text, d.esperado::text
  from yo y
  cross join lateral (
    select '4 cruces con walkover' as chequeo,
           (select count(*) from cruces x where x.user_id = y.user_id and x.en_temporada and x.origen = 'pairing' and x.walkover) as valor,
           case y.jugador when 'Eli' then 3 else 11 end as esperado
    union all
    select '5 empates BO2 jugados',
           (select count(*) from cruces x where x.user_id = y.user_id and x.en_temporada and x.empate and not x.walkover),
           case y.jugador when 'Eli' then 2 end
    union all
    select '6 enfrentamientos jugados',
           (select b.ej from base b where b.user_id = y.user_id and b.alcance = 'temporada'),
           case y.jugador when 'Eli' then 21 else 1 end
  ) d
  union all
  select 3, 0, x.chequeo, y.jugador, 'season_recap', x.valor, x.esperado
  from yo y cross join recap r
  cross join lateral (
    select '7 participaciones (pag. 4)' as chequeo,
           (select e ->> 'events' from jsonb_array_elements(r.j -> 'winrate') e where e ->> 'user_id' = y.user_id::text) as valor,
           (select count(distinct ep.event_id)::text from public.event_participants ep join ev on ev.id = ep.event_id
              where ep.user_id = y.user_id and ep.role = 'player' and ev.en_temporada and ev.status <> 'cancelled') as esperado
    union all
    select '8 drafts del redito (pag. 2)',
           (select e ->> 'drafts' from jsonb_array_elements(r.j -> 'per_draft') e where e ->> 'user_id' = y.user_id::text),
           (select count(distinct ep.event_id)::text from public.event_participants ep join ev on ev.id = ep.event_id cross join cfg c
              where ep.user_id = y.user_id and ep.role = 'player' and ev.en_temporada
                and (ev.status in ('completed', 'concluded') or exists (select 1 from public.season_frozen_positions fp
                       where fp.season_id = c.season_id and fp.event_id = ev.id and fp.user_id = y.user_id)))
  ) x
  union all
  select 4, 0, '9 canceladas que la tabla/perfil podrian contar', y.jugador, 'base',
         (select count(*) from cruces x where x.user_id = y.user_id and x.en_temporada and x.decidido and not x.walkover and x.status = 'cancelled')::text, '0'
  from yo y
  union all
  select 5, t.posicion, 'puntos', t.jugador, 'v_season_points', t.puntos::text, null from tabla t
  union all
  select 6, t.posicion, 'posicion en la tabla', t.jugador, 'orden de la app', t.posicion::text, null from tabla t
  union all
  select 7, t.posicion, 'medallas de temporada (1ro/2do/3ro)', t.jugador, 'v_season_positions', t.medallas, null from tabla t
  union all
  select 8, 0, 'huella de puntos (igual antes y despues)', '(todos)', 'v_season_points',
         md5(coalesce(string_agg(p.user_id::text || ':' || p.points || ':' || p.prodec_points, ',' order by p.user_id), '')), null
  from cfg c join public.v_season_points p on p.season_id = c.season_id
  union all
  select 9, 0, 'conciliacion ' || cc.metrica || ': jugadores con diferencia', '(todos)', 'control_conciliacion', cc.jugadores_con_diferencia::text, '0'
  from analytics_private.control_conciliacion cc
  union all
  select 9, 0, 'conciliacion ' || cc.metrica || ': total publicado', '(todos)', 'control_conciliacion', cc.total_curado::text, cc.total_app::text
  from analytics_private.control_conciliacion cc
  union all
  select 10, 0, v.chequeo, '(todos)', 'analytics_control.verificacion', v.ok::text, 'true'
  from analytics_control.verificacion v where v.chequeo like 'conciliacion:%'
)
select chequeo, jugador, fuente, valor, esperado,
       case when esperado is null then null else valor is not distinct from esperado end as ok
from filas
order by orden, sub, jugador, chequeo, fuente;
