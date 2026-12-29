-- Solo lectura. Dice qué versión de la 0185 está aplicada.
--   'GANADOS (correcta)'  -> la vista ordena por ganados/puntos.
--   'WINRATE (vieja)'     -> quedó la primera versión de la 0185: volvé a pegar 0185_rr_winrate_y_minimo_de_cruces.sql
--                            (se puede re-correr) y después re-armar el evento de prueba.
select
  case
    when pg_get_viewdef('public.v_rr_no_top_regular_rank_live'::regclass, true) ~* 'played > 0'
      then 'WINRATE (vieja)'
    else 'GANADOS (correcta)'
  end as version_0185_live,
  case
    when pg_get_viewdef('public.v_rr_no_top_regular_rank'::regclass, true) ~* 'played > 0'
      then 'WINRATE (vieja)'
    else 'GANADOS (correcta)'
  end as version_0185_base;
