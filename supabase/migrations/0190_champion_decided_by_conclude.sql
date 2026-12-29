-- 0190: champion_decided_by = 'conclude' explícito cuando el campeón se decide al dar por concluido el evento.
--
-- Cierra el cabo suelto de docs/concluir-posiciones-informe-critico.md §4 (champion_decided_by): hasta ahora conclude_event no
-- dejaba rastro de cómo se decidió el campeón y el desempate por siembra (0174) quedaba como 'tiebreak', que en realidad
-- es el valor del desempate JUGADO.
--
--   * CHECK draft_events_champion_decision_valid: admite también 'conclude'.
--   * conclude_event(uuid, uuid, boolean): si hay campeón y lo decide el concluir (no había campeón, cambió, o su champion_decided_by
--     era null o el provisorio 'auto_projected'), escribe 'conclude'. Si el campeón ya venía decidido y no cambia (p. ej. 'tiebreak' por un desempate
--     jugado, o 'polemica'), se respeta el valor que tenía. Sin campeón (trunco): no toca el campo.
--   * conclude_round_robin_by_seed(uuid, jsonb, uuid[]): escribe 'conclude' en lugar de 'tiebreak' (el campeón sale de la siembra
--     al concluir, no de un desempate jugado).
--
-- Nada del cliente ni de las funciones lee 'tiebreak' sobre un evento concluido (las lecturas filtran status 'playing' o
-- sólo miran 'polemica' / 'fragmentada'). No cambia posiciones ni puntos.
--
-- Rollback: update public.draft_events set champion_decided_by = 'tiebreak' where champion_decided_by = 'conclude'
--   and competition_format = 'round_robin' and top_size is null and status = 'concluded'  -- (y a null/auto el resto a mano);
--   luego reponer el CHECK de 0074 y las definiciones de conclude_event (0188) y conclude_round_robin_by_seed (0174).

begin;

alter table public.draft_events drop constraint if exists draft_events_champion_decision_valid;
alter table public.draft_events
  add constraint draft_events_champion_decision_valid
  check (champion_decided_by is null or champion_decided_by in
    ('auto', 'manual_override', 'tiebreak', 'polemica', 'fragmentada', 'auto_projected', 'conclude'));

do $mig$
declare
  v_def text;
  v_new text;
  v_old constant text := E'set status = ''concluded'', champion_user_id = v_champion, event_ended_at = coalesce(event_ended_at, now())';
begin
  -- conclude_event: se parchea sobre su definición viva (queda lo que dejaron 0183/0185/0186/0188).
  v_def := pg_get_functiondef('public.conclude_event(uuid, uuid, boolean)'::regprocedure);
  if position('champion_decided_by = case' in v_def) > 0 then
    null; -- ya aplicada (re-corrida)
  elsif (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception '0190: no se reconoció el UPDATE final de conclude_event; nada quedó aplicado.';
  else
  v_new := replace(v_def, v_old,
    E'set status = ''concluded'', champion_user_id = v_champion, event_ended_at = coalesce(event_ended_at, now()),\n'
    || E'      champion_decided_by = case\n'
    || E'        when v_champion is null then champion_decided_by\n'
    || E'        when champion_user_id is distinct from v_champion or champion_decided_by is null or champion_decided_by = ''auto_projected'' then ''conclude''\n'
    || E'        else champion_decided_by end');
  execute v_new;
  end if;

  -- conclude_round_robin_by_seed: el campeón sale de la siembra al concluir.
  v_def := pg_get_functiondef('public.conclude_round_robin_by_seed(uuid, jsonb, uuid[])'::regprocedure);
  if (length(v_def) - length(replace(v_def, 'champion_decided_by = ''tiebreak''', ''))) / length('champion_decided_by = ''tiebreak''') = 1 then
    execute replace(v_def, 'champion_decided_by = ''tiebreak''', 'champion_decided_by = ''conclude''');
  elsif position('champion_decided_by = ''conclude''' in v_def) = 0 then
    raise exception '0190: no se reconoció el UPDATE de conclude_round_robin_by_seed; nada quedó aplicado.';
  end if;
end;
$mig$;

revoke all on function public.conclude_event(uuid, uuid, boolean) from public, anon;
grant execute on function public.conclude_event(uuid, uuid, boolean) to authenticated;
revoke all on function public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.conclude_round_robin_by_seed(uuid, jsonb, uuid[]) to authenticated;

commit;
