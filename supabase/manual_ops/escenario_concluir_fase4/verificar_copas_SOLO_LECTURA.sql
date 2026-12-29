-- Fase 4 (Copa) — VERIFICACIÓN DE SOLO LECTURA de las 4 Copas del escenario (f4a5e700-…-0001 a 0004).
-- No modifica nada: es un SELECT. Pegar en el SQL Editor DESPUÉS de concluir cada copa desde la app.
-- Devuelve, por copa, las posiciones CONGELADAS (event_concluded_positions) con su puntaje:
--   * copa principal: posiciones 1, 2, 3 (los empates comparten número; el 3º puede faltar = vacante);
--   * Copa Consuelo: 1001 / 1002 / 1003 -> columna "copa" = Consuelo y "puesto" 1 / 2 / 3, puntos fijos 3 / 1 / 1.
-- "puntos" de la principal salen de la config de puntos de la temporada donde cae el evento (columna temporada).
-- Una copa trunca (sin semis) o todavía no concluida no tiene filas: aparece una línea con "sin posiciones congeladas".

with ev as (
  select de.id, de.name, de.status, de.workspace_id, de.champion_user_id,
         (select count(*) from public.event_participants ep where ep.event_id = de.id) as jugadores,
         (select max(c.starts_at) from public.season_calendar c where c.starts_at <= coalesce(de.draft_started_at, de.scheduled_for)) as temp_inicio
  from public.draft_events de
  where de.id in ('f4a5e700-0000-4000-8000-000000000001', 'f4a5e700-0000-4000-8000-000000000002',
                  'f4a5e700-0000-4000-8000-000000000003', 'f4a5e700-0000-4000-8000-000000000004')
)
select ev.name as evento,
       ev.status as estado,
       (select c.name from public.season_calendar c where c.starts_at = ev.temp_inicio) as temporada,
       case when p.position is null then '—'
            when p.position > 1000 then 'Consuelo' else 'Principal' end as copa,
       case when p.position is null then null
            when p.position > 1000 then p.position - 1000 else p.position end as puesto,
       coalesce(u.display_name, u.username) as jugador,
       case when p.position is null then null
            else public.workspace_ranking_points(ev.jugadores::integer, p.position, s.point_config_id) end as puntos,
       case when p.position is null then 'sin posiciones congeladas (trunca o sin concluir)'
            when ev.champion_user_id = p.user_id then 'campeón' end as nota
from ev
left join public.event_concluded_positions p on p.event_id = ev.id
left join public.users u on u.id = p.user_id
left join public.seasons s on s.workspace_id = ev.workspace_id and s.starts_at = ev.temp_inicio
order by ev.name, (p.position > 1000) nulls first, p.position, jugador;
