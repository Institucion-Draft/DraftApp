-- 0173_ranking_global_medallas_copa.sql
--
-- Copa (competition_format 'knockout' y 'zones_knockout'): el Ranking Global ya le da PUNTOS al 1º, 2º y 3º (0131),
-- pero v_workspace_placements, la vista que cuenta las medallas de 2º y 3º, sigue filtrando
--     g.group_origin = ANY (ARRAY['round_robin_topcut', 'swiss_topcut'])
-- y deja afuera el bracket de la Copa ('knockout_bracket'). Resultado: una Copa oficial terminada suma puntos al
-- subcampeón y al tercero, pero no les cuenta el 2º ni el 3º puesto en la tabla de medallas.
--
-- Qué cambia: sólo v_workspace_placements. En sus dos CTE (bracket_second: perdedor de la final, bracket_third:
-- ganador del 3er puesto) se agrega 'knockout_bracket' a ese filtro. Las columnas, los tipos y el orden no cambian.
-- Los campeones (1º, "Copas") ya se contaban bien: v_player_workspace_stats.championships lee draft_events.champion_user_id,
-- que la Copa completa al ganarse la final.
--
-- Qué NO cambia (a propósito):
--   * La Copa Consuelo ('knockout_second_chance') NO suma medallas. Sus puntos son fijos (3 / 1 / 1, 0141) y entran
--     por v_consuelo_positions, pero es la copa de los que no clasificaron: su campeón no es el campeón del evento
--     (draft_events.champion_user_id sale de la Copa principal) y "Copas" no la cuenta, así que contarle el 2º y el 3º
--     mezclaría medallas de dos copas distintas y dejaría al Consuelo con subcampeón pero sin campeón. Un jugador, además,
--     sólo está en una de las dos copas.
--   * v_workspace_points, v_workspace_points_breakdown, v_event_final_positions y las v_season_*: ya incluían la Copa.
--   * Eventos de round robin y suizo: mismo resultado que antes.
--
-- Se parte de la definición VIVA (pg_get_viewdef). Si el texto a reemplazar no aparece exactamente 2 veces, aborta toda
-- la migración. Conserva las opciones de la vista (reloptions) y los permisos, y compara columnas, permisos y contenido
-- contra un snapshot: las medallas de nadie pueden bajar, y si no hay ninguna Copa oficial con final resuelta el
-- contenido tiene que ser idéntico.
--
-- Idempotente: si la vista ya incluye 'knockout_bracket', no hace nada.
-- Independiente de 0170-0172 (se parcha lo que haya vivo).
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción).
--
-- ---------------------------------------------------------------------------------------------------------------
-- ROLLBACK -- NO CORRER salvo que se quiera volver a no contar la Copa en las medallas.
-- Se hace con el mismo método, al revés: partir de la definición viva y sacar el texto agregado.
--
--   do $rb$
--   declare v_def text; v_opts text[]; v_opt text;
--   begin
--     v_def := regexp_replace(pg_get_viewdef('public.v_workspace_placements'::regclass, true), ';\s*$', '');
--     v_def := replace(v_def, 'ARRAY[''round_robin_topcut''::text, ''swiss_topcut''::text, ''knockout_bracket''::text]',
--                             'ARRAY[''round_robin_topcut''::text, ''swiss_topcut''::text]');
--     select c.reloptions into v_opts from pg_class c where c.oid = 'public.v_workspace_placements'::regclass;
--     execute 'create or replace view public.v_workspace_placements as ' || v_def;
--     foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
--       execute format('alter view public.v_workspace_placements set (%s)', v_opt);
--     end loop;
--   end $rb$;
-- ---------------------------------------------------------------------------------------------------------------

begin;

-- 0. Snapshot "antes" (nada cambió todavía)
create temporary table _snap_0173_placements on commit drop as
select * from public.v_workspace_placements;

create temporary table _snap_0173_cols on commit drop as
select c.column_name, c.ordinal_position, c.data_type
from information_schema.columns c
where c.table_schema = 'public' and c.table_name = 'v_workspace_placements';

create temporary table _snap_0173_acl on commit drop as
select cl.relacl::text as acl
from pg_class cl
join pg_namespace n on n.oid = cl.relnamespace
where n.nspname = 'public' and cl.relname = 'v_workspace_placements';

-- 1. Parche sobre la definición viva
do $mig$
declare
  c_old constant text := 'ARRAY[''round_robin_topcut''::text, ''swiss_topcut''::text]';
  c_new constant text := 'ARRAY[''round_robin_topcut''::text, ''swiss_topcut''::text, ''knockout_bracket''::text]';
  c_expected constant integer := 2;
  v_def text;
  v_opts text[];
  v_opt text;
  v_old integer;
  v_new integer;
begin
  v_def := regexp_replace(pg_get_viewdef('public.v_workspace_placements'::regclass, true), ';\s*$', '');
  v_old := (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old);
  v_new := (length(v_def) - length(replace(v_def, c_new, ''))) / length(c_new);

  if v_new = c_expected and v_old = 0 then
    raise notice '0173: v_workspace_placements ya incluye knockout_bracket; sin cambios.';
    return;
  end if;
  if v_old <> c_expected or v_new <> 0 then
    raise exception '0173: v_workspace_placements tiene % filtro(s) de group_origin reconocidos (y % ya parchados); se esperaban % (y 0). Nada quedó aplicado.',
      v_old, v_new, c_expected;
  end if;

  v_def := replace(v_def, c_old, c_new);

  -- create or replace view reinicia las opciones (security_invoker): se guardan y se reponen.
  select c.reloptions into v_opts from pg_class c where c.oid = 'public.v_workspace_placements'::regclass;
  execute 'create or replace view public.v_workspace_placements as ' || v_def;
  foreach v_opt in array coalesce(v_opts, '{}'::text[]) loop
    execute format('alter view public.v_workspace_placements set (%s)', v_opt);
  end loop;

  -- Verificación sobre lo que quedó vivo.
  v_def := regexp_replace(pg_get_viewdef('public.v_workspace_placements'::regclass, true), ';\s*$', '');
  v_old := (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old);
  v_new := (length(v_def) - length(replace(v_def, c_new, ''))) / length(c_new);
  if v_old <> 0 or v_new <> c_expected then
    raise exception '0173: v_workspace_placements quedó con % filtro(s) viejo(s) y % parchado(s); se esperaban 0 y %. Nada quedó aplicado.',
      v_old, v_new, c_expected;
  end if;
  raise notice '0173: knockout_bracket agregado a las medallas de 2º y 3º (v_workspace_placements).';
end;
$mig$;

-- 2. Verificación: mismas columnas y permisos; las medallas no bajan; sin Copas resueltas, contenido idéntico
do $ver$
declare
  v_diff bigint;
  v_copas bigint;
begin
  select count(*) into v_diff from (
    (select * from _snap_0173_cols
     except all
     select c.column_name, c.ordinal_position, c.data_type
     from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'v_workspace_placements')
    union all
    (select c.column_name, c.ordinal_position, c.data_type
     from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'v_workspace_placements'
     except all
     select * from _snap_0173_cols)
  ) d;
  if v_diff > 0 then
    raise exception '0173: cambiaron las columnas de v_workspace_placements (% diferencias). Nada quedó aplicado.', v_diff;
  end if;

  select count(*) into v_diff from (
    (select * from _snap_0173_acl
     except all
     select cl.relacl::text from pg_class cl join pg_namespace n on n.oid = cl.relnamespace
     where n.nspname = 'public' and cl.relname = 'v_workspace_placements')
    union all
    (select cl.relacl::text from pg_class cl join pg_namespace n on n.oid = cl.relnamespace
     where n.nspname = 'public' and cl.relname = 'v_workspace_placements'
     except all
     select * from _snap_0173_acl)
  ) d;
  if v_diff > 0 then
    raise exception '0173: cambiaron los permisos de v_workspace_placements. Nada quedó aplicado.';
  end if;

  -- Ninguna medalla puede haber bajado.
  select count(*) into v_diff
  from _snap_0173_placements s
  left join public.v_workspace_placements n on n.user_id = s.user_id and n.workspace_id = s.workspace_id
  where coalesce(n.second_places, 0) < s.second_places or coalesce(n.third_places, 0) < s.third_places;
  if v_diff > 0 then
    raise exception '0173: % jugador(es) perdieron medallas con el cambio. Nada quedó aplicado.', v_diff;
  end if;

  -- Copas oficiales con final o 3er puesto resueltos: si no hay ninguna, nada debe cambiar.
  select count(*) into v_copas
  from public.event_tiebreak_bracket_matches bm
  join public.event_tiebreak_groups g on g.id = bm.group_id and g.group_origin = 'knockout_bracket' and g.status <> 'superseded'
  join public.draft_events de on de.id = g.event_id and de.deleted_at is null and de.is_official = true
       and de.event_type <> 'two_headed_giant' and de.status in ('completed', 'concluded')
  where bm.bracket_phase in ('final', 'third_place') and bm.winner_participant_id is not null;

  if v_copas = 0 then
    select count(*) into v_diff from (
      (select * from _snap_0173_placements except all select * from public.v_workspace_placements)
      union all
      (select * from public.v_workspace_placements except all select * from _snap_0173_placements)
    ) d;
    if v_diff > 0 then
      raise exception '0173: v_workspace_placements cambió (% filas) sin que haya Copas oficiales resueltas. Nada quedó aplicado.', v_diff;
    end if;
    raise notice '0173: no hay Copas oficiales resueltas; v_workspace_placements idéntica a la anterior.';
  else
    raise notice '0173: % cruce(s) de Copa oficial resuelto(s) ahora cuentan para las medallas.', v_copas;
  end if;
end;
$ver$;

commit;
