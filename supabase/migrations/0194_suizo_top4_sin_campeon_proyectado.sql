-- 0194: Suizo + Top 4 no tiene campeón proyectado.
-- compute_event_champion_impl ya se apartaba de round_robin + top_size=4 (el campeón sale de la final del bracket), pero NO de swiss + top_size=4:
-- con las rondas suizas jugadas proyectaba al líder de la tabla como campeón ('auto_projected') aunque el bracket del Top 4 no existiera, y ese
-- campeón provisorio además bloqueaba al bracket de fijar el verdadero (sus updates exigen champion_user_id is null).
-- Cambios (una transacción, re-corrible):
--   1. compute_event_champion_impl: el corte de "round_robin + top 4" pasa a valer también para swiss.
--   2. Limpieza: eventos Suizo + Top 4 en juego con campeón 'auto_projected' y SIN bracket resuelto -> se les saca ese campeón.
-- Rollback: volver a crear compute_event_champion_impl con el corte sólo para round_robin (cuerpo de la 0170).
begin;

do $$
declare
  v_def text;
  v_new text;
  c_old constant text := $q$if v_competition_format = 'round_robin' and coalesce(v_top_size, 0) = 4 then return; end if;$q$;
  c_new constant text := $q$if v_competition_format in ('round_robin', 'swiss') and coalesce(v_top_size, 0) = 4 then return; end if;$q$;
begin
  v_def := pg_get_functiondef('public.compute_event_champion_impl(uuid)'::regprocedure);
  if position(c_new in v_def) > 0 then
    raise notice '0194: compute_event_champion_impl ya excluía swiss + top 4.';
  else
    if (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 then
      raise exception '0194: no se reconoció el corte de round_robin + top 4 en compute_event_champion_impl.';
    end if;
    v_new := replace(v_def, c_old, c_new);
    execute v_new;
  end if;
end;
$$;

update public.draft_events de
   set champion_user_id = null, champion_decided_by = null
 where de.competition_format = 'swiss'
   and de.top_size = 4
   and de.status = 'playing'
   and de.champion_decided_by = 'auto_projected'
   and not exists (select 1 from public.event_tiebreak_groups g where g.event_id = de.id);

commit;
