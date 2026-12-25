import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Image,
  Alert,
  RefreshControl,
  Modal,
  FlatList,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { MainStackParamList } from '../navigation/mainStackParams';
import { hierarchicalHeaderBack } from '../navigation/hierarchicalBack';
import { avatarPublicUrl } from '../lib/avatarUrl';
import PlayerAvatar from '../components/PlayerAvatar';
import { NavidraftGiftBadge, NavidraftGiftModals, useNavidraftGifts } from '../components/NavidraftGift';
import { NavidraftPickModal, NavidraftCoinModal, type CoinResult } from '../components/NavidraftPickModals';
import { fetchPickCandidates, choosePickCandidate, fetchMyConsumedReward } from '../lib/navidraftPickApi';
import type { PickCandidate } from '../lib/navidraftPick';
import UnseenDot from '../components/UnseenDot';
import { hasUnseenEventAchievements } from '../lib/achievements';
import type { MtgColor } from '../lib/database.types';
import { BIRTHDAY_EMOJI, isBirthdayUser, nameWithCake } from '../lib/birthday';
import { useBirthdayUserIds } from '../lib/birthdayToday';
import { MTG_COLOR_HEX } from '../components/ColorFlag';
import ProDeCManaC from '../components/ProDeCManaC';
import { getEventStatusLabel } from '../lib/labels';
import { formatEventMode } from '../lib/eventMode';
import { isDraftStarted, seatingBlocksStart, seatingButton } from '../lib/eventSeating';
import { fetchSeatingState } from '../lib/eventSeatingApi';
import { knockoutPlayerCountProblem, normalizeCompetitionFormat } from '../lib/eventMode';
import { isConcludeAvailable } from '../lib/concludeAvailability';
import { CUP_CONSUELO_NAME, KNOCKOUT_BRACKET_ORIGIN, cupPrimaName, isKnockoutCupOrigin } from '../lib/knockoutRounds';
import { genderedWord, resolveGenderedText, type Gender } from '../lib/genderText';
import { useMyGender } from '../contexts/AuthContext';
import {
  getTwoWayTieFirstPlaceParticipantIds,
  pairingIsBetweenParticipants,
  type PairingSummary,
} from '../lib/tiebreakLeaders';
import { generateEventPairings } from '../lib/generateEventPairings';
import { concludeRoundRobin } from '../lib/concludeRoundRobin';
import { computeAndCreateFirstPlaceTiebreakGroup } from '../lib/roundRobinFirstPlaceTiebreak';
import { computeAndCreateTop4Bracket } from '../lib/roundRobinTop4Bracket';
import { computeAndCreateSwissTop4Bracket } from '../lib/swissTop4Bracket';
import { computePickTimeline, DEFAULT_TIMER_PARAMS } from '../lib/draftTimer';
import { clearTimerSession } from '../lib/draftTimerStore';
import { shouldShowTimerButton } from '../lib/draftTimerSession';
import { canDeleteCancelledEvent, deleteEventRpcName, needsMatchCountForDelete, showStandingsButton } from '../lib/eventPermissions';
import { useTheme, useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

type Props = NativeStackScreenProps<MainStackParamList, 'EventDetail'>;

type EventRow = {
  id: string;
  workspace_id: string;
  name: string;
  avatar_path: string | null;
  status: 'scheduled' | 'drafting' | 'playing' | 'completed' | 'cancelled' | 'concluded';
  event_type: 'draft' | 'tournament' | 'pepidraft' | 'two_headed_giant';
  competition_format?: 'round_robin' | 'swiss' | 'zones_knockout' | 'knockout' | null;
  topcut_format?: 'bo1' | 'bo3' | null;
  random_seating_enabled?: boolean | null;
  top_size?: number | null;
  match_format?: 'bo1' | 'bo2' | 'bo3' | null;
  current_swiss_round?: number | null;
  swiss_rounds_total?: number | null;
  swiss_rounds_manual?: number | null;
  /** Grupos + Copa (0136): null hasta que se sortean las zonas (draw_zones). */
  zones_drawn_at?: string | null;
  /** Grupos + Copa (0137): la fase de grupos terminó (todos los pairings de zona e interzonal resueltos). */
  zones_phase_completed_at?: string | null;
  zones_count?: number | null;
  giant_randomization_done?: boolean | null;
  scheduled_for: string;
  cube_id: string | null;
  venue_id: string | null;
  notes: string | null;
  draft_started_at: string | null;
  draft_ended_at: string | null;
  champion_user_id: string | null;
  champion_decided_by: string | null;
  polemica_winners: string[] | null;
  recognition_winners: string[] | null;
  event_ended_at: string | null;
  final_pending: boolean | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  deleted_at: string | null;
  event_organizer_user_id: string;
  is_official?: boolean | null;
  is_timed_draft?: boolean | null;
  timer_packs?: number[] | null;
  timer_alpha?: number | null;
  timer_beta?: number | null;
  timer_gamma?: number | null;
  timer_delta?: number | null;
  timer_rho?: number | null;
  timer_tmin?: number | null;
  timer_tmax?: number | null;
  timer_color?: string | null;
};

type ParticipantView = {
  id: string;
  user_id: string;
  left_event_at: string | null;
  member_b_user_id?: string | null;
  giant_name?: string | null;
  users:
    | {
        username: string;
        display_name: string;
        gender?: Gender | null;
        custom_avatar_path: string | null;
        default_avatars: { storage_path: string } | { storage_path: string }[] | null;
      }
    | {
        username: string;
        display_name: string;
        gender?: Gender | null;
        custom_avatar_path: string | null;
        default_avatars: { storage_path: string } | { storage_path: string }[] | null;
      }[]
    | null;
};

/** Un candidato a recibir la posta ("Delegar facultades") — un participante role='player' activo,
 *  o cada miembro individual de una fila de two-headed giant (el gigante puede ceder a A o a B). */
type DelegateCandidate = {
  key: string;
  participantId: string;
  userId: string;
  isMemberB: boolean;
  name: string;
};

type TiebreakGroupParticipantRow = {
  participant_id: string;
  user_id: string;
  seed: number;
  users:
    | { display_name: string | null }
    | { display_name: string | null }[]
    | null;
};

type ActiveTiebreakGroupState = {
  id: string;
  group_type: string;
  round_number: number;
  champion_user_id: string | null;
  /** 'swiss_topcut' = bracket post-suizo; 'tiebreak' = desempate clásico. */
  group_origin?: string | null;
  participants: TiebreakGroupParticipantRow[];
};

/**
 * Desempate de group_type='fourth_place': el 4to puesto real de round_robin_bo1_top4
 * (group_origin='round_robin_fourth_place', ver 0071) o el 1er puesto de round_robin BO3
 * clásico (group_origin='round_robin_first_place', ver 0075). Se arma aparte, leyendo
 * event_tiebreak_bracket_matches + pending_bracket_matches directamente, sin tocar el
 * mecanismo viejo de multiTiebreakGroup.participants (que para 'round_robin_fourth_place' no
 * contiene a los que están en disputa, solo a los 3 ya resueltos).
 */
type FourthPlaceTiebreakState = {
  /** Partidos jugables ahora mismo (1 en grupos de 2/3, hasta 2 en paralelo en grupos de 4). */
  playable: { id: string; pairingId: string | null; aName: string; bName: string }[];
  /** Quien tiene bye: ya está en el desempate pero no juega hasta que se resuelva otro partido. */
  waitingNames: string[];
};

function relationOne<T>(x: T | T[] | null | undefined): T | null {
  if (x == null) return null;
  return Array.isArray(x) ? (x[0] ?? null) : x;
}

function formatDraftNetDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}min` : `${h}h`;
  if (m > 0) return s > 0 ? `${m} min ${s}s` : `${m} min`;
  return `${s}s`;
}

/** Lista legible en español: "A, B y C". */
function formatNamesList(names: string[]): string {
  const n = names.filter(Boolean);
  if (n.length === 0) return '';
  if (n.length === 1) return n[0]!;
  if (n.length === 2) return `${n[0]} y ${n[1]}`;
  return `${n.slice(0, -1).join(', ')} y ${n[n.length - 1]}`;
}


function isBuenosAiresSameCalendarDay(scheduledFor: string, when: Date = new Date()): boolean {
  const dayA = new Date(scheduledFor).toLocaleDateString('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  });
  const dayB = when.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
  return dayA === dayB;
}

export default function EventDetailScreen({ route, navigation }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const isFocused = useIsFocused();
  const birthdayIds = useBirthdayUserIds();
  const [participantColors, setParticipantColors] = useState<Record<string, MtgColor[]>>({});
  const { eventId, workspaceId: routeWorkspaceId } = route.params;
  const [event, setEvent] = useState<EventRow | null>(null);
  const [participants, setParticipants] = useState<ParticipantView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isOrganizer, setIsOrganizer] = useState(false);
  /** Evento cancelado, oficial y visto por quien solo tiene la posta: ¿tiene alguna partida? null = todavía no se sabe (no se ofrece "Eliminar evento"). */
  const [cancelledHasMatches, setCancelledHasMatches] = useState<boolean | null>(null);
  const [isWorkspaceMember, setIsWorkspaceMember] = useState(false);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  // Regalo de Navidraft (fase 4): estado de todos los participantes + el mío; los modales van al final del render.
  const giftCtl = useNavidraftGifts({ eventId, isFocused, myUserId, draftEnded: !!event?.draft_ended_at });
  const myGender = useMyGender();
  /** Sorteo de lugares publicado (vigente u obsoleto); null si no hay o el toggle está OFF. */
  const [seatingState, setSeatingState] = useState<{ is_current: boolean } | null>(null);
  const [myParticipantId, setMyParticipantId] = useState<string | null>(null);
  const [diaryAchievementsUnseen, setDiaryAchievementsUnseen] = useState(false);
  const [myMemberDeclared, setMyMemberDeclared] = useState(false);
  const [prodeCVoteCount, setProdeCVoteCount] = useState<number | null>(null);
  const [prodeCCompact, setProdeCCompact] = useState(false);
  const [cubeName, setCubeName] = useState<string | null>(null);
  const [venueName, setVenueName] = useState<string | null>(null);
  /** Copa (0135): campeón de la Copa Consuelo (su grupo ya tiene la final resuelta). */
  const [consueloChampionUserId, setConsueloChampionUserId] = useState<string | null>(null);
  const [championName, setChampionName] = useState<string | null>(null);
  const [championGender, setChampionGender] = useState<Gender | null>(null);
  const [tiebreakBanner, setTiebreakBanner] = useState<{
    pairingId: string;
    nameA: string;
    nameB: string;
  } | null>(null);
  const [activeTiebreakGroup, setActiveTiebreakGroup] = useState<ActiveTiebreakGroupState | null>(null);
  const [tiebreakVsNav, setTiebreakVsNav] = useState<{ pairingId: string; opponentName: string }[]>([]);
  const [currentUserInBracketWaiting, setCurrentUserInBracketWaiting] = useState(false);
  const [fourthPlaceTiebreak, setFourthPlaceTiebreak] = useState<FourthPlaceTiebreakState | null>(null);
  const [fourthPlaceMyVsNav, setFourthPlaceMyVsNav] = useState<{ pairingId: string; opponentName: string } | null>(
    null
  );
  const firstRef = useRef(true);
  const [, setDraftDurationTick] = useState(0);
  const [delegateModalVisible, setDelegateModalVisible] = useState(false);
  const [delegateCandidates, setDelegateCandidates] = useState<DelegateCandidate[]>([]);
  const [loadingDelegateCandidates, setLoadingDelegateCandidates] = useState(false);
  const [transferringPosta, setTransferringPosta] = useState(false);
  // Confirmación y error dentro del mismo Modal: iOS no deja presentar un segundo Modal (el de Alert.alert) encima.
  const [delegateConfirm, setDelegateConfirm] = useState<DelegateCandidate | null>(null);
  const [delegateError, setDelegateError] = useState('');

  const load = useCallback(async () => {
    setProdeCVoteCount(null);
    const { data, error } = await supabase
      .from('draft_events')
      .select(
        'id, workspace_id, name, avatar_path, status, event_type, competition_format, top_size, match_format, topcut_format, random_seating_enabled, current_swiss_round, swiss_rounds_total, swiss_rounds_manual, scheduled_for, cube_id, venue_id, notes, zones_drawn_at, zones_phase_completed_at, zones_count, draft_started_at, draft_ended_at, champion_user_id, champion_decided_by, polemica_winners, recognition_winners, event_ended_at, final_pending, cancelled_at, cancelled_by, deleted_at, giant_randomization_done, is_timed_draft, timer_packs, timer_alpha, timer_beta, timer_gamma, timer_delta, timer_rho, timer_tmin, timer_tmax, timer_color, event_organizer_user_id, is_official'
      )
      .eq('id', eventId)
      .maybeSingle();

    if (error || !data) {
      console.error('EVENT LOAD ERROR:', JSON.stringify(error));
      Alert.alert('Error', 'No se pudo cargar el evento.');
      setEvent(null);
      setActiveTiebreakGroup(null);
      setTiebreakVsNav([]);
      setCurrentUserInBracketWaiting(false);
      setFourthPlaceTiebreak(null);
      setFourthPlaceMyVsNav(null);
      return;
    }
    const e = data as EventRow;
    setEvent(e);
    // Sorteo de lugares: se refresca junto con el resto del evento (al enfocar la pantalla y con el pull-to-refresh).
    if (e.random_seating_enabled) {
      void fetchSeatingState(eventId).then(setSeatingState).catch(() => setSeatingState(null));
    } else {
      setSeatingState(null);
    }
    setTiebreakBanner(null);
    setActiveTiebreakGroup(null);
    setTiebreakVsNav([]);
    setCurrentUserInBracketWaiting(false);
    setFourthPlaceTiebreak(null);
    setFourthPlaceMyVsNav(null);
    setChampionName(null);
    setChampionGender(null);

    if (e.champion_user_id) {
      const championRes = await supabase
        .from('users')
        .select('display_name, gender')
        .eq('id', e.champion_user_id)
        .maybeSingle();
      if (!championRes.error) {
        const championUser = championRes.data as { display_name?: string | null; gender?: Gender | null } | null;
        setChampionName(championUser?.display_name ?? null);
        setChampionGender(championUser?.gender ?? null);
      }
    }

    const meRes = await supabase.auth.getUser();
    const currentUserId = meRes.data.user?.id ?? null;
    setMyUserId(currentUserId);

    const [roleRes, partsRes, cubeRes, venueRes] = await Promise.all([
      currentUserId
        ? supabase
            .from('workspace_members')
            .select('role')
            .eq('workspace_id', e.workspace_id)
            .eq('user_id', currentUserId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase
        .from('event_participants')
        .select(
          `
          id,
          user_id,
          left_event_at,
          member_b_user_id,
          giant_name,
          users!event_participants_user_id_fkey (
            username,
            display_name,
            gender,
            custom_avatar_path,
            default_avatars (storage_path)
          )
        `
        )
        .eq('event_id', e.id)
        .eq('role', 'player'),
      e.cube_id ? supabase.from('cubes').select('name').eq('id', e.cube_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      e.venue_id ? supabase.from('venues').select('name').eq('id', e.venue_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);

    if (roleRes.error) {
      if (__DEV__) {
        console.error('Error cargando rol del workspace:', roleRes.error);
      }
    }
    const role = roleRes.data?.role as 'organizer' | 'member' | undefined;
    setIsOrganizer(role === 'organizer');
    setIsWorkspaceMember(role === 'organizer' || role === 'member');
    if (partsRes.error) {
      if (__DEV__) {
        console.error('Error cargando participantes del evento:', partsRes.error);
      }
      setActiveTiebreakGroup(null);
      Alert.alert(
        'Error',
        partsRes.error.message ?? 'No se pudieron cargar los participantes.'
      );
      return;
    }

    const p = (partsRes.data ?? []) as ParticipantView[];
    // Deduplicate by id — the nested default_avatars join can return duplicate rows when
    // a user has multiple default_avatars entries.
    const seen = new Set<string>();
    setParticipants(p.filter((ep) => (seen.has(ep.id) ? false : (seen.add(ep.id), true))));

    // Top 4: se arma cuando la fase regular está definida, es decir, sin pendientes o con pendientes que no
    // pueden cambiar quiénes clasifican ni quiénes empatan (0170; computeAndCreateTop4Bracket lo evalúa y los
    // RPCs son idempotentes). Con campeón ya definido no se arma nada más.
    if (e.status === 'playing' && e.competition_format === 'round_robin' && e.top_size === 4 && !e.champion_user_id) {
      await computeAndCreateTop4Bracket(
        e.id,
        e.match_format === 'bo2',
        p.map((part) => ({ id: part.id, left_event_at: part.left_event_at }))
      );
    }

    // Suizo (top_size=4 fijo, Fase 6.6): mismo patrón que round_robin arriba — se re-evalúa
    // cada vez que alguien abre esta pantalla mientras el evento está playing, sin trigger de
    // respaldo server-side (create_swiss_top4_bracket es idempotente: no crea un segundo
    // bracket si ya existe). A diferencia de round_robin, "fase regular 100% resuelta" para
    // Suizo es "llegamos a la última ronda Y todos sus pairings están resueltos" — no "todos
    // los pairings del evento", que en Suizo incluye filas swiss_round=null nunca programadas.
    if (e.status === 'playing' && e.competition_format === 'swiss' && e.top_size === 4) {
      const totalSwissRounds = e.swiss_rounds_manual ?? e.swiss_rounds_total ?? null;
      const currentRound = e.current_swiss_round ?? null;
      if (totalSwissRounds != null && currentRound != null && currentRound >= totalSwissRounds) {
        const swissPairingsRes = await supabase
          .from('pairings')
          .select('official_winner_participant_id, official_draw')
          .eq('event_id', e.id)
          .eq('swiss_round', currentRound);
        if (!swissPairingsRes.error && swissPairingsRes.data) {
          const swissPairings = swissPairingsRes.data as {
            official_winner_participant_id: string | null;
            official_draw: boolean;
          }[];
          const lastSwissRoundResolved =
            swissPairings.length > 0 &&
            swissPairings.every((pr) => pr.official_winner_participant_id != null || pr.official_draw);
          if (lastSwissRoundResolved) {
            await computeAndCreateSwissTop4Bracket(e.id);
          }
        }
      }
    }

    // round_robin BO3 clásico (top_size null, sin top4): desempate de 1er puesto (0075).
    // compute_event_champion detecta el empate (2+ líderes en winrate) y solo marca
    // final_pending=true — el cliente arma acá el grupo con la cascada completa de
    // tanda1/tanda2 de podium.ts (head-to-head → calidad de rivales → hash), igual patrón que
    // round_robin + top_size=4 usa arriba para el 4to puesto. Requiere top_size==null: un evento
    // con top_size=4 resuelve el campeón vía el bracket de arriba, no por esta vía.
    if (
      e.status === 'playing' &&
      e.competition_format === 'round_robin' &&
      e.top_size == null &&
      e.final_pending === true &&
      !e.champion_user_id
    ) {
      // status='active': puede haber una fila vieja de este mismo group_origin ya resuelta
      // (0086 — un recálculo tras un abandono cierra en vez de borrar, para preservar el
      // resaltado de disputa en StandingsScreen) conviviendo con el evento sin bloquear un
      // desempate nuevo — .maybeSingle() sigue siendo seguro porque a lo sumo hay 1 fila activa.
      const existingFirstPlaceGroupRes = await supabase
        .from('event_tiebreak_groups')
        .select('id')
        .eq('event_id', e.id)
        .eq('group_origin', 'round_robin_first_place')
        .eq('status', 'active')
        .maybeSingle();
      if (!existingFirstPlaceGroupRes.error && !existingFirstPlaceGroupRes.data) {
        const isBo2 = e.match_format === 'bo2';
        await computeAndCreateFirstPlaceTiebreakGroup(
          e.id,
          isBo2,
          p.map((part) => ({ id: part.id, left_event_at: part.left_event_at }))
        );
      }
    }

    let multiTiebreakGroup: ActiveTiebreakGroupState | null = null;
    const activeGroupRes = await supabase
      .from('event_tiebreak_groups')
      .select('id, group_type, round_number, champion_user_id, group_origin')
      .eq('event_id', e.id)
      .eq('status', 'active')
      // Copa (0135): puede haber dos cuadros activos (principal y 2da oportunidad); este banner no los usa.
      .not('group_origin', 'in', '(knockout_bracket,knockout_second_chance)')
      .maybeSingle();

    if (!activeGroupRes.error && activeGroupRes.data) {
      const ag = activeGroupRes.data as {
        id: string;
        group_type: string;
        round_number: number;
        champion_user_id: string | null;
        group_origin?: string | null;
      };
      const gpRes = await supabase
        .from('event_tiebreak_group_participants')
        .select('participant_id, user_id, seed, users:user_id (display_name)')
        .eq('group_id', ag.id);
      if (!gpRes.error && gpRes.data) {
        multiTiebreakGroup = {
          ...ag,
          participants: gpRes.data as TiebreakGroupParticipantRow[],
        };
      }
    }
    setActiveTiebreakGroup(multiTiebreakGroup);

    // group_type='fourth_place' cubre tanto el desempate real de 4to puesto de
    // round_robin_bo1_top4 (group_origin='round_robin_fourth_place') como el desempate de 1er
    // puesto de round_robin BO3 clásico (group_origin='round_robin_first_place', 0075) — mismo
    // armado de datos (event_tiebreak_bracket_matches + pending_bracket_matches), solo cambia
    // el copy del banner más abajo.
    const isFourthPlaceGroup = multiTiebreakGroup?.group_type === 'fourth_place';

    // Desempate por el 4to/1er puesto: estado propio, independiente del mecanismo viejo de abajo
    // (que asume multiTiebreakGroup.participants = quienes juegan, algo falso para este
    // group_type — acá esa tabla puede tener a los 3 ya resueltos, ver 0071, o a todos los
    // empatados, ver 0075).
    let fourthPlaceState: FourthPlaceTiebreakState | null = null;
    let fourthPlaceMyVs: { pairingId: string; opponentName: string } | null = null;
    if (multiTiebreakGroup && isFourthPlaceGroup) {
      const [groupRowRes, bmRes] = await Promise.all([
        supabase
          .from('event_tiebreak_groups')
          .select('pending_bracket_matches')
          .eq('id', multiTiebreakGroup.id)
          .maybeSingle(),
        supabase
          .from('event_tiebreak_bracket_matches')
          .select('id, pairing_id, participant_a_id, participant_b_id, winner_participant_id')
          .eq('group_id', multiTiebreakGroup.id),
      ]);

      if (!bmRes.error && bmRes.data) {
        const rows = bmRes.data as {
          id: string;
          pairing_id: string | null;
          participant_a_id: string;
          participant_b_id: string;
          winner_participant_id: string | null;
        }[];
        const pending = (groupRowRes.data?.pending_bracket_matches ?? null) as
          | { a?: { participantId?: string }; b?: { participantId?: string } }[]
          | null;

        const nameFor = (pid: string) =>
          relationOne(p.find((x) => x.id === pid)?.users)?.display_name?.trim() || 'Jugador';
        const userIdFor = (pid: string) => p.find((x) => x.id === pid)?.user_id ?? null;

        const playableRows = rows.filter((r) => r.winner_participant_id == null);
        const playableIds = new Set<string>();
        for (const r of playableRows) {
          playableIds.add(r.participant_a_id);
          playableIds.add(r.participant_b_id);
        }
        const eliminatedIds = new Set<string>();
        for (const r of rows) {
          if (r.winner_participant_id == null) continue;
          eliminatedIds.add(
            r.winner_participant_id === r.participant_a_id ? r.participant_b_id : r.participant_a_id
          );
        }
        const concreteIds = new Set<string>();
        for (const m of pending ?? []) {
          if (m.a?.participantId) concreteIds.add(m.a.participantId);
          if (m.b?.participantId) concreteIds.add(m.b.participantId);
        }
        // Bye: participante concreto en la estructura completa que ni juega ahora ni ya perdió.
        // Con los tamaños de grupo soportados (2/3/4) nunca hay más de un partido jugable a la
        // vez mientras esto pasa.
        const waitingIds = [...concreteIds].filter((id) => !playableIds.has(id) && !eliminatedIds.has(id));

        fourthPlaceState = {
          playable: playableRows.map((r) => ({
            id: r.id,
            pairingId: r.pairing_id,
            aName: nameFor(r.participant_a_id),
            bName: nameFor(r.participant_b_id),
          })),
          waitingNames: waitingIds.map(nameFor),
        };

        if (currentUserId) {
          const mine = playableRows.find(
            (r) => userIdFor(r.participant_a_id) === currentUserId || userIdFor(r.participant_b_id) === currentUserId
          );
          if (mine && mine.pairing_id) {
            const iAmA = userIdFor(mine.participant_a_id) === currentUserId;
            fourthPlaceMyVs = {
              pairingId: mine.pairing_id,
              opponentName: iAmA ? nameFor(mine.participant_b_id) : nameFor(mine.participant_a_id),
            };
          }
        }
      }
    }
    setFourthPlaceTiebreak(fourthPlaceState);
    setFourthPlaceMyVsNav(fourthPlaceMyVs);

    const groupHasChampionOnRow =
      multiTiebreakGroup?.champion_user_id != null &&
      String(multiTiebreakGroup.champion_user_id).trim() !== '';
    const vsNav: { pairingId: string; opponentName: string }[] = [];
    let inBracketWaiting = false;
    if (multiTiebreakGroup && !groupHasChampionOnRow && currentUserId && !isFourthPlaceGroup) {
      const meGp = multiTiebreakGroup.participants.find((x) => x.user_id === currentUserId);
      if (meGp) {
        if (multiTiebreakGroup.group_type === 'bracket') {
          const bmRes = await supabase
            .from('event_tiebreak_bracket_matches')
            .select('id, bracket_phase, pairing_id, participant_a_id, participant_b_id, winner_participant_id')
            .eq('group_id', multiTiebreakGroup.id);
          if (!bmRes.error && bmRes.data) {
            const rows = bmRes.data as {
              id: string;
              bracket_phase: string;
              pairing_id: string | null;
              participant_a_id: string;
              participant_b_id: string;
              winner_participant_id: string | null;
            }[];
            const mine = rows.find(
              (bm) =>
                bm.winner_participant_id == null &&
                (bm.participant_a_id === meGp.participant_id || bm.participant_b_id === meGp.participant_id)
            );
            if (mine) {
              const oppPid =
                mine.participant_a_id === meGp.participant_id ? mine.participant_b_id : mine.participant_a_id;
              const opp = multiTiebreakGroup.participants.find((p) => p.participant_id === oppPid);
              const oppName = relationOne(opp?.users)?.display_name?.trim() || 'Jugador';
              let pairingId = mine.pairing_id;
              if (!pairingId) {
                const prRes = await supabase
                  .from('pairings')
                  .select('id, participant_a_id, participant_b_id')
                  .eq('event_id', e.id);
                if (!prRes.error && prRes.data) {
                  const row = (prRes.data as { id: string; participant_a_id: string; participant_b_id: string }[]).find(
                    (r) =>
                      (r.participant_a_id === meGp.participant_id && r.participant_b_id === oppPid) ||
                      (r.participant_b_id === meGp.participant_id && r.participant_a_id === oppPid)
                  );
                  if (row) pairingId = row.id;
                }
              }
              if (pairingId) {
                vsNav.push({ pairingId, opponentName: oppName });
              }
            } else {
              inBracketWaiting = true;
            }
          }
        } else {
          const prRes = await supabase
            .from('pairings')
            .select('id, participant_a_id, participant_b_id')
            .eq('event_id', e.id);
          if (!prRes.error && prRes.data) {
            for (const opp of multiTiebreakGroup.participants) {
              if (opp.participant_id === meGp.participant_id) continue;
              const row = (prRes.data as { id: string; participant_a_id: string; participant_b_id: string }[]).find(
                (r) =>
                  (r.participant_a_id === meGp.participant_id && r.participant_b_id === opp.participant_id) ||
                  (r.participant_b_id === meGp.participant_id && r.participant_a_id === opp.participant_id)
              );
              if (row) {
                vsNav.push({
                  pairingId: row.id,
                  opponentName: relationOne(opp.users)?.display_name?.trim() || 'Jugador',
                });
              }
            }
          }
        }
      }
    }
    setTiebreakVsNav(vsNav);
    setCurrentUserInBracketWaiting(inBracketWaiting);

    if (
      !multiTiebreakGroup &&
      e.status === 'playing' &&
      e.final_pending === true &&
      !e.champion_user_id &&
      p.length >= 2
    ) {
      const prRes = await supabase
        .from('pairings')
        .select('id, participant_a_id, participant_b_id, official_winner_participant_id, official_draw')
        .eq('event_id', e.id);
      if (!prRes.error && prRes.data) {
        const playerIds = p.map((x) => x.id);
        const isBo2 = e.competition_format === 'round_robin' && e.match_format === 'bo2';
        const leaders = getTwoWayTieFirstPlaceParticipantIds(playerIds, prRes.data as PairingSummary[], isBo2);
        if (leaders) {
          const row = prRes.data.find((pr) =>
            pairingIsBetweenParticipants(pr as PairingSummary, leaders[0], leaders[1])
          );
          if (row?.id) {
            const pa = p.find((x) => x.id === leaders[0]);
            const pb = p.find((x) => x.id === leaders[1]);
            const ua = relationOne(pa?.users);
            const ub = relationOne(pb?.users);
            const na = ua?.display_name || ua?.username || 'Jugador';
            const nb = ub?.display_name || ub?.username || 'Jugador';
            setTiebreakBanner({ pairingId: row.id, nameA: na, nameB: nb });
          }
        }
      }
    }

    const mine = p.find((x) => x.user_id === currentUserId || x.member_b_user_id === currentUserId);
    setMyParticipantId(mine?.id ?? null);
    setCubeName((cubeRes.data as any)?.name ?? null);
    setVenueName((venueRes.data as any)?.name ?? null);
    if (['knockout', 'zones_knockout'].includes(normalizeCompetitionFormat(e.competition_format))) {
      const consueloRes = await supabase
        .from('event_tiebreak_groups')
        .select('champion_user_id')
        .eq('event_id', e.id)
        .eq('group_origin', 'knockout_second_chance')
        .neq('status', 'superseded')
        .maybeSingle();
      setConsueloChampionUserId((consueloRes.data as { champion_user_id: string | null } | null)?.champion_user_id ?? null);
    } else {
      setConsueloChampionUserId(null);
    }

    if (p.length > 0) {
      const ids = p.map((x) => x.id);
      const cRes = await supabase.from('participant_colors').select('participant_id, color, member').in('participant_id', ids);
      if (!cRes.error) {
        const map: Record<string, MtgColor[]> = {};
        for (const row of cRes.data ?? []) {
          const pid = row.participant_id as string;
          if (!map[pid]) map[pid] = [];
          map[pid].push(row.color as MtgColor);
        }
        setParticipantColors(map);
        if (mine) {
          const isMemberBOfPair = mine.member_b_user_id != null && mine.member_b_user_id === currentUserId;
          const myRows = (cRes.data ?? []).filter((r: any) =>
            r.participant_id === mine.id &&
            (isMemberBOfPair ? r.member === 'b' : (r.member === 'a' || r.member == null))
          );
          setMyMemberDeclared(myRows.length > 0);
        } else {
          setMyMemberDeclared(false);
        }
      }
    } else {
      setParticipantColors({});
    }

    const predCountRes = await supabase
      .from('event_color_predictions')
      .select('user_id', { count: 'exact', head: true })
      .eq('event_id', e.id);
    if (predCountRes.error) {
      if (__DEV__) console.warn('[EventDetail] prodec count', predCountRes.error);
      setProdeCVoteCount(0);
    } else {
      setProdeCVoteCount(predCountRes.count ?? 0);
    }
  }, [eventId]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        const first = firstRef.current;
        if (first) {
          setLoading(true);
          firstRef.current = false;
        }
        await load();
        if (!cancelled && first) setLoading(false);
      })();
      return () => {
        cancelled = true;
      };
    }, [load])
  );

  // Indicador de la bitácora, para TODOS los inscriptos del evento: hay logros conseguidos en este
  // evento posteriores a su última visita a la bitácora (o nunca la visitó y existe alguno).
  // Recarga forzada desde otra pantalla (p. ej. al volver del sorteo de grupos): todo el detalle sale de una sola carga.
  const refreshKey = route.params.refresh;
  useEffect(() => {
    if (refreshKey) void load();
  }, [refreshKey, load]);

  // Grupos + Copa: el detalle se actualiza solo cuando se resuelve un pairing (puede cerrarse la fase de grupos: nota
  // "Fase de grupos terminada") o cambia el evento, sin tener que salir y volver a entrar.
  const isZonesFormat = normalizeCompetitionFormat(event?.competition_format) === 'zones_knockout';
  useEffect(() => {
    if (!eventId || !isZonesFormat) return undefined;
    const channel = supabase
      .channel(`event-detail-zones:${eventId}:${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pairings', filter: `event_id=eq.${eventId}` }, () => {
        void load();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'draft_events', filter: `id=eq.${eventId}` }, () => {
        void load();
      })
      .subscribe();
    return () => {
      void channel.unsubscribe();
      void supabase.removeChannel(channel);
    };
  }, [eventId, isZonesFormat, load]);

  useFocusEffect(
    useCallback(() => {
      if (!eventId || !myUserId || !myParticipantId) {
        setDiaryAchievementsUnseen(false);
        return undefined;
      }
      let cancelled = false;
      void hasUnseenEventAchievements(eventId, myUserId).then((unseen) => {
        if (!cancelled) setDiaryAchievementsUnseen(unseen);
      });
      return () => {
        cancelled = true;
      };
    }, [eventId, myUserId, myParticipantId])
  );

  useFocusEffect(
    useCallback(() => {
      if (!myUserId || !eventId) return;
      void AsyncStorage.getItem(`prodec_detail_compact_${myUserId}_${eventId}`).then((v) =>
        setProdeCCompact(v === '1')
      );
    }, [myUserId, eventId])
  );

  useEffect(() => {
    if (!event?.draft_started_at || event.draft_ended_at || !isFocused) return;
    const id = setInterval(() => setDraftDurationTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [event?.draft_started_at, event?.draft_ended_at, isFocused]);

  useLayoutEffect(() => {
    // event?.workspace_id es la fuente de verdad una vez cargado; routeWorkspaceId (si el
    // caller lo pasó) es el fallback para que el back del header siga funcionando incluso si el
    // evento no llega a cargar (borrado, error de red, etc.).
    const wsId = event?.workspace_id ?? routeWorkspaceId;
    navigation.setOptions({
      title: event?.name ?? 'Evento',
      headerLeft: wsId
        ? hierarchicalHeaderBack(navigation, 'EventsList', { workspaceId: wsId })
        : undefined,
    });
  }, [event?.name, event?.workspace_id, routeWorkspaceId, navigation]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const patchEvent = async (patch: Partial<EventRow>) => {
    if (!event) return;
    const { error } = await supabase.from('draft_events').update(patch).eq('id', event.id);
    if (error) {
      Alert.alert('Error', error.message ?? 'No se pudo actualizar el evento.');
      return;
    }
    await load();
  };

  // Copa (sólo llaves) y Grupos + Copa: dar por concluido deja el evento en 'concluded' tal cual están las dos copas: los cruces y
  // partidas sin resolver quedan suspendidos (sin ganador, sin walkovers inventados) y cada podio queda con los
  // puestos que ya estaban resueltos. Campeón = ganador de la final de la copa principal si está resuelta; si no, null.
  const concludeCopa = async () => {
    if (!event) return;
    let championUserId: string | null = null;
    const mainRes = await supabase
      .from('event_tiebreak_groups')
      .select('id')
      .eq('event_id', event.id)
      .eq('group_origin', KNOCKOUT_BRACKET_ORIGIN)
      .neq('status', 'superseded')
      .limit(1)
      .maybeSingle();
    const mainGroupId = (mainRes.data as { id: string } | null)?.id ?? null;
    if (mainGroupId) {
      const finalRes = await supabase
        .from('event_tiebreak_bracket_matches')
        .select('winner_participant_id')
        .eq('group_id', mainGroupId)
        .eq('bracket_phase', 'final')
        .maybeSingle();
      const winnerId = (finalRes.data as { winner_participant_id: string | null } | null)?.winner_participant_id ?? null;
      if (winnerId) {
        const winnerRes = await supabase.from('event_participants').select('user_id').eq('id', winnerId).maybeSingle();
        championUserId = (winnerRes.data as { user_id: string } | null)?.user_id ?? null;
      }
    }
    await patchEvent({
      status: 'concluded',
      event_ended_at: new Date().toISOString(),
      champion_user_id: championUserId,
    });
  };

  const concludeEvent = async () => {
    if (!event) return;
    const concludeFormat = normalizeCompetitionFormat(event.competition_format);
    if (concludeFormat === 'knockout') {
      await concludeCopa();
      return;
    }
    // Grupos + Copa: igual que la Copa. Concluye con lo que esté resuelto; el campeón es el de la final de la Copa principal
    // si ya está resuelta. Si la fase de grupos no cerró no hay llaves (no se arman al concluir): sin campeón y la tabla de
    // grupos es el resultado final.
    if (concludeFormat === 'zones_knockout') {
      await concludeCopa();
      return;
    }

    // 0170: el desempate o la final ya definieron campeón y sólo quedan cruces irrelevantes: concluir respeta
    // ese campeón en lugar de recalcularlo desde la tabla.
    if (event.champion_decided_by === 'tiebreak' && event.champion_user_id) {
      await patchEvent({
        status: 'concluded',
        event_ended_at: new Date().toISOString(),
        champion_user_id: event.champion_user_id,
      });
      return;
    }

    // Todos contra todos sin top (0174): mismo criterio que la tabla y la siembra del desempate.
    if (concludeFormat === 'round_robin' && event.top_size == null) {
      // Campeón ya definido (p. ej. líder inalcanzable con cruces sin jugar): se respeta.
      let championUserId = event.champion_user_id;
      if (!championUserId) {
        const outcome = await concludeRoundRobin(event.id, event.match_format === 'bo2', participants);
        if (outcome.kind === 'error') {
          Alert.alert(outcome.title, outcome.message);
          return;
        }
        if (outcome.kind === 'concluded') {
          await load();
          return;
        }
        championUserId = outcome.championUserId;
      }
      await patchEvent({
        status: 'concluded',
        event_ended_at: new Date().toISOString(),
        champion_user_id: championUserId,
      });
      return;
    }

    // Fetch pairings with participant sides
    const pairingsRes = await supabase
      .from('pairings')
      .select('id, participant_a_id, participant_b_id, official_winner_participant_id, official_draw')
      .eq('event_id', event.id);
    if (pairingsRes.error) {
      Alert.alert('Error', pairingsRes.error.message ?? 'No se pudieron cargar los enfrentamientos.');
      return;
    }

    // Fetch matches for match-level win counts
    const pairingIdsForMatches = (pairingsRes.data ?? []).map((pr: { id: string }) => pr.id);
    const matchesRes = pairingIdsForMatches.length > 0
      ? await supabase
          .from('matches')
          .select('pairing_id, winner_participant_id')
          .in('pairing_id', pairingIdsForMatches)
          .in('match_type', ['draft', 'final'])
          .eq('status', 'completed')
      : { data: [], error: null };
    if (matchesRes.error) {
      Alert.alert('Error', (matchesRes.error as { message?: string }).message ?? 'No se pudieron cargar las partidas.');
      return;
    }

    type PairingRow = {
      id: string;
      participant_a_id: string;
      participant_b_id: string;
      official_winner_participant_id: string | null;
      official_draw?: boolean | null;
    };
    type MatchRow = { pairing_id: string; winner_participant_id: string | null };

    const pairings = (pairingsRes.data ?? []) as PairingRow[];
    const matches = (matchesRes.data ?? []) as MatchRow[];

    const totalPlayers = participants.length;
    const threshold = Math.ceil((totalPlayers - 1) * 4 / 7);

    // Build per-participant stats
    type Stats = {
      participantId: string;
      userId: string;
      bo3Won: number;
      bo3Completed: number;
      matchesWon: number;
      matchesCompleted: number;
      opponentIds: string[];
    };

    const statsMap = new Map<string, Stats>();
    for (const p of participants) {
      statsMap.set(p.id, {
        participantId: p.id,
        userId: p.user_id,
        bo3Won: 0,
        bo3Completed: 0,
        matchesWon: 0,
        matchesCompleted: 0,
        opponentIds: [],
      });
    }

    for (const pr of pairings) {
      const hasWinner = pr.official_winner_participant_id != null;
      const aStats = statsMap.get(pr.participant_a_id);
      const bStats = statsMap.get(pr.participant_b_id);
      if (aStats) {
        if (hasWinner) {
          aStats.bo3Completed += 1;
          if (pr.official_winner_participant_id === pr.participant_a_id) aStats.bo3Won += 1;
        }
        aStats.opponentIds.push(pr.participant_b_id);
      }
      if (bStats) {
        if (hasWinner) {
          bStats.bo3Completed += 1;
          if (pr.official_winner_participant_id === pr.participant_b_id) bStats.bo3Won += 1;
        }
        bStats.opponentIds.push(pr.participant_a_id);
      }
    }

    // Count match-level wins per participant per pairing
    for (const m of matches) {
      if (!m.winner_participant_id) continue;
      const winner = statsMap.get(m.winner_participant_id);
      if (winner) {
        winner.matchesWon += 1;
      }
      // Count total matches played for both sides
      const pr = pairings.find((x) => x.id === m.pairing_id);
      if (pr) {
        const aStats = statsMap.get(pr.participant_a_id);
        const bStats = statsMap.get(pr.participant_b_id);
        if (aStats) aStats.matchesCompleted += 1;
        if (bStats) bStats.matchesCompleted += 1;
      }
    }

    // Filter eligible participants
    const eligible = Array.from(statsMap.values()).filter(
      (s) => s.bo3Completed >= threshold
    );

    if (eligible.length === 0) {
      Alert.alert('Sin datos suficientes', 'Ningún jugador tiene enfrentamientos suficientes para armar el podio.');
      return;
    }

    // Compute OMW% and OGW% for each eligible participant
    const bo3WinRate = (s: Stats) => s.bo3Completed > 0 ? s.bo3Won / s.bo3Completed : 0;
    const matchWinRate = (s: Stats) => s.matchesCompleted > 0 ? s.matchesWon / s.matchesCompleted : 0;

    const omw = (s: Stats): number => {
      if (s.opponentIds.length === 0) return 0;
      let sum = 0;
      for (const oppId of s.opponentIds) {
        const opp = statsMap.get(oppId);
        sum += opp ? bo3WinRate(opp) : 0;
      }
      return sum / s.opponentIds.length;
    };

    const ogw = (s: Stats): number => {
      if (s.opponentIds.length === 0) return 0;
      let sum = 0;
      for (const oppId of s.opponentIds) {
        const opp = statsMap.get(oppId);
        sum += opp ? matchWinRate(opp) : 0;
      }
      return sum / s.opponentIds.length;
    };

    // 1st place: full 5-criteria sort to find a unique winner
    const sortedForFirst = [...eligible].sort((a, b) => {
      if (b.bo3Won !== a.bo3Won) return b.bo3Won - a.bo3Won;
      const bo3WrDiff = bo3WinRate(b) - bo3WinRate(a);
      if (Math.abs(bo3WrDiff) > 1e-10) return bo3WrDiff > 0 ? 1 : -1;
      const mwrDiff = matchWinRate(b) - matchWinRate(a);
      if (Math.abs(mwrDiff) > 1e-10) return mwrDiff > 0 ? 1 : -1;
      const omwDiff = omw(b) - omw(a);
      if (Math.abs(omwDiff) > 1e-10) return omwDiff > 0 ? 1 : -1;
      const ogwDiff = ogw(b) - ogw(a);
      if (Math.abs(ogwDiff) > 1e-10) return ogwDiff > 0 ? 1 : -1;
      return 0;
    });

    const first = sortedForFirst[0]!;
    const tiedForFirst = sortedForFirst.filter((s) => {
      if (s.bo3Won !== first.bo3Won) return false;
      if (Math.abs(bo3WinRate(s) - bo3WinRate(first)) > 1e-10) return false;
      if (Math.abs(matchWinRate(s) - matchWinRate(first)) > 1e-10) return false;
      if (Math.abs(omw(s) - omw(first)) > 1e-10) return false;
      if (Math.abs(ogw(s) - ogw(first)) > 1e-10) return false;
      return true;
    });

    if (tiedForFirst.length > 1) {
      Alert.alert('Empate máximo por el primer lugar', 'No se puede determinar un campeón.');
      return;
    }

    // 2nd and 3rd: bo3Won only — ties share the step, no further tiebreakers
    const afterFirst = eligible.filter((s) => s.participantId !== first.participantId);
    const maxBo3WonSecond = afterFirst.reduce((max, s) => Math.max(max, s.bo3Won), -1);
    const afterSecond = afterFirst.filter((s) => s.bo3Won !== maxBo3WonSecond);
    const maxBo3WonThird = afterSecond.reduce((max, s) => Math.max(max, s.bo3Won), -1);
    void maxBo3WonThird; // computed for reference; 2nd/3rd display is handled by computePodium

    const championUserId = first.userId;

    await patchEvent({
      status: 'concluded',
      event_ended_at: new Date().toISOString(),
      champion_user_id: championUserId,
    });
  };

  const softDeleteEvent = async () => {
    if (!event) return;
    // El organizador del workspace sigue con soft_delete_event; quien solo tiene la posta usa el RPC nuevo (0164), que el servidor limita a eventos
    // cancelados no oficiales o sin partidas. El servidor valida: si rechaza, se muestra su mensaje.
    const { error } = await supabase.rpc(deleteEventRpcName(isOrganizer), { p_event_id: event.id });
    if (error) {
      Alert.alert('Error', error.message ?? 'No se pudo eliminar el evento.');
      return;
    }
    navigation.navigate('EventsList', { workspaceId: event.workspace_id });
  };

  const openDelegateModal = async () => {
    if (!event || !myUserId) return;
    setLoadingDelegateCandidates(true);
    setDelegateConfirm(null);
    setDelegateError('');
    setDelegateModalVisible(true);

    // role='player' ya viene filtrado por el select de `participants` (Fase 8: excluye
    // ghost/exile por diseño, mismo criterio que transfer_event_posta). Acá solo filtramos
    // "me" (no puedo cederme la posta a mí mismo) y a quien ya se fue del evento.
    const eligible = participants.filter((p) => p.left_event_at == null);

    const memberBIds = Array.from(
      new Set(
        eligible
          .map((p) => p.member_b_user_id)
          .filter((id): id is string => !!id && id !== myUserId)
      )
    );
    let memberBNames: Record<string, string> = {};
    if (memberBIds.length > 0) {
      const res = await supabase.from('users').select('id, display_name, username').in('id', memberBIds);
      if (!res.error) {
        memberBNames = Object.fromEntries(
          (res.data ?? []).map((u) => [
            u.id as string,
            ((u.display_name as string) || (u.username as string) || 'Jugador'),
          ])
        );
      }
    }

    const candidates: DelegateCandidate[] = [];
    eligible.forEach((p) => {
      const u = relationOne(p.users);
      const mainName = u?.display_name || u?.username || 'Jugador';
      if (p.user_id !== myUserId) {
        candidates.push({
          key: `${p.id}-a`,
          participantId: p.id,
          userId: p.user_id,
          isMemberB: false,
          name: p.giant_name ? `${mainName} (${p.giant_name})` : mainName,
        });
      }
      if (p.member_b_user_id && p.member_b_user_id !== myUserId) {
        const bName = memberBNames[p.member_b_user_id] ?? 'Jugador';
        candidates.push({
          key: `${p.id}-b`,
          participantId: p.id,
          userId: p.member_b_user_id,
          isMemberB: true,
          name: p.giant_name ? `${bName} (${p.giant_name})` : bName,
        });
      }
    });

    setDelegateCandidates(candidates);
    setLoadingDelegateCandidates(false);
  };

  const doTransferPosta = async (candidate: DelegateCandidate) => {
    if (!event) return;
    setTransferringPosta(true);
    const { error } = await supabase.rpc('transfer_event_posta', {
      p_event_id: event.id,
      p_to_user_id: candidate.userId,
    });
    setTransferringPosta(false);
    if (error) {
      // Vuelve a la lista y muestra el error en línea: un Alert.alert acá se abriría sobre el Modal.
      setDelegateConfirm(null);
      setDelegateError(`No se pudo delegar: ${error.message ?? 'No se pudo transferir la posta.'}`);
      return;
    }
    setDelegateModalVisible(false);
    await load();
  };

  const confirmDelegate = (candidate: DelegateCandidate) => {
    setDelegateError('');
    setDelegateConfirm(candidate);
  };

  const finishDraftAndGeneratePairings = async () => {
    if (!event) return;

    const toPlaying = await supabase
      .from('draft_events')
      .update({ draft_ended_at: new Date().toISOString(), status: 'playing' })
      .eq('id', event.id);
    if (toPlaying.error) {
      if (__DEV__) {
        console.error('[finishDraft] Error actualizando evento a playing', toPlaying.error);
      }
      Alert.alert('Error', toPlaying.error.message ?? 'No se pudo marcar fin del draft.');
      return;
    }

    const gen = await generateEventPairings(event.id);
    if (!gen.ok) {
      await supabase
        .from('draft_events')
        .update({ status: 'drafting', draft_ended_at: null })
        .eq('id', event.id);
      Alert.alert('Error', gen.message);
      await load();
      return;
    }

    Alert.alert('Listo', gen.message);
    await load();
  };

  const participantCount = participants.length;
  const hasDeclaredColors = myMemberDeclared;
  // Organizador real del workspace, o poseedor actual de la posta de este evento puntual.
  // Ya tenemos isOrganizer/myUserId/event acá (misma carga de `load()`), así que se computa local
  // en vez de usar useCanManageEvent — evita duplicar el fetch de rol/evento en esta pantalla.
  // "Eliminar evento" queda aparte, gateado por isOrganizer puro (ver el bloque de "Eliminar
  // evento" más abajo): la posta nunca da esa facultad.
  const canManageEvent = isOrganizer || (myUserId != null && event?.event_organizer_user_id === myUserId);
  // Para quien solo tiene la posta, un evento OFICIAL cancelado se puede eliminar únicamente si no tiene partidas (el servidor lo valida igual, 0164).
  // Se mira solo en ese caso, con el evento ya cargado.
  const eventIdForDelete = event?.id ?? null;
  const eventStatusForDelete = event?.status ?? null;
  const eventOfficialForDelete = event?.is_official ?? null;
  useEffect(() => {
    if (
      !eventIdForDelete ||
      !needsMatchCountForDelete({ status: eventStatusForDelete, isOrganizer, canManageEvent, isOfficial: eventOfficialForDelete })
    ) {
      setCancelledHasMatches(null);
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      const [m, tg] = await Promise.all([
        supabase.from('matches').select('id, pairings!inner(event_id)', { count: 'exact', head: true }).eq('pairings.event_id', eventIdForDelete),
        supabase.from('tg_matches').select('id, tg_pairings!inner(event_id)', { count: 'exact', head: true }).eq('tg_pairings.event_id', eventIdForDelete),
      ]);
      if (cancelled) return;
      // Si alguna consulta falla no se ofrece el botón (null): el servidor decide igual.
      setCancelledHasMatches(m.error || tg.error ? null : (m.count ?? 0) + (tg.count ?? 0) > 0);
    })();
    return () => {
      cancelled = true;
    };
  }, [eventIdForDelete, eventStatusForDelete, eventOfficialForDelete, isOrganizer, canManageEvent]);
  // Quien tiene la posta ahora mismo (Fase 8: "Delegar facultades") — a diferencia de
  // canManageEvent, NO incluye a un organizador real que nunca creó ni recibió la posta: eso
  // nunca fue suyo, no hay nada que ceder (mismo criterio que transfer_event_posta en la DB).
  const hasPosta = myUserId != null && event?.event_organizer_user_id === myUserId;
  // scheduled/playing libre; bloqueado en drafting y en los 3 estados terminales (Fase 3 de diseño).
  const postaTransferAllowedStatus = event?.status === 'scheduled' || event?.status === 'playing';
  const missingCube = !event?.cube_id;
  const missingVenue = !event?.venue_id;
  const missingParticipants = participantCount < 1;
  const missingGiantRandomization =
    event?.event_type === 'two_headed_giant' && !event?.giant_randomization_done;
  // Copa (sólo llaves): 4 a 16 jugadores (el servidor lo vuelve a validar al pasar a 'drafting').
  const knockoutCountProblem =
    normalizeCompetitionFormat(event?.competition_format) === 'knockout'
      ? knockoutPlayerCountProblem(participantCount)
      : null;
  // Sortear lugares en la mesa: con el toggle ON no se puede arrancar sin un sorteo vigente (la base lo exige también).
  const missingSeating = seatingBlocksStart({ enabled: !!event?.random_seating_enabled, seating: seatingState });
  const startDraftDisabled =
    missingCube || missingVenue || missingParticipants || missingGiantRandomization || knockoutCountProblem != null || missingSeating;
  const missingStartRequirements: string[] = [];
  if (missingCube) missingStartRequirements.push('seleccionar el cubo');
  if (missingVenue) missingStartRequirements.push('seleccionar la sede');
  if (missingParticipants) {
    missingStartRequirements.push('que se inscriba al menos un jugador');
  }
  if (missingGiantRandomization) {
    missingStartRequirements.push('sortear los equipos primero');
  }
  if (knockoutCountProblem) missingStartRequirements.push(knockoutCountProblem);
  if (missingSeating) missingStartRequirements.push('sortear los lugares en la mesa');
  const startDraftDisabledHint = missingStartRequirements.length
    ? `Falta ${missingStartRequirements.join(', ')}`
    : '';

  // Premio de Navidraft al inscribirse (0181). Si el premio es de ELEGIR, la inscripción se confirma solo cuando elige: se piden las
  // candidatas (persistidas), se muestra el modal ANTES del insert, se guarda la elección y recién ahí se inserta. Si cierra el modal o
  // la app, no queda inscripto y el premio queda intacto. Sin modal posible (organizador / app vieja) el servidor elige al azar.
  const [pickState, setPickState] = useState<{ candidates: PickCandidate[]; busy: boolean } | null>(null);
  const pickResolver = useRef<((c: PickCandidate | null) => void) | null>(null);
  const [coinResult, setCoinResult] = useState<CoinResult | null>(null);
  const askPick = (candidates: PickCandidate[]) =>
    new Promise<PickCandidate | null>((resolve) => {
      pickResolver.current = resolve;
      setPickState({ candidates, busy: false });
    });
  const finishPick = (c: PickCandidate | null) => {
    const r = pickResolver.current;
    pickResolver.current = null;
    r?.(c);
  };

  const insertMyRegistration = async () => {
    if (!event || !myUserId) return;
    try {
      let candidates: PickCandidate[] = [];
      try {
        candidates = await fetchPickCandidates(event.id);
      } catch {
        candidates = []; // servidor sin la 0181: inscripción normal
      }
      if (candidates.length > 0) {
        const picked = await askPick(candidates);
        if (!picked) {
          setPickState(null);
          return;
        }
        try {
          await choosePickCandidate(event.id, picked.avatar_id);
        } catch (e) {
          setPickState(null);
          Alert.alert('No se pudo guardar tu elección', (e as { message?: string })?.message ?? 'Probá de nuevo.');
          return;
        }
        setPickState(null);
      }
    } catch {
      setPickState(null);
      return;
    }
    // rotated_avatar_id, is_shiny (1/4096) y has_shiny_participant los asigna assign_rotated_avatar (trigger).
    const { error } = await supabase.from('event_participants').insert({
      event_id: event.id,
      user_id: myUserId,
      role: 'player',
    });
    if (error) {
      const msg = error.message?.toLowerCase() ?? '';
      const isDup =
        error.code === '23505' ||
        msg.includes('duplicate') ||
        msg.includes('unique');
      if (isDup) {
        await load();
        return;
      }
      Alert.alert('Error', error.message ?? 'No se pudo completar la inscripción.');
      return;
    }
    // shiny50: la moneda va PRIMERO (antes de que el box muestre el Pokémon asignado); el box se recarga al cerrarla.
    const got = await fetchMyConsumedReward(event.id, myUserId);
    if (got?.special_reward === 'nav_shiny50') {
      setCoinResult({ name: got.name, is_shiny: got.is_shiny, storage_path: got.storage_path, storage_path_shiny: got.storage_path_shiny });
      return;
    }
    await load();
  };

  const cancelMyRegistration = () => {
    if (!myParticipantId) return;
    Alert.alert('Cancelar inscripción', '¿Seguro que querés cancelar tu inscripción al evento?', [
      { text: 'Volver', style: 'cancel' },
      {
        text: 'Cancelar inscripción',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('event_participants').delete().eq('id', myParticipantId);
          if (error) {
            const msg = error.message?.toLowerCase() ?? '';
            const alreadyGone =
              msg.includes('no rows') ||
              msg.includes('not found') ||
              msg.includes('0 rows');
            if (alreadyGone) {
              await load();
              return;
            }
            Alert.alert('Error', error.message ?? 'No se pudo cancelar la inscripción.');
            return;
          }
          await load();
        },
      },
    ]);
  };

  const randomizeGiants = async () => {
    if (!event) return;
    const { error } = await supabase.rpc('randomize_giant_pairs', { p_event_id: event.id });
    if (error) {
      const msg = error.message ?? '';
      if (msg.includes('INVALID_COUNT')) {
        Alert.alert('No se puede sortear', 'Se necesitan al menos 4 jugadores y un número par de inscriptos.');
      } else {
        Alert.alert('Error', msg || 'No se pudo sortear los gigantes.');
      }
      return;
    }
    await load();
  };

  const reRandomizeGiants = () => {
    if (!event) return;
    Alert.alert(
      'Re-sortear equipos',
      '¿Querés re-sortear los equipos? Se van a deshacer los equipos actuales.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Re-sortear',
          onPress: () => void (async () => {
            const { error } = await supabase.rpc('re_randomize_giant_pairs', { p_event_id: event.id });
            if (error) {
              Alert.alert('Error', error.message ?? 'No se pudo re-sortear los gigantes.');
              return;
            }
            await load();
          })(),
        },
      ]
    );
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  if (!event) {
    return (
      <View style={styles.centered}>
        <Text style={styles.muted}>No se encontró el evento.</Text>
        <TouchableOpacity
          style={[styles.primaryBtn, styles.notFoundBtn]}
          onPress={() => {
            // reset() en vez de navigate(): si se llegó acá por un link/pantalla vieja a un
            // evento borrado, no queremos dejar esa cadena de pantallas rotas atrás en el stack.
            if (routeWorkspaceId) {
              navigation.reset({
                index: 0,
                routes: [{ name: 'EventsList', params: { workspaceId: routeWorkspaceId } }],
              });
            } else {
              navigation.goBack();
            }
          }}
        >
          <Text style={styles.primaryBtnTxt}>Volver a eventos</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const eventAvatar = avatarPublicUrl(event.avatar_path);
  const playingOrDone = event.status === 'playing' || event.status === 'completed' || event.status === 'concluded';
  // Grupos + Copa (0136): Enfrentamientos y Tabla de posiciones se ofrecen una vez sorteadas las zonas; Cruces de copa
  // sigue oculto hasta el pasaje a la Copa (B4). Antes del sorteo no se ofrece ninguno.
  const isZonesEvent = normalizeCompetitionFormat(event.competition_format) === 'zones_knockout';
  const zonesAwaitingDraw = isZonesEvent && event.status === 'playing' && !event.zones_drawn_at;
  const zonesDrawn = isZonesEvent && !!event.zones_drawn_at;
  const showEnfrentamientosBtn = (!isZonesEvent || zonesDrawn) && playingOrDone && (myParticipantId != null || isWorkspaceMember);
  const showZonesCupsBtn = isZonesEvent && !!event.zones_phase_completed_at;
  const showStandingsBtn = showStandingsButton({
    isKnockout: normalizeCompetitionFormat(event.competition_format) === 'knockout',
    isZonesEvent,
    zonesDrawn,
    status: event.status,
    isOrganizer,
    canManageEvent,
    isWorkspaceMember,
    hasParticipantRow: myParticipantId != null,
    hasDeclaredColors,
  });
  const championParticipant = event.champion_user_id
    ? (participants.find((p) => p.user_id === event.champion_user_id) ??
       participants.find((p) => p.member_b_user_id === event.champion_user_id) ??
       null)
    : null;
  const championDisplayName =
    (event.event_type === 'two_headed_giant' && championParticipant?.giant_name?.trim())
      ? championParticipant.giant_name.trim()
      : (championName?.trim() || 'Campeón');
  const championHonorific = resolveGenderedText(championGender, 'campeón', 'campeona');

  const multiTiebreakBannerVisible =
    activeTiebreakGroup != null &&
    activeTiebreakGroup.group_type !== 'fourth_place' &&
    activeTiebreakGroup.group_origin !== 'swiss_topcut' &&
    activeTiebreakGroup.group_origin !== 'round_robin_topcut' &&
    !isKnockoutCupOrigin(activeTiebreakGroup.group_origin) &&
    (activeTiebreakGroup.champion_user_id == null || String(activeTiebreakGroup.champion_user_id).trim() === '');

  const showTiebreakPendingBanner =
    // Antes event.competition_format !== 'swiss_bo2' (0045): ese valor no existe más desde 0096
    // (unificado en competition_format='swiss' + match_format). Traducción literal de la misma
    // exclusión: solo swiss con match_format='bo2' queda afuera de este banner — round_robin BO2
    // y swiss BO1/BO3 no estaban excluidos antes y siguen sin estarlo.
    !(event.competition_format === 'swiss' && event.match_format === 'bo2') &&
    activeTiebreakGroup?.group_type !== 'fourth_place' &&
    activeTiebreakGroup?.group_origin !== 'swiss_topcut' &&
    activeTiebreakGroup?.group_origin !== 'round_robin_topcut' &&
    !isKnockoutCupOrigin(activeTiebreakGroup?.group_origin) &&
    (multiTiebreakBannerVisible ||
      (event.status === 'playing' && event.final_pending && !event.champion_user_id));

  // Banner específico del desempate por el 4to puesto de round_robin_bo1_top4 O del 1er puesto
  // de round_robin BO3 clásico (0075, group_origin='round_robin_first_place'): independiente
  // del sistema de arriba, que asume que el empate viejo se resuelve con matches por pairing
  // directo en vez de un bracket con bye.
  const showFourthPlaceTiebreakBanner = activeTiebreakGroup?.group_type === 'fourth_place';
  const isFirstPlaceTiebreak = activeTiebreakGroup?.group_origin === 'round_robin_first_place';

  const participantNamesOrdered = activeTiebreakGroup
    ? [...activeTiebreakGroup.participants]
        .sort((x, y) => x.seed - y.seed)
        .map((row) => relationOne(row.users)?.display_name?.trim() || 'Jugador')
    : [];
  const namesJoined = formatNamesList(participantNamesOrdered);

  let multiTiebreakBodyMain = '';
  if (activeTiebreakGroup && multiTiebreakBannerVisible) {
    const n = activeTiebreakGroup.participants.length;
    if (n === 3) {
      multiTiebreakBodyMain = `Triple empate entre ${namesJoined}`;
    } else if (n === 4) {
      multiTiebreakBodyMain = `Cuádruple empate entre ${namesJoined}`;
    } else {
      multiTiebreakBodyMain = `Empate entre ${namesJoined}`;
    }
  }

  const proDeCThreshold =
    event.event_type === 'two_headed_giant' ? participantCount * 2 : participantCount;
  const showProDeCEntry =
    isWorkspaceMember &&
    participantCount > 0 &&
    prodeCVoteCount != null &&
    prodeCVoteCount >= proDeCThreshold;

  const showDiaryBlock =
    event.status !== 'cancelled' && (myParticipantId != null || canManageEvent);
  const diaryNavigateAllowed =
    showDiaryBlock &&
    (canManageEvent ||
      (myParticipantId != null &&
        (event.status === 'completed' ||
          event.status === 'concluded' ||
          event.status === 'drafting' ||
          event.status === 'playing' ||
          isBuenosAiresSameCalendarDay(event.scheduled_for))));

  const goEnfrentamientos = () => {
    if (myParticipantId && !hasDeclaredColors && playingOrDone) {
      navigation.navigate('EventCheckIn', { eventId: event.id, returnTo: 'EventDetail' });
      return;
    }
    navigation.navigate('PairingsList', { eventId: event.id });
  };

  const cancelledAtLabel =
    event.cancelled_at &&
    new Date(event.cancelled_at).toLocaleString('es-AR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      {event.status === 'cancelled' ? (
        <View style={styles.cancelledBanner}>
          <Text style={styles.cancelledBannerTitle}>Evento cancelado</Text>
          {cancelledAtLabel ? (
            <Text style={styles.cancelledBannerMeta}>Cancelado el {cancelledAtLabel}</Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.header}>
        {eventAvatar ? (
          <Image source={{ uri: eventAvatar }} style={styles.avatar} />
        ) : (
          <View style={[styles.avatar, styles.avatarPh]}>
            <Text style={styles.avatarTxt}>{event.name.slice(0, 1).toUpperCase()}</Text>
          </View>
        )}
        <Text style={styles.title}>{event.name}</Text>
        <Text style={styles.meta}>Estado: {getEventStatusLabel(event.status)}</Text>
        {(() => {
          // Modalidad (qué se juega): mismo texto que la lista de eventos. Si no se puede determinar, no se muestra la línea.
          const mode = formatEventMode(event.event_type, event.competition_format ?? null, event.top_size ?? null, event.match_format ?? null, event.topcut_format ?? null);
          return mode ? <Text style={styles.meta}>Modalidad: {mode}</Text> : null;
        })()}
      </View>

      {showTiebreakPendingBanner ? (
        <View style={styles.tiebreakNotice}>
          <Text style={styles.tiebreakNoticeTitle}>Desempate pendiente</Text>
          {activeTiebreakGroup && multiTiebreakBannerVisible ? (
            <>
              <Text style={styles.tiebreakNoticeBody}>{multiTiebreakBodyMain}</Text>
              {tiebreakVsNav.length > 0 ? (
                <View style={styles.tiebreakVsRow}>
                  {tiebreakVsNav.map((v) => (
                    <TouchableOpacity
                      key={v.pairingId}
                      style={styles.tiebreakVsBtn}
                      onPress={() =>
                        navigation.navigate('PairingDetail', {
                          pairingId: v.pairingId,
                          fromTab: 'official',
                        })
                      }
                    >
                      <Text style={styles.tiebreakVsBtnTxt}>vs {v.opponentName}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : currentUserInBracketWaiting ? null : (
                <TouchableOpacity
                  style={styles.tiebreakNoticeBtn}
                  onPress={() => navigation.navigate('PairingsList', { eventId: event.id })}
                >
                  <Text style={styles.tiebreakNoticeBtnTxt}>Ver enfrentamientos</Text>
                </TouchableOpacity>
              )}
            </>
          ) : (
            <>
              <Text style={styles.tiebreakNoticeBody}>
                Hay empate por el primer lugar.
                {tiebreakBanner
                  ? ` El desempate (BO3) se juega en el enfrentamiento entre ${tiebreakBanner.nameA} y ${tiebreakBanner.nameB}.`
                  : ' Cuando el empatado sea entre dos jugadores, vas a poder abrir ese enfrentamiento desde acá.'}
              </Text>
              {tiebreakBanner ? (
                <TouchableOpacity
                  style={styles.tiebreakNoticeBtn}
                  onPress={() =>
                    navigation.navigate('PairingDetail', {
                      pairingId: tiebreakBanner.pairingId,
                      fromTab: 'official',
                    })
                  }
                >
                  <Text style={styles.tiebreakNoticeBtnTxt}>Ir al desempate</Text>
                </TouchableOpacity>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {showFourthPlaceTiebreakBanner ? (
        <View style={styles.tiebreakNotice}>
          <Text style={styles.tiebreakNoticeTitle}>
            {isFirstPlaceTiebreak ? 'Desempate pendiente por el 1er puesto' : 'Desempate pendiente por el 4to puesto'}
          </Text>
          {fourthPlaceTiebreak && fourthPlaceTiebreak.playable.length > 0 ? (
            <>
              <Text style={styles.tiebreakNoticeBody}>
                {fourthPlaceTiebreak.playable.map((m) => `${m.aName} vs ${m.bName}`).join(' · ')}
              </Text>
              {fourthPlaceTiebreak.waitingNames.length > 0 && fourthPlaceTiebreak.playable.length === 1 ? (
                <Text style={styles.tiebreakNoticeSecondary}>
                  El ganador juega contra {formatNamesList(fourthPlaceTiebreak.waitingNames)}
                </Text>
              ) : null}
            </>
          ) : (
            <Text style={styles.tiebreakNoticeBody}>Armando el cruce del desempate...</Text>
          )}
          {fourthPlaceMyVsNav ? (
            <TouchableOpacity
              style={styles.tiebreakNoticeBtn}
              onPress={() =>
                navigation.navigate('PairingDetail', {
                  pairingId: fourthPlaceMyVsNav.pairingId,
                  fromTab: 'official',
                })
              }
            >
              <Text style={styles.tiebreakNoticeBtnTxt}>vs {fourthPlaceMyVsNav.opponentName}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.tiebreakNoticeBtn}
              onPress={() => navigation.navigate('PairingsList', { eventId: event.id })}
            >
              <Text style={styles.tiebreakNoticeBtnTxt}>Ver enfrentamientos</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}

      {event.champion_user_id ? (
        <View style={styles.block}>
          <TouchableOpacity
            style={styles.championRow}
            disabled={!championParticipant}
            onPress={() =>
              championParticipant
                ? navigation.navigate('PlayerProfileInEvent', {
                    eventId: event.id,
                    participantId: championParticipant.id,
                    from: 'EventDetail',
                  })
                : undefined
            }
          >
            <View style={styles.championAvatarWrap}>
              {event.event_type === 'two_headed_giant' && championParticipant?.member_b_user_id ? (
                <View style={{ flexDirection: 'row' }}>
                  <PlayerAvatar
                    userId={championParticipant.user_id}
                    participantId={championParticipant.id}
                    size="small"
                    withColorBorder={true}
                    giantSide="left"
                  />
                  <PlayerAvatar
                    userId={championParticipant.member_b_user_id}
                    participantId={championParticipant.id}
                    isMemberB
                    size="small"
                    withColorBorder={true}
                    giantSide="right"
                    style={{ marginLeft: -8 }}
                  />
                </View>
              ) : (
                <PlayerAvatar
                  userId={event.champion_user_id}
                  participantId={championParticipant?.id}
                  size="large"
                  withColorBorder={true}
                />
              )}
            </View>
            <View style={styles.championBody}>
              <View style={styles.championRightContent}>
                <Text style={styles.championName}>{championDisplayName}</Text>
                <View style={styles.championHeroBadge}>
                  <Text style={styles.championBadgeText}>
                    🏆 {championHonorific}
                  </Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.block}>
        <Text style={styles.meta}>
          Fecha: {new Date(event.scheduled_for).toLocaleString('es-AR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </Text>
        <TouchableOpacity disabled={!event.cube_id} onPress={() => event.cube_id && navigation.navigate('CubeDetail', { cubeId: event.cube_id })}>
          <Text style={[styles.meta, event.cube_id ? styles.link : null]}>Cubo: {cubeName ?? 'Sin definir'}</Text>
        </TouchableOpacity>
        <Text style={styles.meta}>Sede: {venueName ?? 'Sin definir'}</Text>
        {event.draft_started_at && event.draft_ended_at ? (
          <Text style={styles.meta}>
            Duración del draft:{' '}
            {formatDraftNetDuration(
              new Date(event.draft_ended_at).getTime() - new Date(event.draft_started_at).getTime()
            )}
          </Text>
        ) : null}
        {event.draft_started_at && !event.draft_ended_at ? (
          <Text style={styles.meta}>
            Drafteando: {formatDraftNetDuration(Date.now() - new Date(event.draft_started_at).getTime())}
          </Text>
        ) : null}
        <Text style={styles.meta}>Notas: {event.notes?.trim() || 'Sin notas.'}</Text>
      </View>

      {canDeleteCancelledEvent({
        status: event.status,
        isOrganizer,
        canManageEvent,
        isOfficial: event.is_official,
        hasMatches: cancelledHasMatches,
      }) ? (
        <View style={styles.block}>
          <TouchableOpacity
            style={styles.dangerBtn}
            onPress={() =>
              Alert.alert(
                'Eliminar evento',
                '¿Seguro que querés eliminar este evento? Va a quedar oculto de los listados pero los datos se conservan.',
                [
                  { text: 'Volver', style: 'cancel' },
                  { text: 'Eliminar', style: 'destructive', onPress: () => void softDeleteEvent() },
                ]
              )
            }
          >
            <Text style={styles.dangerTxt}>Eliminar evento</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {!canManageEvent && event.status !== 'cancelled'
        ? (() => {
            // Sortear lugares en la mesa, para quien no gestiona: "Asignación de lugares en la mesa" una vez que existe un
            // sorteo publicado (el botón no se oculta si quedó obsoleto: la pantalla avisa que se va a volver a sortear).
            const sb = seatingButton({
              enabled: !!event.random_seating_enabled,
              canManage: false,
              draftStarted: isDraftStarted(event),
              seating: seatingState,
            });
            if (sb.kind === 'none') return null;
            return (
              <View style={styles.block}>
                <TouchableOpacity style={styles.secondaryBtn} onPress={() => navigation.navigate('EventSeating', { eventId: event.id })}>
                  <Text style={styles.secondaryBtnTxt}>{sb.label}</Text>
                </TouchableOpacity>
              </View>
            );
          })()
        : null}

      {canManageEvent && event.status !== 'cancelled' ? (
        <View style={styles.block}>
              {shouldShowTimerButton({
                canManageEvent,
                isTimedDraft: event.is_timed_draft,
                draftStartedAt: event.draft_started_at,
                draftEndedAt: event.draft_ended_at,
                status: event.status,
              }) ? (
                // Siempre que el draft cronometrado esté en curso, sin depender de que haya una sesión guardada en este celular.
                <TouchableOpacity style={styles.primaryBtn} onPress={() => navigation.navigate('DraftTimer', { eventId: event.id })}>
                  <Text style={styles.primaryBtnTxt}>⏱ Rondas cronometradas</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={styles.primaryBtn} onPress={() => navigation.navigate('EditEvent', { eventId: event.id })}>
                <Text style={styles.primaryBtnTxt}>Editar evento</Text>
              </TouchableOpacity>
              {event.status === 'scheduled' &&
               !event.draft_started_at &&
               event.event_type === 'two_headed_giant' &&
               !event.giant_randomization_done ? (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => void randomizeGiants()}
                >
                  <Text style={styles.secondaryBtnTxt}>Randomizar gigantes</Text>
                </TouchableOpacity>
              ) : null}
              {event.status === 'scheduled' &&
               !event.draft_started_at &&
               event.event_type === 'two_headed_giant' &&
               !!event.giant_randomization_done ? (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={reRandomizeGiants}
                >
                  <Text style={styles.secondaryBtnTxt}>Re-randomizar gigantes</Text>
                </TouchableOpacity>
              ) : null}
              {(() => {
                // Sortear lugares en la mesa: botón según rol y estado (ver lib/eventSeating.ts).
                const sb = seatingButton({
                  enabled: !!event.random_seating_enabled,
                  canManage: canManageEvent,
                  draftStarted: isDraftStarted(event),
                  seating: seatingState,
                });
                if (sb.kind === 'none') return null;
                return (
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => navigation.navigate('EventSeating', { eventId: event.id })}
                  >
                    <Text style={styles.secondaryBtnTxt}>{sb.label}</Text>
                  </TouchableOpacity>
                );
              })()}
              {event.is_timed_draft ? (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => navigation.navigate('DraftTimerConfig', {
                    mode: 'event',
                    eventId: event.id,
                    readOnly: !!event.draft_started_at,
                  })}
                >
                  <Text style={styles.secondaryBtnTxt}>⏱ Configuración rondas cronometradas</Text>
                </TouchableOpacity>
              ) : null}
              {event.status === 'scheduled' && !event.draft_started_at ? (
                <TouchableOpacity
                  style={[styles.secondaryBtn, startDraftDisabled && styles.disabledBtn]}
                  disabled={startDraftDisabled}
                  onPress={() => {
                    if (event.is_timed_draft) {
                      if (!Array.isArray(event.timer_packs) || event.timer_packs.length === 0) {
                        Alert.alert('Pendiente: configurá el cronómetro');
                        return;
                      }
                      const timerPacks: number[] = event.timer_packs;
                      const numPlayers = Math.max(participantCount, 1);
                      const params = {
                        alpha: event.timer_alpha ?? DEFAULT_TIMER_PARAMS.alpha,
                        beta:  event.timer_beta  ?? DEFAULT_TIMER_PARAMS.beta,
                        gamma: event.timer_gamma ?? DEFAULT_TIMER_PARAMS.gamma,
                        delta: event.timer_delta ?? DEFAULT_TIMER_PARAMS.delta,
                        rho:   event.timer_rho   ?? DEFAULT_TIMER_PARAMS.rho,
                        tMin:  event.timer_tmin  ?? DEFAULT_TIMER_PARAMS.tMin,
                        tMax:  event.timer_tmax  ?? DEFAULT_TIMER_PARAMS.tMax,
                      };
                      const tl = computePickTimeline(timerPacks, numPlayers, params);
                      const totalSec = tl.reduce((a, p) => a + p.timeSeconds, 0);
                      const mins = Math.floor(totalSec / 60);
                      const secs = totalSec % 60;
                      const timeStr = secs > 0 ? `${mins} min ${secs} seg` : `${mins} min`;
                      Alert.alert('Iniciar draft', `¿Iniciar el draft? Tiempo estimado: ${timeStr}`, [
                        { text: 'Volver', style: 'cancel' },
                        {
                          text: 'Iniciar',
                          onPress: async () => {
                            await patchEvent({ draft_started_at: new Date().toISOString(), status: 'drafting' });
                            navigation.navigate('DraftTimer', { eventId: event.id });
                          },
                        },
                      ]);
                    } else {
                      Alert.alert('Iniciar draft', '¿Iniciar el draft? Se cierran las inscripciones.', [
                        { text: 'Volver', style: 'cancel' },
                        {
                          text: 'Iniciar',
                          onPress: async () => {
                            await patchEvent({ draft_started_at: new Date().toISOString(), status: 'drafting' });
                          },
                        },
                      ]);
                    }
                  }}
                >
                  <Text style={styles.secondaryBtnTxt}>Arrancar a draftear</Text>
                </TouchableOpacity>
              ) : null}
              {event.status === 'scheduled' && startDraftDisabled ? (
                <Text style={styles.disabledHint}>
                  {startDraftDisabledHint}
                </Text>
              ) : null}
              {event.draft_started_at && !event.draft_ended_at ? (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() =>
                    Alert.alert(
                      'Fin del draft',
                      '¿Finalizar draft?',
                      [
                        { text: 'Volver', style: 'cancel' },
                        {
                          text: 'Finalizar',
                          onPress: () => {
                            clearTimerSession(event.id);
                            void finishDraftAndGeneratePairings();
                          },
                        },
                      ]
                    )
                  }
                >
                  <Text style={styles.secondaryBtnTxt}>Finalizar draft</Text>
                </TouchableOpacity>
              ) : null}
              {(event.status === 'scheduled' || event.status === 'drafting') && !event.cube_id ? (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => navigation.navigate('CubeRoulette', { eventId: event.id })}
                >
                  <Text style={styles.secondaryBtnTxt}>Ruleta de cubos</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={styles.dangerBtn}
                onPress={() =>
                  Alert.alert('Cancelar evento', '¿Seguro que querés cancelar este evento?', [
                    { text: 'Volver', style: 'cancel' },
                    {
                      text: 'Cancelar evento',
                      style: 'destructive',
                      onPress: () => {
                        void (async () => {
                          const me = await supabase.auth.getUser();
                          const uid = me.data.user?.id;
                          if (!uid) {
                            Alert.alert('Error', 'Tenés que iniciar sesión para cancelar el evento.');
                            return;
                          }
                          await patchEvent({
                            status: 'cancelled',
                            cancelled_at: new Date().toISOString(),
                            cancelled_by: uid,
                          });
                        })();
                      },
                    },
                  ])
                }
              >
                <Text style={styles.dangerTxt}>Cancelar evento</Text>
              </TouchableOpacity>
        </View>
      ) : null}

      {event.status === 'scheduled' ? (
        <View style={styles.block}>
          {!myParticipantId &&
           isWorkspaceMember &&
           !(event.event_type === 'two_headed_giant' && !!event.giant_randomization_done) ? (
            <TouchableOpacity style={styles.primaryBtn} onPress={() => void insertMyRegistration()}>
              <Text style={styles.primaryBtnTxt}>Inscribirme al evento</Text>
            </TouchableOpacity>
          ) : null}
          {myParticipantId ? (
            <View style={styles.inlineRow}>
              <Text style={styles.registeredTxt}>Estás {genderedWord(myGender, 'registered')}</Text>
              <TouchableOpacity onPress={cancelMyRegistration} style={styles.smallDangerBtn}>
                <Text style={styles.smallDangerTxt}>Cancelar inscripción</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      ) : null}

      {event.status === 'drafting' ? (
        <View style={styles.block}>
          {!myParticipantId ? (
            <Text style={styles.muted}>Las inscripciones cerraron al iniciar el draft.</Text>
          ) : (
            <Text style={styles.muted}>Estás {genderedWord(myGender, 'registered')} en este evento.</Text>
          )}
        </View>
      ) : null}

      {zonesAwaitingDraw ? (
        <View style={styles.block}>
          {canManageEvent ? (
            <TouchableOpacity style={styles.primaryBtn} onPress={() => navigation.navigate('ZonesDraw', { eventId: event.id })}>
              <Text style={styles.primaryBtnTxt}>Sortear grupos</Text>
            </TouchableOpacity>
          ) : (
            <Text style={styles.muted}>Esperando el sorteo de grupos</Text>
          )}
        </View>
      ) : null}

      {showEnfrentamientosBtn ? (
        <View style={styles.block}>
          <TouchableOpacity style={styles.primaryBtn} onPress={goEnfrentamientos}>
            <Text style={styles.primaryBtnTxt}>Enfrentamientos</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Grupos + Copa: "Cruces de copa" aparece SOLO al cerrarse la fase de grupos y va pegado a "Tabla de posiciones" (mismo
          bloque: la separación es la de Editar evento / Cancelar evento). Sin cierre, el layout es el de un evento sin copa. */}
      {showZonesCupsBtn || showStandingsBtn ? (
        <View style={styles.block}>
          {showZonesCupsBtn ? (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => navigation.navigate('Standings', { eventId: event.id, view: 'cups' })}
            >
              <Text style={styles.primaryBtnTxt}>Cruces de copa</Text>
            </TouchableOpacity>
          ) : null}
          {showStandingsBtn ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => navigation.navigate('Standings', { eventId: event.id })}
          >
            <Text style={styles.primaryBtnTxt}>
              {normalizeCompetitionFormat(event.competition_format) === 'knockout' ? 'Cruces de copa' : 'Tabla de posiciones'}
            </Text>
          </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      <View style={styles.block}>
        <Text style={styles.blockTitle}>Participantes</Text>
        {participants.length === 0 ? <Text style={styles.muted}>Todavía no hay participantes.</Text> : null}
        {event.event_type === 'two_headed_giant' && !!event.giant_randomization_done
          ? participants.map((p) => {
              const u = relationOne(p.users);
              const giantName = p.giant_name ?? (u?.display_name || u?.username || 'Gigante');
              const giantBirthday = isBirthdayUser(p.user_id, birthdayIds) || isBirthdayUser(p.member_b_user_id, birthdayIds);
              const giantLabel = giantBirthday ? `${giantName} ${BIRTHDAY_EMOJI}` : giantName;
              const rowHasPosta =
                event.event_organizer_user_id === p.user_id ||
                event.event_organizer_user_id === p.member_b_user_id;
              return (
                <TouchableOpacity
                  key={p.id}
                  style={styles.participantRow}
                  onPress={() =>
                    navigation.navigate('PlayerProfileInEvent', {
                      eventId: event.id,
                      participantId: p.id,
                      from: 'EventDetail',
                    })
                  }
                >
                  <View style={styles.giantAvatarPair}>
                    <PlayerAvatar
                      userId={p.user_id}
                      participantId={p.id}
                      size="small"
                      withColorBorder={false}
                    />
                    {p.member_b_user_id ? (
                      <PlayerAvatar
                        userId={p.member_b_user_id}
                        participantId={p.id}
                        isMemberB
                        size="small"
                        withColorBorder={false}
                        style={{ marginLeft: -8 }}
                      />
                    ) : null}
                  </View>
                  <View style={styles.participantBody}>
                    <View style={styles.participantNameRow}>
                      <Text style={styles.participantName}>{giantLabel}</Text>
                      {p.left_event_at ? (
                        <View style={styles.leftEventChip}>
                          <Text style={styles.leftEventChipText}>Se fue</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                  <View style={[styles.giftSlot, rowHasPosta && styles.giftSlotPosta]}>
                    <NavidraftGiftBadge ctl={giftCtl} userId={p.user_id} />
                    <NavidraftGiftBadge ctl={giftCtl} userId={p.member_b_user_id} />
                  </View>
                  {rowHasPosta ? (
                    <View style={styles.postaBadge}>
                      <Text style={styles.postaBadgeText}>O</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })
          : participants.map((p) => {
              const u = relationOne(p.users);
              const uname = u?.display_name || u?.username || 'sin nombre';
              const participantChampionLabel = resolveGenderedText(u?.gender, 'Campeón', 'Campeona');
              const polemicaSet = new Set((event?.polemica_winners ?? []).filter(Boolean).map(String));
              const recognitionSet = new Set((event?.recognition_winners ?? []).filter(Boolean).map(String));
              const isFragmentadaEvent = event?.champion_decided_by === 'fragmentada';
              const rowHasPosta = event.event_organizer_user_id === p.user_id;
              return (
                <TouchableOpacity
                  key={p.id}
                  style={styles.participantRow}
                  onPress={() =>
                    navigation.navigate('PlayerProfileInEvent', {
                      eventId: event.id,
                      participantId: p.id,
                      from: 'EventDetail',
                    })
                  }
                >
                  <PlayerAvatar
                    userId={p.user_id}
                    participantId={p.id}
                    size="small"
                    withColorBorder={false}
                    style={{ marginRight: 10 }}
                  />
                  <View style={styles.participantBody}>
                    <View style={styles.participantNameRow}>
                      <Text style={styles.participantName}>{nameWithCake(uname, p.user_id, birthdayIds)}</Text>
                      {event.champion_user_id && p.user_id === event.champion_user_id ? (
                        <View style={styles.championBadge}>
                          <Text style={styles.championBadgeText}>
                            {['knockout', 'zones_knockout'].includes(normalizeCompetitionFormat(event.competition_format))
                              ? `${participantChampionLabel} ${cupPrimaName(venueName)}`
                              : participantChampionLabel}
                          </Text>
                        </View>
                      ) : null}
                      {['knockout', 'zones_knockout'].includes(normalizeCompetitionFormat(event.competition_format)) &&
                      consueloChampionUserId &&
                      p.user_id === consueloChampionUserId ? (
                        <View style={styles.consueloBadge}>
                          <Text style={styles.consueloBadgeText}>{`${participantChampionLabel} ${CUP_CONSUELO_NAME}`}</Text>
                        </View>
                      ) : null}
                      {polemicaSet.has(p.user_id) ? (
                        isFragmentadaEvent ? (
                          <View style={styles.fragmentadaBadge}>
                            <Text style={styles.fragmentadaBadgeText}>🏆 Copa Fragmentada</Text>
                          </View>
                        ) : (
                          <View style={styles.polemicaBadge}>
                            <Text style={styles.polemicaBadgeText}>🏆 Copa Polémica</Text>
                          </View>
                        )
                      ) : null}
                      {recognitionSet.has(p.user_id) ? (
                        <View style={styles.recognitionBadge}>
                          <Text style={styles.recognitionBadgeText}>🏅 Copa Reconocimiento</Text>
                        </View>
                      ) : null}
                      {p.left_event_at ? (
                        <View style={styles.leftEventChip}>
                          <Text style={styles.leftEventChipText}>{p.user_id === myUserId ? 'Te fuiste' : 'Se fue'}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                  <View style={[styles.giftSlot, rowHasPosta && styles.giftSlotPosta]}>
                    <NavidraftGiftBadge ctl={giftCtl} userId={p.user_id} />
                  </View>
                  {rowHasPosta ? (
                    <View style={styles.postaBadge}>
                      <Text style={styles.postaBadgeText}>O</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
      </View>

      {showProDeCEntry ? (
        <View style={styles.block}>
          <TouchableOpacity
            style={[styles.prodecPill, prodeCCompact && styles.prodecPillCompact]}
            onPress={() => navigation.navigate('ProDeC', { eventId: event.id })}
            activeOpacity={0.8}
          >
            <View style={[styles.prodecStripePack, prodeCCompact && styles.prodecStripePackCompact]}>
              {(['W', 'U', 'B', 'R', 'G'] as const).map((c) => (
                <View key={c} style={[styles.prodecStripe, { backgroundColor: MTG_COLOR_HEX[c] }]} />
              ))}
            </View>
            <View style={styles.prodecTitleRow}>
              <Text style={[styles.prodecPillLabel, prodeCCompact && styles.prodecPillLabelCompact]}>ProDe</Text>
              <ProDeCManaC size={prodeCCompact ? 26 : 34} />
            </View>
          </TouchableOpacity>
        </View>
      ) : null}

      {showDiaryBlock ? (
        <View style={[styles.block, styles.blockLast]}>
          {diaryNavigateAllowed ? (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => navigation.navigate('EventDiary', { eventId: event.id })}
            >
              <Text style={styles.primaryBtnTxt}>Bitácora digital</Text>
              {diaryAchievementsUnseen ? <UnseenDot style={styles.diaryBtnDot} /> : null}
            </TouchableOpacity>
          ) : (
            <Text style={styles.muted}>Bitácora digital (próximamente)</Text>
          )}
        </View>
      ) : null}

      {hasPosta ? (
        <View style={[styles.block, styles.blockLast]}>
          {postaTransferAllowedStatus ? (
            <TouchableOpacity style={styles.delegateBtn} onPress={() => void openDelegateModal()}>
              <Text style={styles.delegateBtnTxt}>Delegar facultades</Text>
            </TouchableOpacity>
          ) : (
            <Text style={styles.muted}>
              {event.status === 'drafting'
                ? 'No se puede delegar mientras el draft está en curso.'
                : 'No se puede delegar: el evento ya terminó.'}
            </Text>
          )}
        </View>
      ) : null}

      {canManageEvent &&
       event.competition_format === 'round_robin' &&
       event.top_size == null &&
       event.status === 'playing' &&
       Date.now() >= new Date(event.scheduled_for).getTime() + 7 * 24 * 60 * 60 * 1000 ? (
        <View style={styles.block}>
          <TouchableOpacity
            style={styles.concludeBtn}
            onPress={() =>
              Alert.alert(
                'Dar por concluido',
                '¿Dar por concluido el evento? Se armará el podio con los resultados parciales, en el orden de la tabla de posiciones. Si hay empate en el 1er puesto, se reparte como si en el desempate ganara siempre el mejor ubicado. No se puede deshacer.',
                [
                  { text: 'Volver', style: 'cancel' },
                  { text: 'Concluir', style: 'destructive', onPress: () => void concludeEvent() },
                ]
              )
            }
          >
            <Text style={styles.concludeTxt}>Dar por concluido</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {(normalizeCompetitionFormat(event.competition_format) === 'knockout' ||
        normalizeCompetitionFormat(event.competition_format) === 'zones_knockout') &&
       isConcludeAvailable({ canManageEvent, status: event.status, scheduledFor: event.scheduled_for }) ? (
        <View style={styles.block}>
          <TouchableOpacity
            style={styles.concludeBtn}
            onPress={() =>
              Alert.alert(
                'Dar por concluido',
                '¿Dar por concluido el evento? Los cruces y partidas que todavía no se resolvieron quedan suspendidos tal cual (sin ganador y sin walkovers), y cada podio queda con los puestos que ya estaban definidos. No se puede deshacer.',
                [
                  { text: 'Volver', style: 'cancel' },
                  { text: 'Concluir', style: 'destructive', onPress: () => void concludeEvent() },
                ]
              )
            }
          >
            <Text style={styles.concludeTxt}>Dar por concluido</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <NavidraftGiftModals ctl={giftCtl} />
      <NavidraftPickModal
        visible={pickState != null}
        candidates={pickState?.candidates ?? []}
        busy={pickState?.busy ?? false}
        onChoose={(c) => finishPick(c)}
        onCancel={() => finishPick(null)}
      />
      <NavidraftCoinModal result={coinResult} onClose={() => { setCoinResult(null); void load(); }} />

      <Modal
        visible={delegateModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setDelegateModalVisible(false)}
      >
        <View style={styles.delegateBackdrop}>
          <View style={styles.delegateSheet}>
            <Text style={styles.delegateTitle}>Delegar facultades</Text>
            {delegateConfirm ? (
              <>
                <Text style={styles.delegateConfirmMsg}>{`¿Ceder facultades a ${delegateConfirm.name}?`}</Text>
                <View style={styles.delegateConfirmActions}>
                  <TouchableOpacity
                    style={styles.delegateCancelBtn}
                    disabled={transferringPosta}
                    onPress={() => setDelegateConfirm(null)}
                  >
                    <Text style={styles.delegateCancelTxt}>Cancelar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.delegateConfirmBtn, transferringPosta && styles.delegateConfirmBtnDisabled]}
                    disabled={transferringPosta}
                    onPress={() => void doTransferPosta(delegateConfirm)}
                  >
                    <Text style={styles.delegateConfirmBtnTxt}>Ceder</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
            <Text style={styles.delegateSubtitle}>Elegí a quién le cedés las facultades de organizador de este evento.</Text>
            {delegateError ? <Text style={styles.delegateError}>{delegateError}</Text> : null}
            {loadingDelegateCandidates ? (
              <ActivityIndicator size="small" color={colors.accent} style={styles.delegateLoading} />
            ) : delegateCandidates.length === 0 ? (
              <Text style={styles.muted}>No hay otros jugadores activos para delegar.</Text>
            ) : (
              <FlatList
                data={delegateCandidates}
                keyExtractor={(item) => item.key}
                style={styles.delegateList}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.delegateRow}
                    disabled={transferringPosta}
                    onPress={() => confirmDelegate(item)}
                  >
                    <PlayerAvatar
                      userId={item.userId}
                      participantId={item.participantId}
                      isMemberB={item.isMemberB}
                      size="small"
                      withColorBorder={false}
                      style={{ marginRight: 10 }}
                    />
                    <Text style={styles.delegateName}>{item.name}</Text>
                  </TouchableOpacity>
                )}
              />
            )}
            <TouchableOpacity
              style={styles.delegateCancelBtn}
              disabled={transferringPosta}
              onPress={() => setDelegateModalVisible(false)}
            >
              <Text style={styles.delegateCancelTxt}>Cancelar</Text>
            </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.background },
    muted: { color: c.textSecondary, fontSize: 14 },
    scroll: { paddingBottom: 30 },
    cancelledBanner: {
      backgroundColor: c.status.error.subtle,
      padding: 12,
      borderRadius: 8,
      marginBottom: 12,
      marginHorizontal: 24,
      marginTop: 8,
    },
    cancelledBannerTitle: { color: c.status.error.text, fontWeight: '700', fontSize: 14, textAlign: 'center' },
    cancelledBannerMeta: { color: c.status.error.text, fontWeight: '600', fontSize: 12, textAlign: 'center', marginTop: 6 },
    header: { alignItems: 'center', padding: 24, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.divider },
    avatar: { width: 84, height: 84, borderRadius: 16, backgroundColor: c.backgroundAlt, marginBottom: 10 },
    avatarPh: { justifyContent: 'center', alignItems: 'center', backgroundColor: c.status.info.subtle },
    avatarTxt: { fontSize: 34, fontWeight: '700', color: c.status.info.text },
    title: { fontSize: 22, fontWeight: '700', color: c.text, marginBottom: 6, textAlign: 'center' },
    meta: { color: c.textSecondary, fontSize: 14, marginBottom: 4 },
    link: { color: c.accent },
    tiebreakNotice: {
      marginHorizontal: 24,
      marginTop: 4,
      marginBottom: 8,
      padding: 14,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.status.warning.border,
      backgroundColor: c.status.warning.subtle,
    },
    tiebreakNoticeTitle: { fontSize: 15, fontWeight: '700', color: c.status.warning.text, marginBottom: 6 },
    tiebreakNoticeBody: { fontSize: 14, color: c.status.warning.text, lineHeight: 20 },
    tiebreakNoticeSecondary: { fontSize: 12, color: c.status.warning.text, marginTop: 2 },
    tiebreakNoticeBtn: {
      marginTop: 12,
      backgroundColor: c.status.warning.solid,
      borderRadius: 8,
      paddingVertical: 10,
      alignItems: 'center',
    },
    tiebreakNoticeBtnTxt: { color: c.status.warning.onSolid, fontSize: 15, fontWeight: '600' },
    tiebreakVsRow: {
      flexDirection: 'row',
      marginTop: 12,
      gap: 6,
    },
    tiebreakVsBtn: {
      flex: 1,
      backgroundColor: c.status.warning.solid,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 6,
    },
    tiebreakVsBtnTxt: { color: c.status.warning.onSolid, fontWeight: '700', textAlign: 'center', fontSize: 13 },
    block: { paddingHorizontal: 24, paddingTop: 18 },
    blockTitle: { fontSize: 16, fontWeight: '700', color: c.text, marginBottom: 10 },
    diaryBtnDot: { position: 'absolute', top: -6, right: -6 },
    primaryBtn: { backgroundColor: c.accent, borderRadius: 8, paddingVertical: 12, alignItems: 'center', marginBottom: 10 },
    primaryBtnTxt: { color: c.onAccent, fontSize: 15, fontWeight: '600' },
    notFoundBtn: { paddingHorizontal: 24, marginTop: 16, marginBottom: 0 },
    secondaryBtn: {
      backgroundColor: c.status.info.subtle,
      borderWidth: 1,
      borderColor: c.status.info.border,
      borderRadius: 8,
      paddingVertical: 12,
      alignItems: 'center',
      marginBottom: 10,
    },
    secondaryBtnTxt: { color: c.accent, fontSize: 15, fontWeight: '600' },
    disabledBtn: { opacity: 0.5 },
    disabledHint: { color: c.textSecondary, fontSize: 12, marginTop: -4, marginBottom: 10 },
    concludeBtn: {
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: c.status.error.solid,
      borderRadius: 8,
      paddingVertical: 10,
      alignItems: 'center' as const,
      marginBottom: 4,
    },
    concludeTxt: { color: c.status.error.solid, fontSize: 14, fontWeight: '500' as const },
    dangerBtn: {
      backgroundColor: c.status.error.subtle,
      borderWidth: 1,
      borderColor: c.status.error.border,
      borderRadius: 8,
      paddingVertical: 12,
      alignItems: 'center',
      marginBottom: 4,
    },
    dangerTxt: { color: c.status.error.solid, fontSize: 15, fontWeight: '600' },
    prodecPill: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingVertical: 14,
      paddingHorizontal: 16,
      gap: 12,
    },
    prodecPillCompact: { paddingVertical: 8, paddingHorizontal: 12, gap: 8 },
    prodecStripePack: {
      flexDirection: 'row',
      height: 28,
      borderRadius: 6,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: c.borderStrong,
    },
    prodecStripePackCompact: { height: 20 },
    prodecStripe: { flex: 1, minWidth: 4 },
    prodecTitleRow: { flexDirection: 'row', alignItems: 'center' },
    prodecPillLabel: { fontSize: 18, fontWeight: '800', color: c.text },
    prodecPillLabelCompact: { fontSize: 14 },
    participantRow: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: c.divider,
      borderRadius: 10,
      padding: 10,
      marginBottom: 8,
      backgroundColor: c.card,
    },
    giantAvatarPair: {
      flexDirection: 'row',
      alignItems: 'center',
      marginRight: 10,
    },
    participantBody: { flex: 1, minWidth: 0 },
    // Regalo de Navidraft: a la derecha del box, sin pegarse al borde; en filas con la "O" de la posta se corre más a la izquierda para no taparla.
    giftSlot: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginLeft: 8, marginRight: 10 },
    giftSlotPosta: { marginRight: 26 },
    participantName: { fontSize: 15, fontWeight: '700', color: c.text, marginBottom: 2 },
    participantNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    championRow: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'flex-start',
      borderWidth: 1,
      borderColor: c.divider,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 12,
      backgroundColor: c.card,
      minHeight: 94,
    },
    championAvatarWrap: { marginRight: 18 },
    championBody: { flex: 1, minWidth: 0, minHeight: 72, justifyContent: 'flex-start' },
    championRightContent: { flex: 1, minHeight: 72, justifyContent: 'flex-start' },
    championName: { fontSize: 18, fontWeight: '700', color: c.text },
    championBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.status.warning.subtle,
      borderColor: c.status.warning.solid,
    },
    championHeroBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.status.warning.subtle,
      borderColor: c.status.warning.solid,
      alignSelf: 'flex-start',
      marginTop: 8,
    },
    championBadgeText: { fontSize: 11, fontWeight: '700', color: c.status.warning.text },
    consueloBadge: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.bronze.subtle,
      borderColor: c.bronze.solid,
    },
    consueloBadgeText: { fontSize: 10, fontWeight: '700', color: c.bronze.text },
    polemicaBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.status.error.subtle,
      borderColor: c.status.error.solid,
    },
    polemicaBadgeText: { fontSize: 11, fontWeight: '700', color: c.status.error.text },
    fragmentadaBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.status.info.subtle,
      borderColor: c.accent,
    },
    fragmentadaBadgeText: { fontSize: 11, fontWeight: '700', color: c.status.info.text },
    recognitionBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.status.info.subtle,
      borderColor: c.accent,
    },
    recognitionBadgeText: { fontSize: 11, fontWeight: '700', color: c.status.info.text },
    leftEventChip: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.backgroundAlt,
      borderColor: c.textMuted,
    },
    leftEventChipText: { fontSize: 11, fontWeight: '700', color: c.textBody },
    metaSmall: { fontSize: 12, color: c.textSecondary },
    inlineRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    registeredTxt: { color: c.status.success.text, fontSize: 14, fontWeight: '600' },
    smallDangerBtn: {
      borderWidth: 1,
      borderColor: c.status.error.border,
      backgroundColor: c.status.error.subtle,
      borderRadius: 8,
      paddingVertical: 8,
      paddingHorizontal: 10,
    },
    smallDangerTxt: { color: c.status.error.text, fontSize: 12, fontWeight: '700' },
    placeholderBtn: {
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 8,
      paddingVertical: 11,
      paddingHorizontal: 12,
      marginBottom: 8,
      backgroundColor: c.card,
    },
    placeholderTxt: { color: c.textBody, fontSize: 14, fontWeight: '600' },
    placeholderSub: { color: c.textMuted, fontSize: 12, marginTop: 4, fontWeight: '500' },
    blockLast: { paddingBottom: 28 },
    delegateBackdrop: {
      flex: 1,
      backgroundColor: c.overlay,
      justifyContent: 'flex-end',
    },
    delegateSheet: {
      backgroundColor: c.background,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      padding: 20,
      maxHeight: '75%',
    },
    delegateTitle: { fontSize: 18, fontWeight: '700', color: c.text, marginBottom: 4 },
    delegateSubtitle: { fontSize: 13, color: c.textSecondary, marginBottom: 14 },
    delegateLoading: { marginVertical: 20 },
    delegateList: { flexGrow: 0 },
    delegateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: c.divider,
      borderRadius: 10,
      padding: 10,
      marginBottom: 8,
      backgroundColor: c.card,
    },
    delegateName: { fontSize: 15, fontWeight: '600', color: c.text, flexShrink: 1 },
    // Violeta: distinto del azul (acciones primarias) y del rojo (peligro/cancelar), sin uso
    // previo en esta pantalla — separa visualmente "Delegar facultades" de "Bitácora digital".
    delegateBtn: {
      backgroundColor: c.organizer.subtle,
      borderWidth: 1,
      borderColor: c.organizer.border,
      borderRadius: 8,
      paddingVertical: 12,
      alignItems: 'center',
    },
    delegateBtnTxt: { color: c.organizer.text, fontSize: 15, fontWeight: '600' },
    // Insignia "O" (posta de organizador de este evento) — esquina inferior derecha del BOX
    // COMPLETO de la fila (participantRow, que ya es position:'relative'), no del avatar. Mismo
    // patrón que champBadge (EventsListScreen.tsx): offsets en 0 (no negativos) sobre un
    // contenedor con posición explícita — la versión anterior con offsets negativos sobre un
    // wrapper del tamaño del avatar aparecía mal ubicada en web y no aparecía en nativo.
    postaBadge: {
      position: 'absolute',
      bottom: 0,
      right: 0,
      width: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: c.organizer.solid,
      borderWidth: 1.5,
      borderColor: c.organizer.onSolid,
      alignItems: 'center',
      justifyContent: 'center',
    },
    postaBadgeText: { color: c.organizer.onSolid, fontSize: 9, fontWeight: '700', lineHeight: 11 },
    delegateCancelBtn: { paddingVertical: 12, alignItems: 'center', marginTop: 6 },
    delegateCancelTxt: { color: c.textSecondary, fontSize: 14, fontWeight: '600' },
    delegateError: { color: c.status.error.solid, fontSize: 14, fontWeight: '600', marginBottom: 10 },
    delegateConfirmMsg: { fontSize: 15, color: c.textBody, marginTop: 4, marginBottom: 14 },
    delegateConfirmActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 12 },
    delegateConfirmBtn: {
      backgroundColor: c.accent,
      borderRadius: 8,
      paddingVertical: 10,
      paddingHorizontal: 20,
      alignItems: 'center',
    },
    delegateConfirmBtnDisabled: { opacity: 0.6 },
    delegateConfirmBtnTxt: { color: c.onAccent, fontSize: 15, fontWeight: '600' },
  });
