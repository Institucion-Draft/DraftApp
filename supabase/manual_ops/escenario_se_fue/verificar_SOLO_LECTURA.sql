-- Fase 4 ("Se fue") - VERIFICACION DE SOLO LECTURA de los 3 eventos del escenario (f7a5e700-...-0001, 0002 y 0003), sin cambiar ningun id.
-- Pegar entero en el SQL Editor y ejecutar. NO modifica ningun dato: solo crea funciones TEMPORALES (esquema pg_temp, desaparecen al cerrar
-- la sesion) que repiten la cascada de desempate de la app (podium.ts) y un SELECT final.
--
-- Una sola tabla, dos secciones (columna "seccion"):
--   A) CRUCES con alguien que se fue (todos los eventos): quien se fue y cuando, quien gano el cruce, como se resolvio (walkover / real / pendiente)
--      y el ganador ESPERADO por la regla de "se fue":
--        - si se fueron los dos: gana el que se fue DESPUES (el que se fue primero lo pierde);
--        - si se fue uno: gana el otro.
--      La columna "control" dice OK o REVISAR (REVISAR = el cruce no coincide con la regla o sigue sin resolver teniendo ya un rival fuera).
--   B) CALIDAD DE RIVALES del evento 3: los empatados por el 1er puesto, en la cascada con el RECORD REAL (sin walkovers, como la app ahora)
--      y en la cascada contando los walkovers (como era antes), para ver que cambia el orden.
--      Cascada: 1) victorias 2) enfrentamiento directo entre los empatados 3) winrate de partidas 4) calidad de rivales 5) sorteo estable (hash).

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

-- Cruce "forzado": se resolvio SOLO por walkover (alguien se fue) y no tiene ninguna partida real completada (igual que swiss_pairing_is_forced, 0186).
create or replace function pg_temp.rr_forced(p_pairing uuid) returns boolean language sql stable as $f$
  select exists (select 1 from public.matches m where m.pairing_id = p_pairing and m.is_walkover)
     and not exists (select 1 from public.matches m where m.pairing_id = p_pairing and m.status = 'completed' and not m.is_walkover);
$f$;

-- Calidad de rivales de un jugador: suma de las victorias de los rivales que vencio, sin los del propio grupo empatado.
-- p_real = true: record real (decision E): los cruces forzados no suman como rival vencido y se descuentan del rival sus victorias por walkover.
create or replace function pg_temp.rr_q(p_event uuid, p_pid uuid, p_bucket uuid[], p_real boolean) returns numeric language sql stable as $f$
  select coalesce(sum(
           (select count(*) from public.pairings p2 where p2.event_id = p_event and p2.official_winner_participant_id = o.id)
           - case when p_real then (select count(*) from public.pairings p3 where p3.event_id = p_event and p3.official_winner_participant_id = o.id and pg_temp.rr_forced(p3.id)) else 0 end
         ), 0)
  from (select case when pr.participant_a_id = p_pid then pr.participant_b_id else pr.participant_a_id end id
        from public.pairings pr
        where pr.event_id = p_event and pr.official_winner_participant_id = p_pid
          and not (p_real and pg_temp.rr_forced(pr.id))) o
  where not (o.id = any (p_bucket))
    and not exists (select 1 from public.event_participants lv where lv.id = o.id and lv.left_event_at is not null);   -- como la app: los puntos de quien se fue no cuentan
$f$;

create or replace function pg_temp.rr_resolve(p_event uuid, p_group uuid[], p_real boolean, out p_order uuid[], out p_lvl text[])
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
            select * into v_sub from pg_temp.rr_tier(p_event, v_tier, v_bucket, p_real); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
          end if;
          v_tier := '{}';
        end if;
        v_tier := v_tier || v_pid; v_last := v_wr;
      end loop;
      if array_length(v_tier, 1) = 1 then p_order := p_order || v_tier; p_lvl := p_lvl || 'winrate de partidas'::text;
      else
        select * into v_sub from pg_temp.rr_tier(p_event, v_tier, v_bucket, p_real); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
      end if;
    else
      select * into v_sub from pg_temp.rr_resolve(p_event, v_bucket, p_real); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
    end if;
  end loop;
end;
$f$;

-- Un tier del ciclo: elige UNO por calidad de rivales (o sorteo) y repite con el resto.
create or replace function pg_temp.rr_tier(p_event uuid, p_tier uuid[], p_bucket uuid[], p_real boolean, out p_order uuid[], out p_lvl text[])
language plpgsql stable as $f$
declare
  v_pid uuid; v_q numeric; v_best uuid; v_bestq numeric := null; v_ntop integer := 0; v_sub record; v_rest uuid[];
begin
  foreach v_pid in array p_tier loop
    v_q := pg_temp.rr_q(p_event, v_pid, p_bucket, p_real);
    if v_bestq is null or v_q > v_bestq then v_best := v_pid; v_bestq := v_q; v_ntop := 1;
    elsif v_q = v_bestq then
      v_ntop := v_ntop + 1;
      if pg_temp.rr_hash(v_pid::text) < pg_temp.rr_hash(v_best::text) then v_best := v_pid; end if;
    end if;
  end loop;
  p_order := array[v_best];
  p_lvl := array[case when v_ntop = 1 then 'calidad de rivales (' || v_bestq || ' pts de los rivales vencidos' || case when p_real then ', record real' else ', contando walkovers' end || ')'
                      else 'sorteo estable (hash): igual calidad de rivales (' || v_bestq || ') que ' || (v_ntop - 1) || ' más' end];
  v_rest := array(select b from unnest(p_tier) b where b <> v_best);
  if array_length(v_rest, 1) = 1 then
    p_order := p_order || v_rest; p_lvl := p_lvl || 'por descarte (último que queda del ciclo)'::text;
  elsif array_length(v_rest, 1) > 1 then
    select * into v_sub from pg_temp.rr_resolve(p_event, v_rest, p_real); p_order := p_order || v_sub.p_order; p_lvl := p_lvl || v_sub.p_lvl;
  end if;
end;
$f$;

with ev as (select id, row_number() over (order by id) n from public.draft_events
            where id in ('f7a5e700-0000-4000-8000-000000000001', 'f7a5e700-0000-4000-8000-000000000002', 'f7a5e700-0000-4000-8000-000000000003')),
nm as (select ep.id pid, ep.event_id eid, coalesce(u.display_name, '?') nombre, ep.left_event_at lft
       from public.event_participants ep left join public.users u on u.id = ep.user_id where ep.event_id in (select id from ev)),
-- Seccion A
cruces as (
  select ev.n, pr.id prid, a.nombre an, b.nombre bn, a.lft al, b.lft bl, pr.official_winner_participant_id w, a.pid apid, b.pid bpid,
         case when a.lft is not null and b.lft is not null then (case when a.lft > b.lft or (a.lft = b.lft and a.pid > b.pid) then a.pid else b.pid end)
              when a.lft is not null then b.pid when b.lft is not null then a.pid end as esperado
  from public.pairings pr join ev on ev.id = pr.event_id
  join nm a on a.pid = pr.participant_a_id join nm b on b.pid = pr.participant_b_id
  where a.lft is not null or b.lft is not null),
secA as (
  select 'A) cruces con alguien que se fue' as seccion, c.n as evento_n, (c.an || ' vs ' || c.bn) as linea,
         (case when c.al is not null then c.an || ' se fue ' || to_char(c.al, 'DD/MM HH24:MI:SS') else c.an || ' sigue' end || ' | ' ||
          case when c.bl is not null then c.bn || ' se fue ' || to_char(c.bl, 'DD/MM HH24:MI:SS') else c.bn || ' sigue' end) as detalle_1,
         (case when c.w is null then 'PENDIENTE' else 'gana ' || (select nombre from nm where pid = c.w) ||
              case when pg_temp.rr_forced(c.prid) then ' (por walkover)' else ' (resultado real)' end end) as detalle_2,
         ('esperado: ' || (select nombre from nm where pid = c.esperado) ||
          case when c.al is not null and c.bl is not null then ' (se fue despues)' else ' (el que sigue)' end) as detalle_3,
         case when c.w is null then 'REVISAR: sin resolver' when c.w = c.esperado or not pg_temp.rr_forced(c.prid) then 'OK' else 'REVISAR: no coincide con la regla' end as control,
         0 as orden
  from cruces c),
-- Seccion B (evento 3)
pts as (select nm.eid, nm.pid, count(pr.id)::int w
        from nm left join public.pairings pr on pr.event_id = nm.eid and pr.official_winner_participant_id = nm.pid
        where nm.eid = (select id from ev where n = 3) group by nm.eid, nm.pid),
top as (select eid, max(w) wmax from pts group by eid),
tied as (select p.eid, p.pid, p.w from pts p join top t on t.eid = p.eid and p.w = t.wmax),
tg as (select eid, array_agg(pid order by pid) g, max(w) w from tied group by eid),
ord_real as (select tg.eid, o.pid, o.ord, o.lvl from tg, lateral pg_temp.rr_resolve(tg.eid, tg.g, true) r, unnest(r.p_order, r.p_lvl) with ordinality o(pid, lvl, ord)),
ord_old as (select tg.eid, o.pid, o.ord, o.lvl from tg, lateral pg_temp.rr_resolve(tg.eid, tg.g, false) r, unnest(r.p_order, r.p_lvl) with ordinality o(pid, lvl, ord)),
secB as (
  select 'B) calidad de rivales (evento 3)' as seccion, 3 as evento_n,
         ('puesto ' || r.ord || ': ' || (select nombre from nm where pid = r.pid)) as linea,
         ('victorias ' || t.w || ' | desempata por: ' || r.lvl) as detalle_1,
         ('calidad con record real: ' || pg_temp.rr_q(r.eid, r.pid, tg.g, true) || ' | contando walkovers: ' || pg_temp.rr_q(r.eid, r.pid, tg.g, false)) as detalle_2,
         ('orden contando walkovers (antes): puesto ' || o.ord || ' = ' || (select nombre from nm where pid = o.pid)) as detalle_3,
         case when (select array_agg(pid order by ord) from ord_real) is distinct from (select array_agg(pid order by ord) from ord_old) then 'CAMBIA el orden' else 'igual' end as control,
         r.ord::int as orden
  from ord_real r join tg on tg.eid = r.eid join tied t on t.pid = r.pid
  join ord_old o on o.eid = r.eid and o.ord = r.ord)
select seccion, evento_n, case evento_n when 1 then 'PARA PROBAR (5 jug.)' when 2 then 'DOS QUE SE FUERON (6 jug.)' else 'CALIDAD DE RIVALES (8 jug.)' end as evento,
       linea, detalle_1, detalle_2, detalle_3, control
from (select * from secA union all select * from secB) x
order by seccion, evento_n, orden, linea;
