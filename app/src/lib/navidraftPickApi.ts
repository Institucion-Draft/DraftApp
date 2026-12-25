/** RPC del premio de Navidraft al inscribirse (0181). Los helpers puros están en navidraftPick.ts. */
import { supabase } from './supabase';
import type { PickCandidate } from './navidraftPick';
import { isPickKind } from './navidraftPick';

/** Candidatas persistidas de mi premio de elegir para el evento. [] si no corresponde. Lanza si el servidor falla. */
export async function fetchPickCandidates(eventId: string): Promise<PickCandidate[]> {
  const { data, error } = await supabase.rpc('navidraft_get_candidates', { p_event_id: eventId });
  if (error) throw error;
  return ((data ?? []) as PickCandidate[]).filter((c) => isPickKind(c.reward_kind));
}

/** Guarda la elección (el premio se consume recién en el insert de la inscripción). */
export async function choosePickCandidate(eventId: string, avatarId: string): Promise<void> {
  const { error } = await supabase.rpc('navidraft_choose_avatar', { p_event_id: eventId, p_avatar_id: avatarId });
  if (error) throw error;
}

/** Tras inscribirme: ¿qué premio de Navidraft se consumió en esta inscripción y con qué sprite? Null si ninguno. */
export async function fetchMyConsumedReward(eventId: string, userId: string): Promise<{
  special_reward: string;
  is_shiny: boolean;
  name: string;
  storage_path: string;
  storage_path_shiny: string | null;
} | null> {
  const { data, error } = await supabase
    .from('event_participants')
    .select('special_reward, is_shiny, default_avatars!event_participants_rotated_avatar_id_fkey (name, storage_path, storage_path_shiny)')
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as unknown as {
    special_reward: string | null;
    is_shiny: boolean | null;
    default_avatars: { name: string; storage_path: string; storage_path_shiny: string | null } | { name: string; storage_path: string; storage_path_shiny: string | null }[] | null;
  };
  const da = Array.isArray(row.default_avatars) ? row.default_avatars[0] : row.default_avatars;
  if (!row.special_reward || !row.special_reward.startsWith('nav_') || !da) return null;
  return { special_reward: row.special_reward, is_shiny: !!row.is_shiny, name: da.name, storage_path: da.storage_path, storage_path_shiny: da.storage_path_shiny };
}
