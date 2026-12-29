-- Verificación de la 0183 (fase 1: posiciones congeladas + candado). SOLO LECTURA: pegar y ejecutar en el SQL Editor.

-- 1) Todo evento concluido (no 2HG) debería estar congelado.
select count(*) filter (where positions_frozen_at is not null) as congelados,
       count(*) filter (where positions_frozen_at is null)     as sin_congelar_esperado_0
from public.draft_events
where status = 'concluded' and event_type <> 'two_headed_giant' and deleted_at is null;

-- 2) Lo que paga hoy la vista pública tiene que ser IGUAL a lo que pagaba la cuenta viva (esperado: 0 filas).
(select event_id, user_id, position from public.v_event_final_positions_computed c
  join public.draft_events d on d.id = c.event_id and d.status = 'concluded'
 except
 select event_id, user_id, position from public.v_event_final_positions)
union all
(select event_id, user_id, position from public.v_event_final_positions p
  join public.draft_events d on d.id = p.event_id and d.status = 'concluded'
 except
 select event_id, user_id, position from public.v_event_final_positions_computed);

-- 3) Eventos concluidos que quedaron SIN puntos (truncos o sin posiciones): para revisar a ojo.
select d.id, d.name, d.competition_format, d.event_ended_at
from public.draft_events d
where d.status = 'concluded' and d.event_type <> 'two_headed_giant' and d.deleted_at is null
  and not exists (select 1 from public.event_concluded_positions p where p.event_id = d.id)
order by d.event_ended_at desc nulls last;

-- PRUEBA MANUAL (en un evento sandbox, no oficial):
--   a) concluirlo desde la app; b) intentar cargar un resultado en un cruce pendiente: tiene que fallar con
--      "El evento está concluido"; c) para reabrirlo (corrección a mano):
--        update public.draft_events set status = 'playing' where id = '<evento>';
--      eso descongela y borra sus posiciones guardadas; al volver a concluir se congelan de nuevo.
