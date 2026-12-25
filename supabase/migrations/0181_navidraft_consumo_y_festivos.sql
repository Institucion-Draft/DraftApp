-- 0181: Navidraft, fase 5. Consumo del premio en la inscripción + avatares no-Pokémon ("festivos").
--
-- AVATARES FESTIVOS
--   * default_avatars.kind ('pokemon' | 'festive', default 'pokemon'). Se siembran 15 festivos (kind 'festive', generation nula, sin shiny, activos):
--     agumon, bulma, crash, digimon, jaique, metabee, mirta, papu, sailormoon, spiderman, venom, yugi, atendedor, defectuoso, jab. Sprites en Storage:
--     bucket default-avatars, carpeta festive-avatars/  ->  storage_path 'default-avatars/festive-avatars/<nombre>.png'.
--     ANTES DE CORRER: subir los 15 PNG ahí (sin los archivos se vería la inicial en vez del sprite).
--   * Los festivos NO entran en ningún sorteo normal: todos los pools filtran kind = 'pokemon' (assign_rotated_avatar, workspace_avatar_pool,
--     el fallback de randomize_giant_pairs_impl y special_ditto_avatar_id). Solo salen por el premio pick_festive.
--   * Aparecen en el historial de sprites del perfil (son un avatar asignado en un evento) pero quedan fuera de las estadísticas: las
--     estadísticas por tipo cuentan solo default_avatars con pokemon_type (los festivos lo tienen nulo); y el cliente filtra por kind.
--
-- PREMIO DE NAVIDRAFT (navidraft_pending_rewards, 0179)
--   Se consume en la inscripción (BEFORE INSERT de event_participants, assign_rotated_avatar): solo eventos OFICIALES (2HG incluido) del MISMO
--   grupo del premio; una pending sin consumir por (persona, grupo), bloqueada FOR UPDATE. Reinscripción al mismo evento: mismo avatar,
--   no consume otro (historial 0017). Se devuelve si el evento se cancela o se borra (soft) antes del draft.
--   * shiny50  : el Pokémon asignado sale shiny con 50 % (is_shiny := random() < 0.5).
--   * pick_pokemon : 5 candidatas sorteadas EN el evento donde se consume (sin los Pokémon ya tomados ahí, Gen 1-2 o también Gen 3 si lo
--     desbloqueó, sin Unown), cada una con su shiny basal independiente; PERSISTIDAS (offered_*) para que no se puedan re-sortear.
--   * pick_festive : 5 candidatas del pool festivo (sin los ya tomados en el evento). Sin shiny.
--   Elegir: RPCs navidraft_get_candidates(evento) y navidraft_choose_avatar(evento, avatar). La inscripción con premio de ELEGIR la hace el
--   cliente DESPUÉS de elegir (la elección queda guardada, el consumo ocurre en el insert). Si nunca inserta, el premio queda intacto.
--   Sin elección guardada (organizador inscribiendo, app vieja): azar entre las ofrecidas libres o, si no hay, del pool.
--   Decisión de borde: si se cambia de evento, las candidatas se vuelven a sortear para ese evento (están atadas a offered_event_id).
--   Si una candidata ofrecida se toma antes de elegir, navidraft_get_candidates la reemplaza y conserva las demás.
--   Elegible = pool vacío => no se consume (se asigna lo normal).
--
-- CONVIVENCIA CON LA 420 (0157): los efectos conviven; un efecto tipo-shiny espera a un Pokémon de verdad y no se consume si te asignan un
--   no-Pokémon. Orden: primero se decide el Navidraft y después se reclama la 420. La 420 sigue sin aplicar a 2HG; Navidraft sí.
--     shiny50  + 420 ganador   : sale shiny; se consumen los dos.
--     shiny50  + 420 perdedor  : Ditto sin shiny y se consume la 420; el shiny50 NO se consume.
--     shiny50  + usuario con foto propia y sin 420 ganadora: no se consume (no se asigna Pokémon).
--     pick_pokemon + 420 ganador  : shiny forzado en el elegido; se consumen los dos.
--     pick_pokemon + 420 perdedor : gana la elección; el Ditto NO se consume.
--     pick_festive + 420 (cualquiera): la 420 NO se consume; solo el pick_festive.
--   (shiny50 / 420 en 2HG: la 420 no aplica; shiny50 sí.)
--
-- event_participants.special_reward: ahora admite también 'nav_shiny50' | 'nav_pick_pokemon' | 'nav_pick_festive' (dato legible de qué
--   premio cobró la inscripción; si consumió Navidraft, manda ese valor sobre el de la 420). El guard (0157) sigue impidiendo que el cliente lo escriba.
--
-- CUERPOS VIVOS QUE REEMPLAZA (md5 del texto entre los delimitadores $$ / $function$; prosrc en pg_proc):
--   assign_rotated_avatar        eb992b6d5bc4f5ac34fb678abb21caf8  (4704 caracteres con LF)  [0157]
--   workspace_avatar_pool        060073ceea36f04662225ecb82a1377e  (172 caracteres con LF)  [0177]
--   special_ditto_avatar_id      9f4ac2a1def921d1987bb76b4c6b5122  (144 caracteres con LF)  [0157]
--   randomize_giant_pairs_impl   bc8c3cb1fac3421bac733fec441bc3ba  (3623 caracteres con LF)  [0149]
--   (calculado sobre el texto del archivo; si en producción difiere, comparar con la consulta de abajo antes de correr)
--   Comparar en Supabase:  select proname, md5(prosrc), length(prosrc) from pg_proc
--                          where pronamespace = 'public'::regnamespace
--                            and proname in ('assign_rotated_avatar','workspace_avatar_pool','special_ditto_avatar_id','randomize_giant_pairs_impl');
--   Respaldo antes de correr: select pg_get_functiondef('public.assign_rotated_avatar()'::regprocedure);   -- guardar el resultado
--
-- Cómo aplicar: pegar el archivo completo en el SQL Editor (requiere 0179 y 0180). Idempotente. El bloque de verificación del final falla
-- (deshaciendo todo) si algo no da.
--
-- Rollback (NO CORRER salvo volver atrás): volver a crear los 4 cuerpos desde 0157 §5 / 0177 / 0157 §3 / 0149 y luego
--   drop trigger if exists navidraft_release_on_event_cancel on public.draft_events;
--   drop function if exists public.navidraft_release_for_event(uuid), public.navidraft_release_on_event_cancel(),
--     public.navidraft_get_candidates(uuid), public.navidraft_choose_avatar(uuid, uuid), public.navidraft_candidate_pool(uuid, uuid, text),
--     public.navidraft_taken_in_event(uuid), public.special_unlock_peek(uuid, uuid);
--   alter table public.event_participants drop constraint if exists event_participants_special_reward_check;
--   alter table public.event_participants add constraint event_participants_special_reward_check check (special_reward is null or special_reward in ('shiny','ditto'));
--   (antes: update public.event_participants set special_reward = null where special_reward like 'nav\_%';  delete de los 15 festivos si ya no se usan)
--   alter table public.navidraft_pending_rewards drop column offered_event_id, drop column offered_shiny;   alter table public.default_avatars drop column kind;

begin;

-- ===========================================================================
-- 1. default_avatars.kind y los 15 festivos
-- ===========================================================================
alter table public.default_avatars add column if not exists kind text not null default 'pokemon';
alter table public.default_avatars drop constraint if exists default_avatars_kind_check;
alter table public.default_avatars add constraint default_avatars_kind_check check (kind in ('pokemon', 'festive'));

insert into public.default_avatars (name, storage_path, storage_path_shiny, pokemon_type, generation, unown_form, kind, is_active)
select v.name, 'default-avatars/festive-avatars/' || v.slug || '.png', null, null, null, null, 'festive', true
from (values
  ('Agumon', 'agumon'), ('Bulma', 'bulma'), ('Crash', 'crash'), ('Digimon', 'digimon'), ('Jaique', 'jaique'), ('Metabee', 'metabee'),
  ('Mirta', 'mirta'), ('Papu', 'papu'), ('Sailor Moon', 'sailormoon'), ('Spiderman', 'spiderman'), ('Venom', 'venom'), ('Yugi', 'yugi'),
  ('Atendedor de boludos', 'atendedor'), ('Defectuoso', 'defectuoso'), ('Jab', 'jab')
) as v(name, slug)
on conflict (storage_path) do nothing;

-- ===========================================================================
-- 2. Pools: solo kind = 'pokemon'
-- ===========================================================================
create or replace function public.workspace_avatar_pool()
returns setof uuid
language sql
stable
as $$
  select da.id
  from public.default_avatars da
  where da.is_active = true
    and da.kind = 'pokemon'
    and coalesce(da.generation, 1) <= 2
    and (da.unown_form is null or da.unown_form = 'a')
$$;

create or replace function public.special_ditto_avatar_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select da.id
  from public.default_avatars da
  where da.is_active = true
    and da.kind = 'pokemon'
    and lower(btrim(da.name)) = 'ditto'
  order by da.id
  limit 1
$$;

-- randomize_giant_pairs_impl: mismo cuerpo que 0149 salvo el filtro kind = 'pokemon' del fallback del avatar de B.
create or replace function public.randomize_giant_pairs_impl(p_event_id uuid)
 returns void
 language plpgsql
 security definer
as $function$
declare
  v_part_ids           uuid[];
  v_count              integer;
  v_a_id               uuid;
  v_b_id               uuid;
  v_a_user_id          uuid;
  v_b_user_id          uuid;
  v_a_name             text;
  v_b_name             text;
  v_is_shiny           boolean;
  v_avatar_id          uuid;
  v_b_rotated_avatar_id uuid;
  v_giant_name         text;
  i                    integer;
begin
  -- Participantes elegibles: jugadores activos sin par asignado, en orden aleatorio.
  select array_agg(ep.id order by random())
  into v_part_ids
  from public.event_participants ep
  where ep.event_id        = p_event_id
    and ep.role            = 'player'
    and ep.member_b_user_id is null
    and ep.left_event_at   is null;

  v_count := coalesce(array_length(v_part_ids, 1), 0);

  if v_count % 2 <> 0 or v_count < 4 then
    raise exception 'INVALID_COUNT';
  end if;

  i := 1;
  while i <= v_count - 1 loop
    -- Coin flip: quien queda como A y quien como B es aleatorio dentro del par.
    if random() > 0.5 then
      v_a_id := v_part_ids[i];
      v_b_id := v_part_ids[i + 1];
    else
      v_a_id := v_part_ids[i + 1];
      v_b_id := v_part_ids[i];
    end if;

    -- Datos de miembro A.
    select ep.user_id,
           coalesce(u.display_name, u.username, 'UNK')
    into   v_a_user_id, v_a_name
    from   public.event_participants ep
    join   public.users u on u.id = ep.user_id
    where  ep.id = v_a_id;

    -- Datos de miembro B: usuario, nombre, y avatar/shiny preexistentes de su inscripción.
    select ep.user_id,
           coalesce(u.display_name, u.username, 'UNK'),
           ep.rotated_avatar_id,
           ep.is_shiny
    into   v_b_user_id, v_b_name, v_b_rotated_avatar_id, v_is_shiny
    from   public.event_participants ep
    join   public.users u on u.id = ep.user_id
    where  ep.id = v_b_id;

    -- Conservar avatar/shiny preexistente de B.
    -- Solo si no tiene rotated_avatar_id asignado (caso borde), asignar uno nuevo.
    v_avatar_id := v_b_rotated_avatar_id;
    if v_avatar_id is null then
      select id into v_avatar_id
      from   public.default_avatars
      where  is_active = true
        and  kind = 'pokemon'
        and  id not in (
               select rotated_avatar_id
               from   public.event_participants
               where  event_id = p_event_id
                 and  rotated_avatar_id is not null
               union all
               select member_b_rotated_avatar_id
               from   public.event_participants
               where  event_id = p_event_id
                 and  member_b_rotated_avatar_id is not null
             )
      order by random()
      limit 1;
      -- Tirada de shiny solo en el fallback (cuando no había avatar previo).
      v_is_shiny := (random() < (1.0 / 4096.0));
    end if;

    -- Nombre del gigante: primera letra mayúscula + resto minúsculas (máx 3 chars).
    v_giant_name := upper(left(v_a_name, 1)) || lower(substring(v_a_name, 2, 2))
                 || '-'
                 || upper(left(v_b_name, 1)) || lower(substring(v_b_name, 2, 2));

    -- Absorber B en la fila de A.
    update public.event_participants
    set member_b_user_id           = v_b_user_id,
        member_b_rotated_avatar_id = v_avatar_id,
        member_b_is_shiny          = v_is_shiny,
        giant_name                 = v_giant_name
    where id = v_a_id;

    -- Eliminar la fila de B (on delete cascade limpia participant_colors de B).
    delete from public.event_participants where id = v_b_id;

    i := i + 2;
  end loop;

  update public.draft_events
  set giant_randomization_done = true
  where id = p_event_id;
end;
$function$;


-- ===========================================================================
-- 3. special_reward ampliado y columnas de candidatas
-- ===========================================================================
alter table public.event_participants drop constraint if exists event_participants_special_reward_check;
alter table public.event_participants
  add constraint event_participants_special_reward_check
  check (special_reward is null or special_reward in ('shiny', 'ditto', 'nav_shiny50', 'nav_pick_pokemon', 'nav_pick_festive'));

alter table public.navidraft_pending_rewards add column if not exists offered_event_id uuid references public.draft_events(id) on delete set null;
alter table public.navidraft_pending_rewards add column if not exists offered_shiny boolean[] not null default '{}';
alter table public.navidraft_pending_rewards drop constraint if exists navidraft_pending_offered_len_check;
alter table public.navidraft_pending_rewards
  add constraint navidraft_pending_offered_len_check check (cardinality(offered_avatar_ids) = cardinality(offered_shiny));

-- ===========================================================================
-- 4. Auxiliares
-- ===========================================================================
-- Avatares ya tomados en un evento (individual y miembro B de 2HG).
create or replace function public.navidraft_taken_in_event(p_event_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select ep.rotated_avatar_id from public.event_participants ep where ep.event_id = p_event_id and ep.rotated_avatar_id is not null
  union
  select ep.member_b_rotated_avatar_id from public.event_participants ep where ep.event_id = p_event_id and ep.member_b_rotated_avatar_id is not null
$$;

-- Pool de candidatas para un premio de elegir: pick_pokemon = Pokémon activos Gen 1-2 (o 3 si lo desbloqueó), sin Unown;
-- pick_festive = festivos activos. En ambos, sin los ya tomados en el evento.
create or replace function public.navidraft_candidate_pool(p_user_id uuid, p_event_id uuid, p_kind text)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select da.id
  from public.default_avatars da
  where da.is_active = true
    and (
      (p_kind = 'pick_festive' and da.kind = 'festive')
      or (
        p_kind = 'pick_pokemon' and da.kind = 'pokemon' and da.unown_form is null
        and (coalesce(da.generation, 1) <= 2
             or exists (select 1 from public.users u where u.id = p_user_id and u.gen3_unlocked_at is not null))
      )
    )
    and da.id not in (select public.navidraft_taken_in_event(p_event_id))
$$;

-- Qué reclamaría la 420 para este usuario en este evento ('winner' | 'loser' | null), SIN consumir. Misma elegibilidad que special_unlock_claim.
create or replace function public.special_unlock_peek(p_user_id uuid, p_event_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ev record;
  v_ditto uuid;
  v_role text;
begin
  select de.workspace_id, de.is_official, de.event_type into v_ev from public.draft_events de where de.id = p_event_id;
  if not found or v_ev.is_official is distinct from true or v_ev.event_type = 'two_headed_giant' then
    return null;
  end if;
  v_ditto := public.special_ditto_avatar_id();
  select case when u.winner_user_id = p_user_id and u.winner_consumed_at is null then 'winner' else 'loser' end
  into v_role
  from public.season_special_unlocks u
  where u.workspace_id = v_ev.workspace_id
    and (
      (u.winner_user_id = p_user_id and u.winner_consumed_at is null)
      or (u.loser_user_id = p_user_id and u.loser_consumed_at is null and v_ditto is not null)
    )
  order by u.created_at, u.id
  limit 1;
  return v_role;
end;
$$;

-- ===========================================================================
-- 5. assign_rotated_avatar (4.ª versión: cuerpo de 0157 + premio de Navidraft + kind = 'pokemon')
-- ===========================================================================
create or replace function public.assign_rotated_avatar()
returns trigger
language plpgsql
security definer
as $$

declare
  user_has_custom boolean;
  gen3_ok boolean;
  v_display text;
  v_username text;
  random_avatar_id uuid;
  picked_unown_form text;
  historical_avatar_id uuid;
  historical_is_shiny boolean;
  v_event_date date;
  v_today date;
  v_reward text;
  v_prev text;
  v_ws uuid;
  v_official boolean;
  v_pend public.navidraft_pending_rewards%rowtype;
  v_peek text;
  v_nav text;
  v_cand uuid;
  v_idx integer;
  v_cand_shiny boolean;
begin
  select (u.custom_avatar_path is not null),
         (u.gen3_unlocked_at is not null),
         u.display_name,
         u.username
  into user_has_custom, gen3_ok, v_display, v_username
  from public.users u
  where u.id = new.user_id;

  select rotated_avatar_id, is_shiny
  into historical_avatar_id, historical_is_shiny
  from public.event_participant_avatar_history
  where user_id = new.user_id
    and event_id = new.event_id;

  -- ¿Ya cobró un premio en ESTE evento? Navidraft ('nav_<tipo>') manda sobre la 420 ('shiny' ganador / 'ditto' perdedor). Sirve para la reinscripción.
  select 'nav_' || r.reward_kind
  into v_prev
  from public.navidraft_pending_rewards r
  where r.user_id = new.user_id and r.consumed_event_id = new.event_id
  limit 1;
  if v_prev is null then
    select case when u.winner_user_id = new.user_id and u.winner_consumed_event_id = new.event_id then 'shiny' else 'ditto' end
    into v_prev
    from public.season_special_unlocks u
    where (u.winner_user_id = new.user_id and u.winner_consumed_event_id = new.event_id)
       or (u.loser_user_id = new.user_id and u.loser_consumed_event_id = new.event_id)
    limit 1;
  end if;

  -- Premios: solo si no hay histórico en este evento (reinscripción = mismo resultado, sin consumir).
  if historical_avatar_id is null then
    -- 1) Primero se decide el Navidraft (solo eventos oficiales, 2HG incluido, del mismo grupo; pending bloqueada FOR UPDATE).
    select de.workspace_id, de.is_official into v_ws, v_official from public.draft_events de where de.id = new.event_id;
    if v_official is true then
      select * into v_pend
      from public.navidraft_pending_rewards r
      where r.user_id = new.user_id and r.workspace_id = v_ws and r.consumed_at is null
      for update;
      if found then
        v_peek := public.special_unlock_peek(new.user_id, new.event_id);
        if v_pend.reward_kind in ('pick_pokemon', 'pick_festive') then
          v_nav := v_pend.reward_kind;
        elsif v_pend.reward_kind = 'shiny50'
              and v_peek is distinct from 'loser'
              and (v_peek = 'winner' or not coalesce(user_has_custom, false)) then
          v_nav := 'shiny50';
        end if;
      end if;
    end if;

    -- 2) Elegir: la candidata (la elegida, o al azar si no hay elección guardada). Si el pool está vacío no se consume.
    if v_nav in ('pick_pokemon', 'pick_festive') then
      if v_pend.offered_event_id is not distinct from new.event_id then
        if v_pend.chosen_avatar_id is not null
           and v_pend.chosen_avatar_id = any (v_pend.offered_avatar_ids)
           and v_pend.chosen_avatar_id not in (select public.navidraft_taken_in_event(new.event_id)) then
          v_cand := v_pend.chosen_avatar_id;
        else
          select o.id into v_cand
          from unnest(v_pend.offered_avatar_ids) as o(id)
          where o.id not in (select public.navidraft_taken_in_event(new.event_id))
          order by random()
          limit 1;
        end if;
        if v_cand is not null then
          v_idx := array_position(v_pend.offered_avatar_ids, v_cand);
          v_cand_shiny := v_pend.offered_shiny[v_idx];
        end if;
      end if;
      if v_cand is null then
        select p.id into v_cand from public.navidraft_candidate_pool(new.user_id, new.event_id, v_nav) as p(id) order by random() limit 1;
      end if;
      if v_cand is null then
        v_nav := null;
      end if;
    end if;

    -- 3) Recién ahora la 420: con pick_festive no se reclama; con pick_pokemon solo si es ganador (el perdedor no gasta el Ditto).
    if v_nav = 'pick_festive' then
      v_reward := null;
    elsif v_nav = 'pick_pokemon' then
      if v_peek = 'winner' then
        v_reward := public.special_unlock_claim(new.user_id, new.event_id);
      end if;
    else
      v_reward := public.special_unlock_claim(new.user_id, new.event_id);
    end if;
  end if;

  if user_has_custom and v_reward is null and v_nav is null then
    -- Con custom no se asigna avatar rotado, salvo que ya haya cobrado un premio en este evento (reinscripción).
    if historical_avatar_id is not null and v_prev is not null then
      new.rotated_avatar_id := historical_avatar_id;
      new.is_shiny := coalesce(historical_is_shiny, false);
      new.special_reward := v_prev;
    end if;
    return new;
  end if;

  if historical_avatar_id is not null then
    new.rotated_avatar_id := historical_avatar_id;
    new.is_shiny := coalesce(historical_is_shiny, false);
    new.special_reward := v_prev;
    return new;
  end if;

  -- Shiny antes de elegir qué Pokémon: chance basal, o más si es el cumpleaños del jugador o el evento cae cerca de él.
  v_today := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  select (de.scheduled_for at time zone 'America/Argentina/Buenos_Aires')::date
  into v_event_date
  from public.draft_events de
  where de.id = new.event_id;
  new.is_shiny := (random() < public.shiny_chance_for(new.user_id, v_event_date, v_today) / 100.0);

  -- Recompensa 420: el ganador sale shiny; el perdedor, Ditto sin shiny.
  if v_reward = 'winner' then
    new.is_shiny := true;
    new.special_reward := 'shiny';
  elsif v_reward = 'loser' then
    new.is_shiny := false;
    new.special_reward := 'ditto';
  end if;

  -- Premio de Navidraft.
  if v_nav = 'shiny50' then
    new.is_shiny := coalesce(v_reward = 'winner', false) or (random() < 0.5);
    new.special_reward := 'nav_shiny50';
  elsif v_nav = 'pick_pokemon' then
    new.is_shiny := coalesce(v_reward = 'winner', false) or coalesce(v_cand_shiny, random() < public.shiny_chance_for(new.user_id, v_event_date, v_today) / 100.0);
    new.special_reward := 'nav_pick_pokemon';
  elsif v_nav = 'pick_festive' then
    new.is_shiny := false;
    new.special_reward := 'nav_pick_festive';
  end if;

  if v_nav in ('pick_pokemon', 'pick_festive') then
    random_avatar_id := v_cand;
    picked_unown_form := null;
  elsif v_reward = 'loser' then
    random_avatar_id := public.special_ditto_avatar_id();
    picked_unown_form := null;
  else
    -- Pool del jugador: activos, no asignados en el evento, Gen 1-2 (o también Gen 3 si lo desbloqueó) y Unown como
    -- UNA sola especie: sólo entra su fila representante (forma 'a') y sólo si ninguna forma de Unown está asignada
    -- en el evento. Probabilidad uniforme entre los elegibles. Los festivos (kind) nunca entran.
    select da.id, da.unown_form
    into random_avatar_id, picked_unown_form
    from public.default_avatars da
    where da.is_active = true
      and da.kind = 'pokemon'
      and (coalesce(da.generation, 1) <= 2 or coalesce(gen3_ok, false))
      and (da.unown_form is null or da.unown_form = 'a')
      and da.id not in (
        select rotated_avatar_id
        from public.event_participants
        where event_id = new.event_id
          and rotated_avatar_id is not null
      )
      and (
        da.unown_form is null
        or not exists (
          select 1
          from public.event_participants ep
          join public.default_avatars d2 on d2.id = ep.rotated_avatar_id
          where ep.event_id = new.event_id
            and d2.unown_form is not null
        )
      )
    order by random()
    limit 1;
  end if;

  -- Salió Unown: la forma depende de la inicial del nombre del jugador (sin la forma, queda la 'a').
  if picked_unown_form is not null then
    select da.id
    into random_avatar_id
    from public.default_avatars da
    where da.unown_form = public.unown_form_for_name(v_display, v_username)
      and da.is_active = true
    limit 1;
    if random_avatar_id is null then
      select da.id into random_avatar_id
      from public.default_avatars da
      where da.unown_form = 'a' and da.is_active = true
      limit 1;
    end if;
  end if;

  -- Consumo del premio de Navidraft (misma transacción que el insert).
  if v_nav is not null then
    update public.navidraft_pending_rewards
    set consumed_event_id = new.event_id,
        consumed_at = now(),
        chosen_avatar_id = case when v_nav in ('pick_pokemon', 'pick_festive') then v_cand else chosen_avatar_id end
    where id = v_pend.id;
  end if;

  new.rotated_avatar_id := random_avatar_id;
  return new;
end;
$$;

-- ===========================================================================
-- 6. Devolución del premio si el evento se cancela o se borra (soft) antes del draft
-- ===========================================================================
create or replace function public.navidraft_release_for_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.navidraft_pending_rewards
  set consumed_event_id = null, consumed_at = null, chosen_avatar_id = null
  where consumed_event_id = p_event_id;
end;
$$;

create or replace function public.navidraft_release_on_event_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if new.draft_started_at is null
       and ((old.cancelled_at is null and new.cancelled_at is not null)
         or (old.deleted_at is null and new.deleted_at is not null)) then
      perform public.navidraft_release_for_event(new.id);
    end if;
  exception when others then
    perform public.achievement_log_error(new.id, 'navidraft_release', sqlstate, sqlerrm);
  end;
  return new;
end;
$$;

drop trigger if exists navidraft_release_on_event_cancel on public.draft_events;
create trigger navidraft_release_on_event_cancel
  after update of cancelled_at, deleted_at on public.draft_events
  for each row execute function public.navidraft_release_on_event_cancel();

-- ===========================================================================
-- 7. RPCs del cliente: candidatas y elección
-- ===========================================================================
-- Devuelve las candidatas PERSISTIDAS de mi premio de elegir para este evento (las sortea y guarda la primera vez; repone las que se
-- tomaron). Vacío si no corresponde: sin sesión, evento no oficial/cancelado/borrado, ya inscripto, o sin premio de elegir en ese grupo.
create or replace function public.navidraft_get_candidates(p_event_id uuid)
returns table (avatar_id uuid, name text, is_shiny boolean, storage_path text, storage_path_shiny text, reward_kind text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ev record;
  v_pend public.navidraft_pending_rewards%rowtype;
  v_ids uuid[] := '{}';
  v_shiny boolean[] := '{}';
  v_need integer;
  v_event_date date;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_chance numeric;
  v_new uuid;
  i integer;
begin
  if v_uid is null then
    return;
  end if;
  select de.workspace_id, de.is_official, de.scheduled_for, de.deleted_at, de.cancelled_at
  into v_ev from public.draft_events de where de.id = p_event_id;
  if not found or v_ev.is_official is distinct from true or v_ev.deleted_at is not null or v_ev.cancelled_at is not null then
    return;
  end if;
  if exists (select 1 from public.event_participants ep where ep.event_id = p_event_id and ep.user_id = v_uid and ep.left_event_at is null) then
    return;
  end if;

  select * into v_pend
  from public.navidraft_pending_rewards r
  where r.user_id = v_uid and r.workspace_id = v_ev.workspace_id and r.consumed_at is null and r.reward_kind in ('pick_pokemon', 'pick_festive')
  for update;
  if not found then
    return;
  end if;

  -- Las ya sorteadas para ESTE evento que siguen libres.
  if v_pend.offered_event_id is not distinct from p_event_id then
    for i in 1 .. coalesce(cardinality(v_pend.offered_avatar_ids), 0) loop
      if v_pend.offered_avatar_ids[i] not in (select public.navidraft_taken_in_event(p_event_id)) then
        v_ids := v_ids || v_pend.offered_avatar_ids[i];
        v_shiny := v_shiny || v_pend.offered_shiny[i];
      end if;
    end loop;
  end if;

  v_need := 5 - cardinality(v_ids);
  if v_need > 0 then
    v_event_date := (v_ev.scheduled_for at time zone 'America/Argentina/Buenos_Aires')::date;
    v_chance := public.shiny_chance_for(v_uid, v_event_date, v_today) / 100.0;
    for v_new in
      select p.id from public.navidraft_candidate_pool(v_uid, p_event_id, v_pend.reward_kind) as p(id)
      where p.id <> all (v_ids)
      order by random()
      limit v_need
    loop
      v_ids := v_ids || v_new;
      v_shiny := v_shiny || (v_pend.reward_kind = 'pick_pokemon' and random() < v_chance);
    end loop;
  end if;

  update public.navidraft_pending_rewards
  set offered_event_id = p_event_id,
      offered_avatar_ids = v_ids,
      offered_shiny = v_shiny,
      chosen_avatar_id = case when chosen_avatar_id = any (v_ids) and offered_event_id is not distinct from p_event_id then chosen_avatar_id else null end
  where id = v_pend.id;

  return query
  select o.id, da.name, v_shiny[o.ord::integer], da.storage_path, da.storage_path_shiny, v_pend.reward_kind
  from unnest(v_ids) with ordinality as o(id, ord)
  join public.default_avatars da on da.id = o.id
  order by o.ord;
end;
$$;

-- Guarda mi elección entre las candidatas persistidas. El consumo ocurre en la inscripción (el insert).
create or replace function public.navidraft_choose_avatar(p_event_id uuid, p_avatar_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ws uuid;
  v_pend public.navidraft_pending_rewards%rowtype;
begin
  if v_uid is null then
    raise exception 'navidraft_not_authenticated' using errcode = '28000';
  end if;
  select de.workspace_id into v_ws from public.draft_events de where de.id = p_event_id and de.is_official;
  if v_ws is null then
    raise exception 'navidraft_no_pending' using errcode = 'P0002';
  end if;
  select * into v_pend
  from public.navidraft_pending_rewards r
  where r.user_id = v_uid and r.workspace_id = v_ws and r.consumed_at is null and r.reward_kind in ('pick_pokemon', 'pick_festive')
  for update;
  if not found then
    raise exception 'navidraft_no_pending' using errcode = 'P0002';
  end if;
  if v_pend.offered_event_id is distinct from p_event_id or not (p_avatar_id = any (v_pend.offered_avatar_ids)) then
    raise exception 'navidraft_not_offered' using errcode = 'P0001';
  end if;
  if p_avatar_id in (select public.navidraft_taken_in_event(p_event_id)) then
    raise exception 'navidraft_candidate_taken' using errcode = 'P0001';
  end if;
  update public.navidraft_pending_rewards set chosen_avatar_id = p_avatar_id where id = v_pend.id;
end;
$$;

-- ===========================================================================
-- 8. Permisos
-- ===========================================================================
revoke all on function public.navidraft_taken_in_event(uuid) from public, anon, authenticated;
revoke all on function public.navidraft_candidate_pool(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.special_unlock_peek(uuid, uuid) from public, anon, authenticated;
revoke all on function public.navidraft_release_for_event(uuid) from public, anon, authenticated;
revoke all on function public.navidraft_release_on_event_cancel() from public, anon, authenticated;
revoke all on function public.navidraft_get_candidates(uuid) from public, anon;
revoke all on function public.navidraft_choose_avatar(uuid, uuid) from public, anon;
grant execute on function public.navidraft_get_candidates(uuid) to authenticated;
grant execute on function public.navidraft_choose_avatar(uuid, uuid) to authenticated;

-- ===========================================================================
-- 9. Verificación
-- ===========================================================================
do $verify$
begin
  if (select count(*) from public.default_avatars where kind = 'festive' and storage_path like 'default-avatars/festive-avatars/%.png'
        and generation is null and storage_path_shiny is null and pokemon_type is null and is_active) < 15 then
    raise exception '0181: faltan los 15 avatares festivos';
  end if;
  if exists (select 1 from public.workspace_avatar_pool() p(id) join public.default_avatars da on da.id = p.id where da.kind <> 'pokemon') then
    raise exception '0181: workspace_avatar_pool devuelve festivos';
  end if;
  if exists (select 1 from public.default_avatars da where da.kind = 'pokemon' and da.storage_path like '%festive-avatars%') then
    raise exception '0181: un festivo quedó como pokemon';
  end if;
  if not has_function_privilege('authenticated', 'public.navidraft_get_candidates(uuid)', 'execute')
     or has_function_privilege('anon', 'public.navidraft_get_candidates(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.special_unlock_peek(uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.navidraft_candidate_pool(uuid, uuid, text)', 'execute') then
    raise exception '0181: permisos de funciones incorrectos';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.draft_events'::regclass and tgname = 'navidraft_release_on_event_cancel' and not tgisinternal) then
    raise exception '0181: falta el trigger de devolución';
  end if;
  if position('kind = ''pokemon''' in (select prosrc from pg_proc where proname = 'assign_rotated_avatar' and pronamespace = 'public'::regnamespace)) = 0 then
    raise exception '0181: assign_rotated_avatar no es la versión nueva';
  end if;
end;
$verify$;

commit;
