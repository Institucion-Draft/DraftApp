-- Fase 3 - VERIFICACION DE SOLO LECTURA: los 3 eventos del escenario a la vez (f6a5e700-...-0001, 0002 y 0003), sin cambiar ningun id.
-- Pegar entero en el SQL Editor y ejecutar. NO modifica ningun dato: solo crea 4 funciones TEMPORALES (esquema pg_temp, desaparecen
-- al cerrar la sesion) que repiten la cascada de desempate de la app (podium.ts, resolveTieGroup) y un SELECT final.
--
-- Cascada, en orden (la columna "desempate_por" dice en cual se separo cada jugador de los que tenia alrededor):
--   1) victorias  2) enfrentamiento directo entre los empatados  3) winrate de partidas (solo si hay partidas cargadas)
--   4) calidad de rivales (suma de victorias de a quienes le gano, sin contar a los propios empatados; elige solo al mejor y repite con el resto)
--   5) sorteo estable (hash del id) si ni asi se distinguen.
--
-- Si el desempate del 1er puesto ya esta armado (la app lo arma al abrir el evento), disputan SOLO los del grupo (4 como maximo):
-- los demas empatados quedan CORTADOS, por debajo de todos los que disputaron (no comparten el 2do). Sin desempate armado y con 5 o mas
-- empatados, la proyeccion es la de "dar por concluido" (1ro + el resto compartiendo el 2do).
-- Resultado: una fila por jugador de cada evento, con su PUESTO FINAL ya resuelto.
--   * Evento concluido: el puesto real que paga la app (v_event_final_positions), fuente = "real (concluido)".
--   * Evento en juego: el puesto que quedaria si se da por concluido AHORA (el mejor de la cascada gana todo cruce), fuente = "proyectado".
--       - 5 o mas empatados por el 1er puesto: el mejor de la cascada es 1ro y TODOS los demas empatados comparten el 2do.
--       - 2 a 4 empatados: se simula el desempate con el mejor sembrado ganando (1ro, 2do, y los perdedores de semi comparten el 3ro).
--       - Los que tienen menos victorias quedan por debajo, en orden de victorias (los que empatan comparten puesto).
--     Si en el evento 1 se juega el desempate de verdad, el 1ro, 2do y 3ro dependen de los cruces: esta consulta, una vez concluido, muestra el real.

create or replace function pg_temp.rr_hash(p text) returns bigint language plpgsql immutable as $f$
declare h bigint := 0; i integer;
begin
  for i in 1..length(p) loop   -- igual que stableHash de la app: h = (h*31 + código) con 32 bits con signo
    h := h * 31 + ascii(substr(p, i, 1));
    h := ((h + 2147483648) % 4294967296 + 4294967296) % 4294967296 - 2147483648;
  end loop;
  return h;
end;
$f$;

create or replace function pg_temp.rr_wr(p_event uuid, p_pid uuid) returns numeric language sql stable as $f$
  with m as (
    select p.id pairing, p.participant_a_id a, p.participant_b_id b, m.winner_participant_id w
    from public.matches m join public.pairings p on p.id = m.pairing_id
    where p.event_id = p_event and coalesce(m.is_walkover, false) = false and m.status = 'completed'
      and m.match_type in ('draft', 'final') and m.winner_participant_id is not null
      and (p.participant_a_id = p_pid or p.participant_b_id = p_pid))
  select case when count(*) = 0 then 0 else count(*) filter (where w = p_pid)::numeric / count(*) end from m;
$f$;

create or replace function pg_temp.rr_resolve(p_event uuid, p_group uuid[], out p_order uuid[], out p_lvl text[])
language plpgsql stable as $f$
declare
  v_n integer := coalesce(array_length(p_group, 1), 0);
  v_pids uuid[] := '{}'; v_ips integer[] := '{}';
  v_pid uuid; v_ip integer; v_key integer; v_bucket uuid[]; v_sub record;
  v_tier uuid[]; v_last numeric; v_wr numeric;
begin
  p_order := '{}'; p_lvl := '{}';
  if v_n = 0 then return; end if;
  if v_n = 1 then p_order := p_group; p_lvl := array['único']; return; end if;

  -- 2) enfrentamiento directo: puntos contra rivales del propio grupo
  foreach v_pid in array p_group loop
    select count(*) into v_ip from public.pairings pr
    where pr.event_id = p_event and pr.official_winner_participant_id = v_pid
      and pr.participant_a_id = any (p_group) and pr.participant_b_id = any (p_group);
    v_pids := v_pids || v_pid; v_ips := v_ips || v_ip;
  end loop;

  for v_key in select distinct x from unnest(v_ips) x order by x desc loop
    v_bucket := array(select v_pids[i] from generate_subscripts(v_pids, 1) i where v_ips[i] = v_key order by v_pids[i]);
    if array_length(v_bucket, 1) = 1 then
      p_order := p_order || v_bucket; p_lvl := p_lvl || ('enfrentamiento directo (' || v_key || ' victoria(s) entre los empatados)');
    elsif array_length(v_bucket, 1) = v_n then
      -- ciclo: 3) winrate de partidas en tiers, 4) calidad de rivales, 5) sorteo
      v_last := null; v_tier := '{}';
      foreach v_pid in array array(select b from unnest(v_bucket) b order by pg_temp.rr_wr(p_event, b) desc, b) loop
        v_wr := pg_temp.rr_wr(p_event, v_pid);
        if v_last is not null and abs(v_last - v_wr) >= 1e-9 then
          -- cerrar el tier anterior
          if array_length(v_tier, 1) = 1 then p_order := p_order || v_tier; p_lvl := p_lvl || 'winrate de partidas'::text;
          else
            select * into v_sub from pg_temp.rr_tier(p_event, v_tier, v_bucket); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
          end if;
          v_tier := '{}';
        end if;
        v_tier := v_tier || v_pid; v_last := v_wr;
      end loop;
      if array_length(v_tier, 1) = 1 then p_order := p_order || v_tier; p_lvl := p_lvl || 'winrate de partidas'::text;
      else
        select * into v_sub from pg_temp.rr_tier(p_event, v_tier, v_bucket); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
      end if;
    else
      select * into v_sub from pg_temp.rr_resolve(p_event, v_bucket); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
    end if;
  end loop;
end;
$f$;

-- Un tier del ciclo: elige UNO por calidad de rivales (o sorteo) y repite con el resto.
create or replace function pg_temp.rr_tier(p_event uuid, p_tier uuid[], p_bucket uuid[], out p_order uuid[], out p_lvl text[])
language plpgsql stable as $f$
declare
  v_pid uuid; v_q numeric; v_best uuid; v_bestq numeric := null; v_ntop integer := 0; v_sub record; v_rest uuid[];
begin
  foreach v_pid in array p_tier loop
    -- puntos totales de los rivales a los que le ganó, sin contar a los del propio ciclo
    select coalesce(sum((select count(*) from public.pairings p2 where p2.event_id = p_event and p2.official_winner_participant_id = o.id)), 0) into v_q
    from (select case when pr.participant_a_id = v_pid then pr.participant_b_id else pr.participant_a_id end id
          from public.pairings pr
          where pr.event_id = p_event and pr.official_winner_participant_id = v_pid) o
    where not (o.id = any (p_bucket));
    if v_bestq is null or v_q > v_bestq then v_best := v_pid; v_bestq := v_q; v_ntop := 1;
    elsif v_q = v_bestq then
      v_ntop := v_ntop + 1;
      if pg_temp.rr_hash(v_pid::text) < pg_temp.rr_hash(v_best::text) then v_best := v_pid; end if;
    end if;
  end loop;
  p_order := array[v_best];
  p_lvl := array[case when v_ntop = 1 then 'calidad de rivales (' || v_bestq || ' pts de los rivales vencidos)'
                      else 'sorteo estable (hash): igual calidad de rivales (' || v_bestq || ') que ' || (v_ntop - 1) || ' más' end];
  v_rest := array(select b from unnest(p_tier) b where b <> v_best);
  if array_length(v_rest, 1) = 1 then
    p_order := p_order || v_rest; p_lvl := p_lvl || 'por descarte (último que queda del ciclo)'::text;
  elsif array_length(v_rest, 1) > 1 then
    select * into v_sub from pg_temp.rr_resolve(p_event, v_rest); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
  end if;
end;
$f$;

with ev as (
  select id, row_number() over (order by id) n
  from public.draft_events
  where id in ('f6a5e700-0000-4000-8000-000000000001', 'f6a5e700-0000-4000-8000-000000000002', 'f6a5e700-0000-4000-8000-000000000003')),
pts as (   -- victorias de cada jugador activo
  select ev.id eid, ep.id pid, ep.user_id, count(pr.id)::int w
  from ev join public.event_participants ep on ep.event_id = ev.id and ep.role = 'player' and ep.left_event_at is null
  left join public.pairings pr on pr.event_id = ev.id and pr.official_winner_participant_id = ep.id
  group by ev.id, ep.id, ep.user_id),
buckets as (select eid, w, array_agg(pid order by pid) g from pts group by eid, w),
resolved as (select b.eid, b.w, r.p_order, r.p_lvl from buckets b, lateral pg_temp.rr_resolve(b.eid, b.g) r),
flat as (
  select r.eid, row_number() over (partition by r.eid order by r.w desc, o.ord)::int pos, r.w, o.pid,
         case when o.lvl = 'unico' or o.lvl = 'único' then 'victorias: unico con ' || r.w else o.lvl end lvl
  from resolved r, unnest(r.p_order, r.p_lvl) with ordinality o(pid, lvl, ord)),
top as (select eid, max(w) wmax from flat group by eid),
-- Desempate del 1er puesto ya armado (activo o resuelto): disputan SOLO los que estan en el grupo; el resto de los empatados es el "cortado".
fpg as (
  select distinct on (g.event_id) g.id gid, g.event_id eid
  from public.event_tiebreak_groups g
  where g.event_id in (select id from ev) and g.group_origin = 'round_robin_first_place' and g.status in ('active', 'resolved')
  order by g.event_id, g.round_number desc),
fpm as (select fpg.eid, gp.participant_id pid, gp.seed from fpg join public.event_tiebreak_group_participants gp on gp.group_id = fpg.gid),
f1 as (
  select f.*, (case when exists (select 1 from fpg where fpg.eid = f.eid) then exists (select 1 from fpm where fpm.eid = f.eid and fpm.pid = f.pid)
                    else f.w = t.wmax end) as tied,
         (select m.seed from fpm m where m.eid = f.eid and m.pid = f.pid) as seed,
         (f.w = t.wmax and exists (select 1 from fpg where fpg.eid = f.eid) and not exists (select 1 from fpm where fpm.eid = f.eid and fpm.pid = f.pid)) as cortado
  from flat f join top t on t.eid = f.eid),
f2 as (   -- marca a los que disputan el 1er puesto y cuantos son; rk = orden dentro del grupo (siembra si hay desempate armado, si no la cascada)
  select f.*, count(*) filter (where f.tied) over (partition by f.eid) as n_tied,
         row_number() over (partition by f.eid order by (not f.tied), coalesce(f.seed, f.pos), f.pos)::int as rk
  from f1 f),
proj_tied as (   -- puesto proyectado de los empatados
  select f.eid, f.pid,
         case when f.n_tied = 1 then 1
              when f.n_tied >= 5 then case when f.rk = 1 then 1 else 2 end
              when f.n_tied = 4 then case when f.rk = 1 then 1 when f.rk = 2 then 2 else 3 end
              else f.rk end as puesto
  from f2 f where f.tied),
base as (select eid, max(puesto) mx from proj_tied group by eid),
proj_rest as (   -- el resto, por victorias (dense), a continuacion del grupo empatado
  select f.eid, f.pid, b.mx + dense_rank() over (partition by f.eid order by f.w desc) as puesto
  from f2 f join base b on b.eid = f.eid where not f.tied),
proj as (select * from proj_tied union all select * from proj_rest),
real as (
  select fp.event_id eid, fp.user_id, fp.position::int puesto from public.v_event_final_positions fp
  where fp.event_id in (select id from ev)),
fin as (
  select f.eid, f.pid, f.pos, f.w, f.lvl, f.tied, f.cortado, f.n_tied, ep.user_id,
         coalesce(r.puesto, pr.puesto) as puesto,
         (r.puesto is not null) as es_real,
         (select de.status from public.draft_events de where de.id = f.eid) as estado
  from f2 f
  join public.event_participants ep on ep.id = f.pid
  left join real r on r.eid = f.eid and r.user_id = ep.user_id
  join proj pr on pr.eid = f.eid and pr.pid = f.pid)
select ev.n as evento_n,
       case ev.n when 1 then 'JUGAR el desempate (7 jug.)' when 2 then 'DAR POR CONCLUIDO (8 jug.)' else 'CONTROL 4 empatados (6 jug.)' end as evento,
       coalesce(u.display_name, '?') as jugador,
       f.w as victorias,
       f.puesto as puesto_final,
       (f.puesto || case when f.puesto = 1 then 'ro' when f.puesto = 2 then 'do' when f.puesto = 3 then 'ro' else 'to' end || ' puesto') ||
       case when count(*) over (partition by f.eid, f.puesto) > 1 then ' (compartido con ' || (count(*) over (partition by f.eid, f.puesto) - 1) || ' mas)' else '' end ||
       case when f.cortado then ' - CORTADO: por debajo de los que disputaron' when not f.tied then ' - por debajo del grupo empatado' else '' end as puesto_texto,
       case when f.es_real then 'real (' || f.estado || ')' else 'proyectado (si se concluye ahora)' end as fuente,
       case when f.tied then 'empatado por el 1er puesto (' || f.pos || ' en la cascada)'
            when f.cortado then 'empatado, pero CORTADO: no disputa el desempate (' || f.pos || ' en la cascada)'
            else 'no (menos victorias)' end as empate_por_el_1o,
       f.lvl as desempate_por
from fin f
join ev on ev.id = f.eid
left join public.users u on u.id = f.user_id
order by ev.n, f.puesto, f.pos;
