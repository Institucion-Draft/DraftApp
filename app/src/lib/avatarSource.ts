/**
 * Qué imagen muestra PlayerAvatar (lógica pura, sin acceso a datos). Migración 0177: el Pokémon "de cuenta" global (users.default_avatar_id)
 * dejó de mostrarse; en su lugar va el Pokémon identitario del jugador EN ESE GRUPO (workspace_member_avatars).
 *
 * Orden de prioridad:
 *   1. Foto propia (custom), salvo que la inscripción haya cobrado la recompensa de la partida 420 (entonces gana el Pokémon).
 *   2. Dentro de un evento: el Pokémon rotado de la inscripción (event_participants.rotated_avatar_id).
 *   3. Dentro de un evento o de una pantalla de grupo: el Pokémon identitario del grupo (solo si se conoce el grupo).
 *   4. La inicial sobre un color.
 * Con `outsideEvent` nunca se muestra un Pokémon: solo la foto propia o la inicial.
 */

export type AvatarSourceKind = 'custom' | 'rotated' | 'group' | 'initial';

export type AvatarSource = { kind: AvatarSourceKind; path: string | null };

export function resolveAvatarSource(input: {
  customPath: string | null | undefined;
  /** La inscripción cobró la recompensa de la partida 420 y hay sprite: el Pokémon rotado pisa a la foto propia. */
  rewardOverride: boolean;
  outsideEvent: boolean;
  hasParticipant: boolean;
  rotatedPath: string | null | undefined;
  groupPath: string | null | undefined;
}): AvatarSource {
  if (input.customPath && !input.rewardOverride) return { kind: 'custom', path: input.customPath };
  if (input.outsideEvent) return { kind: 'initial', path: null };
  if (input.hasParticipant && input.rotatedPath) return { kind: 'rotated', path: input.rotatedPath };
  if (input.groupPath) return { kind: 'group', path: input.groupPath };
  return { kind: 'initial', path: null };
}

/**
 * ¿Hace falta consultar el Pokémon del grupo? Solo si hay grupo, no se está fuera de evento, la foto propia no gana y no hay rotado que mostrar.
 * Evita una consulta extra en el caso común (avatares dentro de un evento).
 */
export function needsGroupAvatar(input: {
  workspaceId: string | null | undefined;
  outsideEvent: boolean;
  customWins: boolean;
  hasParticipant: boolean;
  rotatedPath: string | null | undefined;
}): boolean {
  if (!input.workspaceId || input.outsideEvent || input.customWins) return false;
  return !(input.hasParticipant && !!input.rotatedPath);
}

/** Sprite normal o shiny (con respaldo al normal si el shiny no está cargado). */
export function spritePath(
  normal: string | null | undefined,
  shiny: string | null | undefined,
  isShiny: boolean
): string | null {
  if (isShiny && shiny) return shiny;
  return normal ?? null;
}

/**
 * Clave del caché de imagen con participante. El participante pertenece a un solo evento (y por lo tanto a un solo grupo), así que la
 * clave no necesita el grupo. El espejo (Ditto) va en la clave para no pisar el sprite del participante real.
 */
export function avatarCacheKey(
  participantId: string | undefined,
  isMemberB: boolean,
  mirrorPid: string | undefined,
  mirrorIsB: boolean
): string | null {
  if (participantId == null || participantId === '') return null;
  const base = `${participantId}|${isMemberB ? 'b' : 'a'}`;
  return mirrorPid ? `${base}>${mirrorPid}|${mirrorIsB ? 'b' : 'a'}` : base;
}

/**
 * Clave del caché sin participante. Con grupo es POR GRUPO (`ws:<workspaceId>:<userId>`): el mismo jugador tiene un Pokémon distinto en
 * cada grupo, y una clave solo por usuario mezclaría los grupos.
 */
export function avatarFallbackCacheKey(userId: string, workspaceId?: string | null): string {
  return workspaceId ? `ws:${workspaceId}:${userId}` : `user:${userId}`;
}
