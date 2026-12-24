/** API de las RPC del regalo de Navidraft (0179/0180). Los helpers puros están en navidraftGift.ts. */
import { supabase } from './supabase';
import type { GiftRewardKind, MyGift } from './navidraftGift';

export async function fetchMyGifts(): Promise<MyGift[]> {
  const { data, error } = await supabase.rpc('get_my_navidraft_gifts');
  if (error) throw error;
  return (data ?? []) as MyGift[];
}

/** user_id -> ¿abierto? de los regalos otorgados por el evento (0180). Sin datos sensibles. */
export async function fetchEventGiftStates(eventId: string): Promise<Map<string, boolean>> {
  const { data, error } = await supabase.rpc('get_event_navidraft_gifts', { p_event_id: eventId });
  if (error) throw error;
  return new Map(((data ?? []) as { user_id: string; opened: boolean }[]).map((r) => [r.user_id, !!r.opened]));
}

export async function ackGiftSeen(giftId: string): Promise<void> {
  const { error } = await supabase.rpc('ack_navidraft_gift_seen', { p_gift_id: giftId });
  if (error) throw error;
}

/** Abre el regalo y devuelve la recompensa sorteada. Lanza con el mensaje del servidor si falla. */
export async function openGift(giftId: string): Promise<GiftRewardKind> {
  const { data, error } = await supabase.rpc('navidraft_open_gift', { p_gift_id: giftId });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { reward_kind?: string } | null;
  const kind = row?.reward_kind;
  if (kind !== 'shiny50' && kind !== 'pick_pokemon' && kind !== 'pick_festive') throw new Error('respuesta inesperada de navidraft_open_gift');
  return kind;
}
