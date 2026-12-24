/**
 * Regalo de Navidraft (cliente de la fase 4): helpers puros (la API de las RPC está en navidraftGiftApi.ts) (frases, cuenta regresiva, estado).
 * El efecto real del premio (moneda shiny / elegir entre 5) es de la fase 5; acá solo se muestra cuál de los 3 tocó.
 */

export type GiftRewardKind = 'shiny50' | 'pick_pokemon' | 'pick_festive';

export type MyGift = {
  id: string;
  year: number;
  granted_event_id: string | null;
  granted_at: string;
  expires_at: string;
  seen_at: string | null;
  opened_at: string | null;
  revealed_reward: GiftRewardKind | null;
  expired: boolean;
};

/** Frase de cada recompensa (se muestra SOLO la que tocó). */
export const GIFT_REWARD_PHRASES: Record<GiftRewardKind, string> = {
  shiny50: 'En tu próxima inscripción, tu pokemón tiene 50% de ser shiny.',
  pick_pokemon: 'En tu próxima inscripción, elegís tu pokemón entre 5.',
  pick_festive: 'En tu próxima inscripción, elegís tu avatar entre 5 no-pokemón.',
};

export function giftRewardPhrase(kind: string | null | undefined): string {
  return kind && kind in GIFT_REWARD_PHRASES ? GIFT_REWARD_PHRASES[kind as GiftRewardKind] : '';
}

/** Milisegundos restantes hasta el vencimiento (nunca negativo). Fecha inválida: 0. */
export function giftMsLeft(expiresAt: string | null | undefined, nowMs: number): number {
  const t = expiresAt ? new Date(expiresAt).getTime() : NaN;
  return Number.isFinite(t) ? Math.max(0, t - nowMs) : 0;
}

/** H:MM:SS (las horas sin tope ni cero a la izquierda). */
export function formatGiftCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export type GiftStatus = 'closed' | 'expired' | 'opened';

/** Estado de MI regalo: abierto, vencido sin abrir (con el reloj local) o cerrado y vigente. */
export function giftStatus(g: Pick<MyGift, 'opened_at' | 'expires_at'>, nowMs: number): GiftStatus {
  if (g.opened_at) return 'opened';
  return giftMsLeft(g.expires_at, nowMs) <= 0 ? 'expired' : 'closed';
}

/**
 * ¿Corresponde el aviso "Feliz Navidraft" en este evento? Solo si el regalo lo otorgó ESTE evento, todavía no se vio, no está abierto y no
 * venció.
 */
export function shouldShowGiftWelcome(g: MyGift | null | undefined, eventId: string, nowMs: number): boolean {
  return !!g && g.granted_event_id === eventId && !g.seen_at && !g.opened_at && giftStatus(g, nowMs) === 'closed';
}

/** Mi regalo otorgado por este evento (null si no hay). */
export function myGiftForEvent(gifts: MyGift[], eventId: string): MyGift | null {
  return gifts.find((g) => g.granted_event_id === eventId) ?? null;
}

/** Mensaje para un error de navidraft_open_gift. */
export function openGiftErrorMessage(message: string | null | undefined): string {
  const m = message ?? '';
  if (m.includes('navidraft_gift_expired')) return 'El regalo venció: ya no se puede abrir.';
  if (m.includes('navidraft_gift_already_opened')) return 'Este regalo ya estaba abierto.';
  if (m.includes('navidraft_gift_without_event')) return 'Este regalo ya no se puede abrir.';
  return 'No se pudo abrir el regalo. Probá de nuevo.';
}
