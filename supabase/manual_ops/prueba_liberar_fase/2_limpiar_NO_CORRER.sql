-- ███████████████████████████████████████████████████████████████████████████████████████
-- ███  NO CORRER HASTA TERMINAR DE PROBAR                                             ███
-- ███████████████████████████████████████████████████████████████████████████████████████
--
-- Marca como borrados (deleted_at) los eventos "SANDBOX liberar fase" del workspace. No hace ningún delete físico.
-- Pegar el archivo entero en el SQL Editor de Supabase y ejecutar. Devuelve los eventos que marcó.

update public.draft_events
set deleted_at = now()
where workspace_id = '804dbb96-c97d-4be5-a017-691657d5ece0'
  and name like 'SANDBOX liberar fase%'
  and is_official = false
  and deleted_at is null
returning id, name, deleted_at;
