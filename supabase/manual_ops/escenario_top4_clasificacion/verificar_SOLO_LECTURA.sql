-- Fase 2 — VERIFICACIÓN DE SOLO LECTURA del evento "Top 4 · 5 empatados por el 4º (9 jug.)" (f5a5e700-…-0002).
-- Pegar entero en el SQL Editor y ejecutar. NO modifica ningún dato: sólo crea 3 funciones TEMPORALES (esquema pg_temp, desaparecen
-- al cerrar la sesión) que repiten la cascada de desempate de la app (podium.ts, resolveTieGroup) y un SELECT final.
-- Para otro evento (de Liga BO1/BO3 sin matches de BO2), cambiar el id en la línea "ev" del SELECT de abajo.
--
-- Cascada, en orden (la columna "se_separa_por" dice en cuál se separó cada jugador de los que tenía alrededor):
--   1) puntos (victorias)  2) enfrentamiento directo entre los empatados  3) winrate de partidas (sólo si hay partidas cargadas)
--   4) calidad de rivales (suma de puntos de a quiénes le ganó, sin contar a los propios empatados; elige sólo al mejor y repite con el resto)
--   5) sorteo estable (hash del id) si ni así se distinguen.
-- Esperado en este evento: 5 empatados por el 4º, juegan las semis los 4 primeros de la cascada y queda AFUERA el 5º (el último).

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

with ev as (select 'f5a5e700-0000-4000-8000-000000000002'::uuid as id),
pts as (   -- victorias de cada jugador activo
  select ep.id pid, count(pr.id)::int w
  from ev join public.event_participants ep on ep.event_id = ev.id and ep.role = 'player' and ep.left_event_at is null
  left join public.pairings pr on pr.event_id = ev.id and pr.official_winner_participant_id = ep.id
  group by ep.id),
buckets as (select w, array_agg(pid order by pid) g from pts group by w),
resolved as (select b.w, r.p_order, r.p_lvl from buckets b, ev, lateral pg_temp.rr_resolve(ev.id, b.g) r),
flat as (
  select row_number() over (order by r.w desc, o.ord)::int pos, r.w, o.pid,
         case when o.lvl = 'único' then 'puntos: único con ' || r.w || ' victorias' else o.lvl end lvl
  from resolved r, unnest(r.p_order, r.p_lvl) with ordinality o(pid, lvl, ord)),
cut as (select (select w from flat where pos = 4) w4),
grp as (select f.*, f.pos - 3 as rk, count(*) over () as n from flat f, cut where f.pos >= 4 and f.w = cut.w4)
select f.pos as puesto_cascada,
       coalesce(u.display_name, '?') as jugador,
       f.w as victorias,
       f.lvl as se_separa_por,
       case when g.pid is not null then 'SÍ (' || g.rk || 'º de ' || g.n || ' empatados)' else 'no' end as empatado_en_el_corte_del_4o,
       case when f.pos <= 3 then 'TOP 3: ya está adentro'
            when g.pid is null then 'afuera (menos puntos)'
            when g.n = 1 then 'TOP 4 directo (sin empate)'
            when g.n >= 4 and g.rk in (1, 4) then 'SEMI A (1º vs 4º)'
            when g.n >= 4 and g.rk in (2, 3) then 'SEMI B (2º vs 3º)'
            when g.n >= 4 then 'AFUERA: 5º o más de la cascada'
            else 'desempate del 4º (' || g.n || ' empatados)' end as destino,
       (select 'Empatados por el 4º: ' || max(n) || '. ' ||
               case when max(n) >= 5 then 'Juegan las semis ' || string_agg(case when rk <= 4 then coalesce(uu.display_name, '?') end, ', ' order by rk) filter (where rk <= 4)
                      || '. Afuera: ' || coalesce(string_agg(case when rk > 4 then coalesce(uu.display_name, '?') end, ', ' order by rk) filter (where rk > 4), 'nadie')
                      || '  =>  ' || case when (select count(*) from grp where rk > 4) = 1 then 'el que queda afuera es el último de la cascada' else 'hay más de uno afuera' end
                    else 'no son 5 o más (no es el caso de este evento)' end
        from grp left join public.event_participants pp on pp.id = grp.pid left join public.users uu on uu.id = pp.user_id) as resumen
from flat f
left join grp g on g.pid = f.pid
join public.event_participants ep on ep.id = f.pid
left join public.users u on u.id = ep.user_id
order by f.pos;
