-- prueba-resumen-temporada.sql  (SOLO ASCII a proposito: se puede copiar sin cuidado de codificacion)
-- Prueba manual del RPC public.season_recap (migracion 0165). Correr en el SQL Editor como postgres, un bloque por vez.
-- No escribe nada: solo lee. Primero aplicar la 0165.
--
-- Como se simula la sesion: auth.uid() lee el claim "sub" del JWT. Se fija con set_config(..., true) (vale solo dentro de la transaccion),
-- por eso cada bloque va con begin/rollback. Reemplazar <WS_NAME> y <USER_ID> donde corresponda.

-- ============================== BLOQUE 1: ubicar workspace, temporada, un organizador y un miembro NO organizador ==============================
select w.id as workspace_id, w.name as workspace, s.season_id, s.name as season, s.phase, s.closed_at,
       (select user_id from public.workspace_members m where m.workspace_id = w.id and m.role = 'organizer' order by user_id limit 1) as organizador,
       (select user_id from public.workspace_members m where m.workspace_id = w.id and m.role <> 'organizer' order by user_id limit 1) as miembro
from public.workspaces w
join public.v_seasons s on s.workspace_id = w.id
where w.deleted_at is null
order by s.starts_at desc
limit 10;

-- ============================== BLOQUE 2: temporada EN CURSO, sin preview -> available=false (sin datos) ==============================
-- Esperado: {"available": false, "season_id": ..., "season_name": ..., "closed_at": null, "closes_at": null}
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<USER_ID_ORGANIZADOR>', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.season_recap('<SEASON_ID>'::uuid, false);
rollback;

-- ============================== BLOQUE 3: PREVIEW como organizador -> available=true, preview=true ==============================
-- Revisar a ojo: ranking (solo jugadores con participaciones), pairs (solo pares con >= 8 partidas), longest (<= 5, 1..240 min).
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<USER_ID_ORGANIZADOR>', 'role', 'authenticated')::text, true);
set local role authenticated;
select jsonb_pretty(public.season_recap('<SEASON_ID>'::uuid, true));
rollback;

-- ============================== BLOQUE 4: PREVIEW como miembro NO organizador -> se IGNORA (igual que el BLOQUE 2) ==============================
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<USER_ID_MIEMBRO>', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.season_recap('<SEASON_ID>'::uuid, true) ->> 'available' as available;   -- 'false'
rollback;

-- ============================== BLOQUE 5: quien NO es miembro del workspace -> error 42501 ==============================
-- Usar el id de un usuario de OTRO workspace (o uno cualquiera que no este en este).
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<USER_ID_AJENO>', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.season_recap('<SEASON_ID>'::uuid, false);   -- ERROR: season_recap: no sos miembro del workspace
rollback;

-- ============================== BLOQUE 6: temporada CERRADA, dentro y fuera de ventana (21 dias) ==============================
-- Elegir una temporada con closed_at. Dentro de ventana: available=true y closes_at = closed_at + 21 dias.
-- Para ver "fuera de ventana" SIN tocar datos reales: mirar closes_at del resultado y comparar con now():
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<USER_ID_MIEMBRO>', 'role', 'authenticated')::text, true);
set local role authenticated;
select r ->> 'available' as available, r ->> 'closed_at' as closed_at, r ->> 'closes_at' as closes_at, now() as ahora
from (select public.season_recap('<SEASON_ID_CERRADA>'::uuid, false) as r) t;
rollback;

-- ============================== BLOQUE 7: contraste de conteos (como postgres, sin sesion) ==============================
-- a) Eventos de la temporada (debe coincidir con total_events):
select count(*) as total_events
from public.v_event_season es join public.draft_events de on de.id = es.event_id
where es.season_id = '<SEASON_ID>'::uuid and de.is_official and de.deleted_at is null
  and de.event_type <> 'two_headed_giant' and de.status <> 'cancelled';
-- b) Pares con >= 8 partidas (venganzas incluidas), para comparar con "pairs":
with ev as (
  select de.id as event_id from public.v_event_season es join public.draft_events de on de.id = es.event_id
  where es.season_id = '<SEASON_ID>'::uuid and de.is_official and de.deleted_at is null
    and de.event_type <> 'two_headed_giant' and de.status <> 'cancelled'
), g as (
  select least(a.user_id, b.user_id) ua, greatest(a.user_id, b.user_id) ub, count(*) n
  from public.matches m
  join public.pairings p on p.id = m.pairing_id join ev on ev.event_id = p.event_id
  join public.event_participants a on a.id = p.participant_a_id and a.role = 'player'
  join public.event_participants b on b.id = p.participant_b_id and b.role = 'player'
  where m.status = 'completed' and m.winner_participant_id is not null and m.is_walkover is not true
    and m.match_type in ('draft', 'tiebreak', 'final', 'revenge')
  group by 1, 2
)
select * from g where n >= 8 order by n desc;
