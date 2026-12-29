-- 0184: el candado de la 0183 deja pasar las VENGANZAS.
--
-- En un evento concluido no se pueden cargar resultados oficiales (partidas draft/tiebreak), pero las venganzas se
-- juegan igual: no son resultado oficial del evento y no mueven posiciones. La 0183 las bloqueaba al completarse.
-- Sólo reemplaza la función del trigger de matches; el resto de la 0183 queda igual.
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor de Supabase y ejecutar (es una transacción). Requiere la 0183.
-- Rollback: volver a crear trg_lock_matches_concluded() con el cuerpo de la 0183.

begin;

create or replace function public.trg_lock_matches_concluded()
returns trigger
language plpgsql
as $$
declare
  v_event_id uuid;
begin
  if new.pairing_id is null or new.match_type = 'revenge' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status is distinct from 'completed' then return new; end if;
  else
    if new.winner_participant_id is not distinct from old.winner_participant_id
       and not (new.status = 'completed' and old.status is distinct from 'completed') then
      return new;
    end if;
  end if;
  select event_id into v_event_id from public.pairings where id = new.pairing_id;
  if v_event_id is not null and public._event_is_concluded(v_event_id) then
    raise exception 'El evento está concluido: no se pueden cargar ni modificar resultados.' using errcode = '55000';
  end if;
  return new;
end;
$$;

commit;
