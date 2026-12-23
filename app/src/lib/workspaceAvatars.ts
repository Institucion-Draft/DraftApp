import { supabase } from './supabase';
import { defaultAvatarPublicUrl } from './avatarUrl';
import { spritePath } from './avatarSource';

type GroupAvatarRow = {
  user_id: string;
  is_shiny?: boolean | null;
  default_avatars?: { storage_path: string; storage_path_shiny?: string | null } | { storage_path: string; storage_path_shiny?: string | null }[] | null;
};

/**
 * URL del sprite del Pokémon identitario de varios jugadores en un grupo (workspace_member_avatars, 0177), por user_id. Para las pantallas que
 * arman la imagen sin PlayerAvatar (p. ej. la lista de eventos). Solo los miembros del grupo pueden leerlo: ante un error o sin permiso devuelve {}.
 */
export async function fetchGroupAvatarUrls(workspaceId: string, userIds: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  if (userIds.length === 0) return out;
  const { data, error } = await supabase
    .from('workspace_member_avatars')
    .select('user_id, is_shiny, default_avatars (storage_path, storage_path_shiny)')
    .eq('workspace_id', workspaceId)
    .in('user_id', userIds);
  if (error) return out;
  for (const row of (data ?? []) as unknown as GroupAvatarRow[]) {
    const da = Array.isArray(row.default_avatars) ? (row.default_avatars[0] ?? null) : (row.default_avatars ?? null);
    out[row.user_id] = defaultAvatarPublicUrl(spritePath(da?.storage_path, da?.storage_path_shiny, !!row.is_shiny));
  }
  return out;
}
