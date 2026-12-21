import { countProfileSeries, type ProfileBracketMatch, type ProfileGroupPairing } from '../lib/profileSeriesCount';
import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { fetchEventVenueName } from '../lib/eventVenueName';
import { pairingGroupLabel } from '../lib/zonesPairingsList';
import { CUP_CONSUELO_NAME, cupPrimaName } from '../lib/knockoutRounds';
import type { MainStackParamList } from '../navigation/mainStackParams';
import { hierarchicalHeaderBack } from '../navigation/hierarchicalBack';
import PlayerAvatar from '../components/PlayerAvatar';
import type { MtgColor } from '../lib/database.types';
import { genderedWord, type Gender } from '../lib/genderText';
import { computeAndCreateFirstPlaceTiebreakGroup } from '../lib/roundRobinFirstPlaceTiebreak';
import { computeAndCreateTop4Bracket } from '../lib/roundRobinTop4Bracket';
import { computeAndCreateSwissTop4Bracket } from '../lib/swissTop4Bracket';
import { normalizeCompetitionFormat, type CompetitionFormat } from '../lib/eventMode';
import {
  KNOCKOUT_BRACKET_ORIGIN,
  bracketPhaseSingularName,
  type BracketPhase,
} from '../lib/knockoutRounds';
import { useCanManageEvent } from '../hooks/useCanManageEvent';
import { useTheme, useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

type Props = NativeStackScreenProps<MainStackParamList, 'PlayerProfileInEvent'>;

const COLOR_BG: Record<MtgColor, string> = {
  W: '#F8FAFC',
  U: '#DBEAFE',
  B: '#1F2937',
  R: '#FEE2E2',
  G: '#DCFCE7',
  C: '#E5E7EB',
};

type PairingRow = {
  id: string;
  participant_a_id: string;
  participant_b_id: string;
  official_winner_participant_id: string | null;
  official_draw: boolean | null;
  super_cup_winner_participant_id: string | null;
  revenge_cup_winner_participant_id: string | null;
  /** Grupos + Copa: 'zone' | 'interzonal' (fase de grupos), 'revenge', ... */
  stage?: string | null;
  zone_id?: string | null;
};

type MatchRow = {
  id: string;
  pairing_id: string;
  match_type: string;
  status: string;
  winner_participant_id: string | null;
  ended_at: string | null;
  tiebreak_round: number | null;
  is_walkover: boolean;
};

type EventPlayer = {
  id: string;
  userId: string;
  displayName: string;
  giantName?: string | null;
  leftEventAt: string | null;
};

type OfficialH2HRow = {
  opponentId: string;
  opponentName: string;
  pairingId: string | null;
  profileWins: number;
  opponentWins: number;
  sortTier: 0 | 1 | 2;
  isDraw: boolean;
  /** Grupos + Copa: "Grupo A" / "Interzonal" del cruce de la fase de grupos. */
  groupLabel?: string | null;
  /** Solo presente en filas de fase mata-mata: identifica el cruce del bracket. */
  bracketMatchId?: string | null;
  /** true si ESTE pairing tiene alguna match walkover ganada por el dueño del perfil — el
   * oponente fue quien se fue, el badge "Se fue" va junto al nombre del oponente. No basta con
   * que el oponente tenga left_event_at seteado en general: tiene que haber sido walkover EN
   * este enfrentamiento puntual (podría haberse ido antes de jugar cualquier cosa acá, o el
   * pairing podría estar excluido del walkover — ej. linkeado a un bracket, caso G). */
  opponentIsWalkoverLoser: boolean;
  /** Mismo criterio, del otro lado: alguna match walkover en este pairing ganada por el
   * oponente — el dueño del perfil fue quien se fue, el badge va junto al nombre propio. */
  selfIsWalkoverLoser: boolean;
};

type RevengeH2HRow = {
  opponentId: string;
  opponentName: string;
  pairingId: string;
  profileWins: number;
  opponentWins: number;
  profileHasRevengeCup: boolean;
  opponentHasRevengeCup: boolean;
  profileHasSuperCup: boolean;
  opponentHasSuperCup: boolean;
};

type TiebreakProfileRow = {
  matchId: string;
  pairingId: string;
  opponentParticipantId: string;
  opponentUserId: string;
  opponentName: string;
  profileGames: number;
  opponentGames: number;
  winnerName: string;
  endedAt: string | null;
  tiebreakRound: number;
};

type BracketBmRow = {
  id: string;
  bracket_phase: string;
  pairing_id: string | null;
  participant_a_id: string;
  participant_b_id: string;
  winner_participant_id: string | null;
};

type MataPhaseBuckets = {
  /** Octavos y cuartos sólo existen en la Copa (sólo llaves). */
  roundOf16: OfficialH2HRow[];
  quarter: OfficialH2HRow[];
  semi: OfficialH2HRow[];
  final: OfficialH2HRow[];
  third: OfficialH2HRow[];
};

function relationOne<T>(x: T | T[] | null | undefined): T | null {
  if (x == null) return null;
  return Array.isArray(x) ? (x[0] ?? null) : x;
}

function findPairingBetween(pairings: PairingRow[], pid: string, oid: string): PairingRow | null {
  return (
    pairings.find(
      (p) =>
        (p.participant_a_id === pid && p.participant_b_id === oid) ||
        (p.participant_a_id === oid && p.participant_b_id === pid)
    ) ?? null
  );
}

/** Alineado con `public.topcut_wins_needed` (migración 0039) y con PairingDetailScreen.tsx. */
function topcutWinsNeededClient(
  format: string | null | undefined,
  phase: BracketPhase
): number {
  const f = format ?? 'bo3';
  if (f === 'bo1') return 1;
  if (f === 'sf_bo1_f_bo3') return phase === 'semi' ? 1 : 2;
  return 2;
}

function formatWinRate(wins: number, total: number): string {
  if (total <= 0) return '-';
  const pct = (wins / total) * 100;
  const roundedOneDecimal = Math.round(pct * 10) / 10;
  if (Math.abs(roundedOneDecimal - Math.round(roundedOneDecimal)) < 0.00001) {
    return `${Math.round(roundedOneDecimal)}%`;
  }
  return `${roundedOneDecimal.toFixed(1).replace('.', ',')}%`;
}

function getStreakCircleSize(index: number, total: number, baseSize = 18, step = 2): number {
  if (total <= 1) return baseSize;
  const center = (total - 1) / 2;
  return baseSize + (index - center) * step;
}

function formatLeftEventAt(dateIso: string): string {
  return new Date(dateIso).toLocaleString('es-AR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function PlayerProfileInEventScreen({ route, navigation }: Props) {
  const { colors: themeColors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { eventId, participantId, from: profileFrom = 'EventDetail' } = route.params;
  useLayoutEffect(() => {
    const backTarget = profileFrom === 'Standings' ? 'Standings' : 'EventDetail';
    navigation.setOptions({
      headerLeft: hierarchicalHeaderBack(navigation, backTarget, { eventId }),
    });
  }, [navigation, eventId, profileFrom]);

  const [loading, setLoading] = useState(true);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const [colors, setColors] = useState<MtgColor[]>([]);
  const [selfEval, setSelfEval] = useState<number | null>(null);
  const [matchesPlayed, setMatchesPlayed] = useState(0);
  const [matchesWon, setMatchesWon] = useState(0);
  const [pairingsWon, setPairingsWon] = useState(0);
  const [pairingsCompleted, setPairingsCompleted] = useState(0);
  /** Del PERFIL VISTO (badge "Organizador"), no de quien mira — no es un check de permisos. */
  const [isWorkspaceOrganizer, setIsWorkspaceOrganizer] = useState(false);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  /** De quien mira la pantalla: facultades sobre ESTE evento (marcar/revertir "me voy" ajeno). */
  const { canManageEvent } = useCanManageEvent(workspaceId, eventId);
  const [leftEventAt, setLeftEventAt] = useState<string | null>(null);
  const [participantIsShiny, setParticipantIsShiny] = useState(false);
  const [profileGender, setProfileGender] = useState<Gender | null>(null);
  const [memberBUserId, setMemberBUserId] = useState<string | null>(null);
  const [memberBColors, setMemberBColors] = useState<MtgColor[]>([]);
  const [giantName, setGiantName] = useState<string | null>(null);
  const [isGiantEvent, setIsGiantEvent] = useState(false);

  const [tab, setTab] = useState<'official' | 'revenge'>('official');
  const [showRevengeTabs, setShowRevengeTabs] = useState(false);
  const [revengeWon, setRevengeWon] = useState(0);
  const [revengePlayed, setRevengePlayed] = useState(0);
  const [revengeCupsWon, setRevengeCupsWon] = useState(0);
  const [superCupsWon, setSuperCupsWon] = useState(0);
  const [officialH2h, setOfficialH2h] = useState<OfficialH2HRow[]>([]);
  const [revengeH2h, setRevengeH2h] = useState<RevengeH2HRow[]>([]);
  const [workspaceStreak, setWorkspaceStreak] = useState<Array<'V' | 'D'>>([]);
  const [profileInTiebreakGroup, setProfileInTiebreakGroup] = useState(false);
  const [profileTiebreakGroupOrigin, setProfileTiebreakGroupOrigin] = useState<
    | 'tiebreak'
    | 'swiss_topcut'
    | 'round_robin_topcut'
    | 'round_robin_fourth_place'
    | 'round_robin_first_place'
    | 'knockout_bracket'
  >('tiebreak');
  const [profileTiebreakRows, setProfileTiebreakRows] = useState<TiebreakProfileRow[]>([]);
  const [profileTiebreakGroupRound, setProfileTiebreakGroupRound] = useState(1);
  const [eventCompetitionFormat, setEventCompetitionFormat] = useState<CompetitionFormat>('round_robin');
  /** round_robin o swiss con match_format='bo1': el oficial de la fase regular es a una
   * sola partida (1 sola píldora). Distinto de isRoundRobinTop4 (título/tratamiento visual). */
  const [isRoundRobinBo1, setIsRoundRobinBo1] = useState(false);
  /** Formato de eliminatorias del bracket real (semis/final/3er-4to de swiss_topcut o
   * round_robin_topcut): 'bo1' | 'bo3' | 'sf_bo1_f_bo3'. Decide cuántas píldoras (1 o 2)
   * muestra la fila verde de swissMataBracketSection, vía topcutWinsNeededClient. */
  const [topcutFormat, setTopcutFormat] = useState<string>('bo3');
  /** round_robin + top_size=4 (cualquier match_format): título "Fase todos contra todos". */
  const [isRoundRobinTop4, setIsRoundRobinTop4] = useState(false);
  /** Mata-mata suizo bracket: filas BO3 por fase (solo cuando aplica). */
  const [profileMataByPhase, setProfileMataByPhase] = useState<MataPhaseBuckets | null>(null);
  /** Copa (0135): cruces del jugador en la 2da oportunidad (sección aparte de la copa principal). */
  const [profileSecondByPhase, setProfileSecondByPhase] = useState<MataPhaseBuckets | null>(null);
  // Nombre de la sede del evento (para "Copa {sede}"); sin sede, "Copa" a secas.
  const [venueName, setVenueName] = useState<string | null>(null);
  const venueEventId = eventId;
  useEffect(() => {
    if (!venueEventId) return undefined;
    let cancelled = false;
    void fetchEventVenueName(venueEventId).then((n) => {
      if (!cancelled) setVenueName(n);
    });
    return () => {
      cancelled = true;
    };
  }, [venueEventId]);

  /** Participó en el desempate group_type='fourth_place' (4to puesto real de
   *  round_robin_bo1_top4, o 1er puesto de round_robin BO3 clásico — 0075), grupo aparte del principal. */
  const [profileInFourthPlaceGroup, setProfileInFourthPlaceGroup] = useState(false);
  const [profileFourthPlaceIsFirstPlace, setProfileFourthPlaceIsFirstPlace] = useState(false);
  const [profileFourthPlaceRows, setProfileFourthPlaceRows] = useState<{
    semi: OfficialH2HRow[];
    final: OfficialH2HRow[];
  }>({ semi: [], final: [] });

  const load = useCallback(async () => {
    const meRes = await supabase.auth.getUser();
    const currentUserId = meRes.data.user?.id ?? null;
    setMyUserId(currentUserId);
    setProfileInTiebreakGroup(false);
    setProfileTiebreakGroupOrigin('tiebreak');
    setProfileTiebreakRows([]);
    setProfileTiebreakGroupRound(1);
    setProfileMataByPhase(null);

    const { data: pRow, error: pErr } = await supabase
      .from('event_participants')
      .select(
        `
        id,
        user_id,
        left_event_at,
        self_evaluation,
        is_shiny,
        member_b_user_id,
        giant_name,
        users!event_participants_user_id_fkey (
          display_name,
          username,
          gender,
          custom_avatar_path,
          default_avatars (storage_path)
        )
      `
      )
      .eq('id', participantId)
      .eq('event_id', eventId)
      .maybeSingle();

    if (pErr || !pRow) {
      Alert.alert('Error', 'No se pudo cargar el jugador.');
      setLoading(false);
      return;
    }

    const { data: evRow } = await supabase
      .from('draft_events')
      .select('workspace_id, competition_format, top_size, match_format, event_type, topcut_format')
      .eq('id', eventId)
      .maybeSingle();
    const wsId = evRow?.workspace_id as string | undefined;
    const uid = pRow.user_id as string;
    setLeftEventAt((pRow as { left_event_at?: string | null }).left_event_at ?? null);
    setParticipantIsShiny(!!(pRow as { is_shiny?: boolean }).is_shiny);
    setMemberBUserId((pRow as { member_b_user_id?: string | null }).member_b_user_id ?? null);
    setGiantName((pRow as { giant_name?: string | null }).giant_name ?? null);
    setIsGiantEvent(
      ((evRow as { event_type?: string | null } | null)?.event_type ?? null) === 'two_headed_giant'
    );
    setWorkspaceStreak([]);
    setWorkspaceId(wsId ?? null);
    if (wsId) {
      const orgRes = await supabase
        .from('workspace_members')
        .select('role')
        .eq('workspace_id', wsId)
        .eq('user_id', uid)
        .maybeSingle();
      setIsWorkspaceOrganizer(!orgRes.error && orgRes.data?.role === 'organizer');
    } else {
      setIsWorkspaceOrganizer(false);
    }

    const u = relationOne(
      pRow.users as
        | { display_name: string; username: string; gender?: Gender | null }
        | { display_name: string; username: string; gender?: Gender | null }[]
        | null
    );
    setUserId(pRow.user_id as string);
    setDisplayName(u?.display_name || u?.username || 'Jugador');
    setProfileGender(u?.gender ?? null);
    setSelfEval((pRow as { self_evaluation: number | null }).self_evaluation ?? null);

    if (wsId) {
      const wsEventsRes = await supabase
        .from('draft_events')
        .select('id')
        .eq('workspace_id', wsId)
        .is('deleted_at', null)
        .is('cancelled_at', null);

      const workspaceEventIds = (wsEventsRes.data ?? []).map((row) => row.id as string);

      const wsParticipantsRes =
        workspaceEventIds.length > 0
          ? await supabase
              .from('event_participants')
              .select('id, event_id')
              .eq('user_id', uid)
              .eq('role', 'player')
              .in('event_id', workspaceEventIds)
          : { data: [], error: null };

      if (__DEV__) {
        console.log('[profile streak] workspace events:', workspaceEventIds.length);
      }

      if (__DEV__) {
        console.log('[profile streak] user participants in workspace:', (wsParticipantsRes.data ?? []).length);
      }

      if (!wsParticipantsRes.error) {
        const participantIds = (wsParticipantsRes.data ?? []).map((row: any) => row.id as string);
        if (participantIds.length > 0) {
          const wsPairingsRes = await supabase
            .from('pairings')
            .select('id, participant_a_id, participant_b_id')
            .in('event_id', workspaceEventIds)
            .or(
              `participant_a_id.in.(${participantIds.join(',')}),participant_b_id.in.(${participantIds.join(',')})`
            );

          if (__DEV__) {
            console.log('[profile streak] candidate pairings:', (wsPairingsRes.data ?? []).length);
          }

          if (!wsPairingsRes.error) {
            const pairings = wsPairingsRes.data ?? [];
            const pairingIds = pairings.map((row) => row.id as string);
            const participantSet = new Set(participantIds);
            const pairingById = new Map<string, { participant_a_id: string; participant_b_id: string }>();
            for (const row of pairings) {
              pairingById.set(row.id as string, {
                participant_a_id: row.participant_a_id as string,
                participant_b_id: row.participant_b_id as string,
              });
            }

            const wsMatchesRes =
              pairingIds.length > 0
                ? await supabase
                    .from('matches')
                    .select('pairing_id, winner_participant_id, ended_at')
                    .in('pairing_id', pairingIds)
                    .in('match_type', ['draft', 'final', 'tiebreak'])
                    .eq('status', 'completed')
                    .eq('is_walkover', false)
                    .not('winner_participant_id', 'is', null)
                    .order('ended_at', { ascending: false })
                    .limit(50)
                : { data: [], error: null };

            if (__DEV__) {
              console.log('[profile streak] filtered matches:', (wsMatchesRes.data ?? []).length);
            }

            if (!wsMatchesRes.error) {
              const filtered = (wsMatchesRes.data ?? []).filter((m) => {
                const pair = pairingById.get(String(m.pairing_id));
                if (!pair) return false;
                return participantSet.has(pair.participant_a_id) || participantSet.has(pair.participant_b_id);
              });
              const lastFive = filtered.slice(0, 5);
              const streak = lastFive.map((m) =>
                participantSet.has(String(m.winner_participant_id)) ? 'V' : 'D'
              ) as Array<'V' | 'D'>;
              setWorkspaceStreak([...streak].reverse());
              if (__DEV__) {
                console.log('[profile streak] streak matches used:', lastFive.length);
              }
            }
          }
        }
      }
    }

    const [colorsRes, playersRes, pairingsRes] = await Promise.all([
      supabase.from('participant_colors').select('color, member').eq('participant_id', participantId),
      supabase
        .from('event_participants')
        .select(
          `
          id,
          user_id,
          giant_name,
          left_event_at,
          users!event_participants_user_id_fkey (
            display_name,
            username
          )
        `
        )
        .eq('event_id', eventId)
        .eq('role', 'player'),
      supabase
        .from('pairings')
        .select(
          'id, participant_a_id, participant_b_id, official_winner_participant_id, official_draw, super_cup_winner_participant_id, revenge_cup_winner_participant_id, stage, zone_id'
        )
        .eq('event_id', eventId),
    ]);

    if (!colorsRes.error) {
      const colorRows = (colorsRes.data ?? []) as { color: string; member?: string | null }[];
      setColors(colorRows.filter((c) => c.member == null || c.member === 'a').map((c) => c.color as MtgColor));
      setMemberBColors(colorRows.filter((c) => c.member === 'b').map((c) => c.color as MtgColor));
    }

    if (playersRes.error || pairingsRes.error) {
      Alert.alert('Error', 'No se pudo cargar los datos del evento.');
      setLoading(false);
      return;
    }

    const pairings = (pairingsRes.data ?? []) as PairingRow[];
    const pairingIds = pairings.map((p) => p.id);

    const matchesRes =
      pairingIds.length > 0
        ? await supabase
            .from('matches')
            .select('id, pairing_id, match_type, status, winner_participant_id, ended_at, tiebreak_round, is_walkover')
            .in('pairing_id', pairingIds)
        : { data: [], error: null };

    if (matchesRes.error) {
      Alert.alert('Error', 'No se pudo cargar las partidas.');
      setLoading(false);
      return;
    }

    const matches = (matchesRes.data ?? []) as MatchRow[];

    const eventHasRevengeCompleted = matches.some((m) => m.match_type === 'revenge' && m.status === 'completed');
    setShowRevengeTabs(eventHasRevengeCompleted);
    if (!eventHasRevengeCompleted) {
      setTab('official');
    }

    const profilePairings = pairings.filter(
      (p) => p.participant_a_id === participantId || p.participant_b_id === participantId
    );

    // Incluye mata-mata (match_type='tiebreak') además de fase regular — mismo conjunto que ya
    // usa v_head_to_head_stats (0082) para "partidas oficiales" — y excluye walkover, que ya
    // cuenta para el resultado oficial del pairing/bracket match pero no es una partida jugada
    // de verdad.
    const officialCompletedForProfile = matches.filter((m) => {
      const pr = pairings.find((p) => p.id === m.pairing_id);
      if (!pr) return false;
      const inPairing = pr.participant_a_id === participantId || pr.participant_b_id === participantId;
      return (
        inPairing &&
        (m.match_type === 'draft' || m.match_type === 'final' || m.match_type === 'tiebreak') &&
        m.status === 'completed' &&
        !m.is_walkover
      );
    });
    setMatchesPlayed(officialCompletedForProfile.length);
    setMatchesWon(officialCompletedForProfile.filter((m) => m.winner_participant_id === participantId).length);

    // Un pairing con official_draw=true (BO2, 1-1) está tan completado como uno con ganador —
    // no debe faltar del conteo de "enfrentamientos completados".
    const ec = profilePairings.filter(
      (p) => p.official_winner_participant_id != null || p.official_draw === true
    ).length;
    const eg = profilePairings.filter((p) => p.official_winner_participant_id === participantId).length;
    setPairingsCompleted(ec);
    setPairingsWon(eg);

    const revengeCompletedForProfile = matches.filter((m) => {
      const pr = pairings.find((p) => p.id === m.pairing_id);
      if (!pr) return false;
      const inPairing = pr.participant_a_id === participantId || pr.participant_b_id === participantId;
      return inPairing && m.match_type === 'revenge' && m.status === 'completed';
    });
    setRevengePlayed(revengeCompletedForProfile.length);
    setRevengeWon(revengeCompletedForProfile.filter((m) => m.winner_participant_id === participantId).length);
    setRevengeCupsWon(
      profilePairings.filter((p) => p.revenge_cup_winner_participant_id === participantId).length
    );
    setSuperCupsWon(profilePairings.filter((p) => p.super_cup_winner_participant_id === participantId).length);

    const isGiant = evRow?.event_type === 'two_headed_giant';
    const players: EventPlayer[] = (playersRes.data ?? []).map((row: any) => {
      const uu = relationOne(row.users);
      const individualName = uu?.display_name || uu?.username || 'Jugador';
      const giantName: string | null = (row.giant_name as string | null) ?? null;
      return {
        id: row.id as string,
        userId: row.user_id as string,
        displayName: isGiant && giantName ? giantName : individualName,
        giantName,
        leftEventAt: (row.left_event_at as string | null) ?? null,
      };
    });

    const others = players.filter((p) => p.id !== participantId);

    const officialRows: OfficialH2HRow[] = others.map((opp) => {
      const pairing = findPairingBetween(pairings, participantId, opp.id);
      const pairingId = pairing?.id ?? null;
      let profileWins = 0;
      let opponentWins = 0;
      let sortTier: 0 | 1 | 2 = 2;
      let opponentIsWalkoverLoser = false;
      let selfIsWalkoverLoser = false;
      const isDraw = pairing?.official_draw === true;
      if (pairing) {
        const pm = matches.filter(
          (m) =>
            m.pairing_id === pairing.id &&
            (m.match_type === 'draft' || m.match_type === 'final') &&
            m.status === 'completed'
        );
        // Las píldoras del marcador de este pairing puntual muestran solo juego real — walkover
        // sigue contando para el resultado oficial (pairing.official_winner_participant_id) y
        // para PG/PJ/EG/EC de tabla/perfil, pero no infla el marcador visual acá.
        const pmReal = pm.filter((m) => !m.is_walkover);
        profileWins = pmReal.filter((m) => m.winner_participant_id === participantId).length;
        opponentWins = pmReal.filter((m) => m.winner_participant_id === opp.id).length;
        // Badge "Se fue": solo si HAY walkover en este pairing puntual, no por left_event_at
        // general — alguien puede haberse ido sin que este enfrentamiento en particular haya
        // sido tocado por el walkover (ej. caso G, excluido por estar linkeado a un bracket).
        opponentIsWalkoverLoser = pm.some((m) => m.is_walkover && m.winner_participant_id === participantId);
        selfIsWalkoverLoser = pm.some((m) => m.is_walkover && m.winner_participant_id === opp.id);
        if (pairing.official_winner_participant_id != null || isDraw) sortTier = 0;
        else if (pm.length > 0) sortTier = 1;
        else sortTier = 2;
      }
      return {
        opponentId: opp.id,
        opponentName: opp.displayName,
        pairingId,
        profileWins,
        opponentWins,
        sortTier,
        isDraw,
        opponentIsWalkoverLoser,
        selfIsWalkoverLoser,
      };
    });
    officialRows.sort((a, b) => {
      if (a.sortTier !== b.sortTier) return a.sortTier - b.sortTier;
      return a.opponentName.localeCompare(b.opponentName, 'es');
    });
    const rawCompetitionFormat = (evRow as { competition_format?: string | null } | null)?.competition_format;
    const rawTopSize = (evRow as { top_size?: number | null } | null)?.top_size ?? null;
    const rawMatchFormat = (evRow as { match_format?: string | null } | null)?.match_format;
    const competitionFormat = normalizeCompetitionFormat(rawCompetitionFormat);
    setEventCompetitionFormat(competitionFormat);
    // Paso 1 de la unificación (ver 0076): round_robin_bo1_top4 pasa a ser
    // competition_format='round_robin' + top_size=4. isRoundRobinTop4 (título/tratamiento
    // visual "Fase todos contra todos") es solo top_size=4. isRoundRobinBo1 (1 sola píldora /
    // oficial resuelto con 1 partida) depende únicamente de match_format='bo1' — aplica igual
    // con o sin top4, y también para swiss con match_format='bo1' (Fase 6.5: primera vez que BO1
    // existe para Suizo), son ejes independientes de competition_format/top_size.
    const isTop4 = rawCompetitionFormat === 'round_robin' && rawTopSize === 4;
    setIsRoundRobinTop4(isTop4);
    setIsRoundRobinBo1(
      (rawCompetitionFormat === 'round_robin' || rawCompetitionFormat === 'swiss' || rawCompetitionFormat === 'zones_knockout') &&
        rawMatchFormat === 'bo1'
    );
    const rawTopcutFormat = (evRow as { topcut_format?: string | null } | null)?.topcut_format;
    setTopcutFormat(
      rawTopcutFormat === 'bo1' || rawTopcutFormat === 'sf_bo1_f_bo3' || rawTopcutFormat === 'bo3'
        ? rawTopcutFormat
        : 'bo3'
    );
    // Grupos + Copa: cada cruce de la fase de grupos lleva su grupo ("Grupo A" / "Interzonal"). Sólo se listan los
    // pairings que existen (zona e interzonal); no se inventan cruces contra el resto de los jugadores.
    if (competitionFormat === 'zones_knockout') {
      const zonesRes = await supabase.from('event_zones').select('id, name').eq('event_id', eventId);
      const zoneNameById = new Map<string, string>(
        ((zonesRes.error ? [] : (zonesRes.data ?? [])) as { id: string; name: string }[]).map((z) => [z.id, z.name])
      );
      for (const row of officialRows) {
        const pr = pairings.find((p) => p.id === row.pairingId);
        row.groupLabel = pr ? pairingGroupLabel(pr.stage, pr.zone_id, zoneNameById) : null;
      }
    }
    // Copa (sólo llaves): los cruces oficiales son los de la sección de llaves; no hay lista regular.
    const officialH2hFiltered =
      competitionFormat === 'knockout'
        ? []
        : competitionFormat === 'zones_knockout'
        ? officialRows.filter((row) => !!row.groupLabel)
        : competitionFormat === 'swiss'
        ? officialRows.filter((row) => {
            if (!row.pairingId) return false;
            // Mostrar empates resueltos aunque no tengan partidas individuales jugadas.
            if (row.isDraw) return true;
            return matches.some(
              (m) =>
                m.pairing_id === row.pairingId &&
                (m.match_type === 'draft' || m.match_type === 'final') &&
                (m.status === 'completed' || m.status === 'in_progress')
            );
          })
        : officialRows;
    setOfficialH2h(officialH2hFiltered);

    const revRows: RevengeH2HRow[] = [];
    for (const opp of others) {
      const pairing = findPairingBetween(pairings, participantId, opp.id);
      if (!pairing) continue;
      const pm = matches.filter(
        (m) => m.pairing_id === pairing.id && m.match_type === 'revenge' && m.status === 'completed'
      );
      if (pm.length === 0) continue;
      const profileWins = pm.filter((m) => m.winner_participant_id === participantId).length;
      const opponentWins = pm.filter((m) => m.winner_participant_id === opp.id).length;
      const rc = pairing.revenge_cup_winner_participant_id;
      const sc = pairing.super_cup_winner_participant_id;
      revRows.push({
        opponentId: opp.id,
        opponentName: opp.displayName,
        pairingId: pairing.id,
        profileWins,
        opponentWins,
        profileHasRevengeCup: rc === participantId,
        opponentHasRevengeCup: rc === opp.id,
        profileHasSuperCup: sc === participantId,
        opponentHasSuperCup: sc === opp.id,
      });
    }
    revRows.sort((a, b) => {
      const ta = a.profileWins + a.opponentWins;
      const tb = b.profileWins + b.opponentWins;
      if (tb !== ta) return tb - ta;
      return b.profileWins - a.profileWins;
    });
    setRevengeH2h(revRows);

    // Arma los cruces del jugador por ronda a partir de las filas del bracket (copa principal o 2da oportunidad).
    const buildMataBuckets = (bmRows: BracketBmRow[]): MataPhaseBuckets => {
    const roundOf16Rows: OfficialH2HRow[] = [];
    const quarterRows: OfficialH2HRow[] = [];
    const semiRows: OfficialH2HRow[] = [];
    const finalRows: OfficialH2HRow[] = [];
    const thirdRows: OfficialH2HRow[] = [];

    for (const bm of bmRows) {
      let oppId: string | null = null;
      if (bm.participant_a_id === participantId) oppId = bm.participant_b_id;
      else if (bm.participant_b_id === participantId) oppId = bm.participant_a_id;
      else continue;
      const phase: BracketPhase | null =
        bm.bracket_phase === 'round_of_16' ||
        bm.bracket_phase === 'quarter' ||
        bm.bracket_phase === 'semi' ||
        bm.bracket_phase === 'final' ||
        bm.bracket_phase === 'third_place'
          ? bm.bracket_phase
          : null;
      if (!phase) continue;

      // Marcador parcial: matches tiebreak del pairing del bracket match, alineando las
      // victorias a los participantes del bracket match — walkover no infla el marcador
      // (mismo criterio que profileWins/opponentWins de fase regular más arriba), pero sí
      // determina el badge "Se fue" de quien perdió por abandono.
      let profileWins = 0;
      let opponentWins = 0;
      let opponentIsWalkoverLoser = false;
      let selfIsWalkoverLoser = false;
      if (bm.pairing_id) {
        for (const m of matches) {
          if (m.match_type !== 'tiebreak' || m.status !== 'completed' || !m.winner_participant_id) continue;
          if (m.pairing_id !== bm.pairing_id) continue;
          const w = String(m.winner_participant_id);
          if (m.is_walkover) {
            if (w === participantId) opponentIsWalkoverLoser = true;
            else if (w === oppId) selfIsWalkoverLoser = true;
            continue;
          }
          if (w === participantId) profileWins += 1;
          else if (w === oppId) opponentWins += 1;
        }
      }
      const oppPlayer = players.find((p) => p.id === oppId);
      const row: OfficialH2HRow = {
        opponentId: oppId,
        opponentName: oppPlayer?.displayName ?? 'Jugador',
        pairingId: bm.pairing_id,
        profileWins,
        opponentWins,
        sortTier: 0,
        isDraw: false,
        bracketMatchId: bm.id,
        opponentIsWalkoverLoser,
        selfIsWalkoverLoser,
      };
      (phase === 'round_of_16'
        ? roundOf16Rows
        : phase === 'quarter'
          ? quarterRows
          : phase === 'semi'
            ? semiRows
            : phase === 'final'
              ? finalRows
              : thirdRows
      ).push(row);
    }
    return {
      roundOf16: roundOf16Rows,
      quarter: quarterRows,
      semi: semiRows,
      final: finalRows,
      third: thirdRows,
    };
    };

    // 2da oportunidad (0135): sus cruces del jugador, en sección aparte de la copa principal.
    let secondBuckets: MataPhaseBuckets | null = null;
    // Copa sola y Grupos + Copa (hoy sin llaves en este formato, listo para el pasaje a la Copa): Consuelo aparte.
    if (competitionFormat === 'knockout' || competitionFormat === 'zones_knockout') {
      const secRes = await supabase
        .from('event_tiebreak_groups')
        .select('id')
        .eq('event_id', eventId)
        .eq('group_origin', 'knockout_second_chance')
        .in('status', ['active', 'resolved', 'failed'])
        .limit(1)
        .maybeSingle();
      if (!secRes.error && secRes.data?.id) {
        const secBm = await supabase
          .from('event_tiebreak_bracket_matches')
          .select('id, bracket_phase, pairing_id, participant_a_id, participant_b_id, winner_participant_id')
          .eq('group_id', secRes.data.id);
        const secRows = (secBm.data ?? []) as BracketBmRow[];
        if (secRows.some((bm) => bm.participant_a_id === participantId || bm.participant_b_id === participantId)) {
          secondBuckets = buildMataBuckets(secRows);
        }
      }
    }
    setProfileSecondByPhase(secondBuckets);

    // Copa: los pairings nunca tienen official_winner_participant_id (el ganador de cada cruce vive en el cuadro:
    // event_tiebreak_bracket_matches), así que el conteo por pairing daba 0 para todos. Se cuentan los cruces
    // resueltos de AMBAS copas; las venganzas no entran (no son cruces del cuadro).
    // Copa sola: los pairings no tienen resultado oficial, todo sale del cuadro. Grupos + Copa: se SUMA al resultado oficial de
    // la fase de grupos (zona e interzonal) cada serie resuelta de las llaves (Copa y Consuelo); la serie sale de
    // event_tiebreak_bracket_matches, no de official_* del pairing, así que un par que se cruza en grupo y en copa cuenta dos veces
    // (una por fase) sin pisarse. Un walkover por abandono cuenta como ganado para quien se queda (en cada fase).
    if (competitionFormat === 'knockout' || competitionFormat === 'zones_knockout') {
      const cupGroupsRes = await supabase
        .from('event_tiebreak_groups')
        .select('id')
        .eq('event_id', eventId)
        .in('group_origin', ['knockout_bracket', 'knockout_second_chance'])
        .in('status', ['active', 'resolved', 'failed']);
      const cupGroupIds = ((cupGroupsRes.data ?? []) as { id: string }[]).map((g) => g.id);
      let cupRows: ProfileBracketMatch[] = [];
      if (cupGroupIds.length > 0) {
        const cupBmRes = await supabase
          .from('event_tiebreak_bracket_matches')
          .select('participant_a_id, participant_b_id, winner_participant_id')
          .in('group_id', cupGroupIds);
        cupRows = (cupBmRes.data ?? []) as ProfileBracketMatch[];
      }
      const total = countProfileSeries({
        participantId,
        competitionFormat,
        pairings: profilePairings as ProfileGroupPairing[],
        bracketMatches: cupRows,
      });
      setPairingsCompleted(total.completed);
      setPairingsWon(total.won);
    }

    // Grupo "principal" (fase mata-mata suiza/real de top4, o desempate clásico viejo tipo
    // 'tiebreak'): excluye explícitamente group_type='fourth_place' — ese se procesa aparte más
    // abajo, con su propia query, para que no lo tape un grupo más nuevo (el bracket real de
    // top4, creado recién cuando el desempate por el 4to puesto se resuelve) ni quede tapado por
    // él. Cubre tanto 'round_robin_fourth_place' como 'round_robin_first_place' (0075).
    const tgRes = await supabase
      .from('event_tiebreak_groups')
      .select('id, round_number, group_origin, group_type')
      .eq('event_id', eventId)
      .neq('group_type', 'fourth_place')
      // Copa (0135): este grupo es el de la copa principal; la 2da oportunidad se arma aparte más abajo.
      .neq('group_origin', 'knockout_second_chance')
      .in('status', ['active', 'resolved', 'failed'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!tgRes.error && tgRes.data?.id) {
      const tgRound = (tgRes.data as { round_number?: number }).round_number ?? 1;
      const tgOrigin = (tgRes.data as { group_origin?: string | null }).group_origin;
      const tgType = (tgRes.data as { group_type?: string | null }).group_type ?? '';
      const pairingById = new Map(pairings.map((p) => [p.id, p]));
      // Fuente de verdad de membresía y de los cruces para 'bracket' (fase mata-mata suiza o
      // bracket real de top4): event_tiebreak_bracket_matches.
      const isBracketSourced =
        (tgOrigin === 'swiss_topcut' || tgOrigin === 'round_robin_topcut' || tgOrigin === KNOCKOUT_BRACKET_ORIGIN) &&
        tgType === 'bracket';

      if (isBracketSourced) {
        const bmRes = await supabase
          .from('event_tiebreak_bracket_matches')
          .select('id, bracket_phase, pairing_id, participant_a_id, participant_b_id, winner_participant_id')
          .eq('group_id', tgRes.data.id);
        const bmRows = (bmRes.data ?? []) as BracketBmRow[];
        const isMember = bmRows.some(
          (bm) => bm.participant_a_id === participantId || bm.participant_b_id === participantId
        );

        if (isMember) {
          setProfileInTiebreakGroup(true);
          setProfileTiebreakGroupOrigin(
            tgOrigin === 'swiss_topcut'
              ? 'swiss_topcut'
              : tgOrigin === 'round_robin_topcut'
                ? 'round_robin_topcut'
                : tgOrigin === KNOCKOUT_BRACKET_ORIGIN
                  ? 'knockout_bracket'
                  : 'tiebreak'
          );
          setProfileTiebreakGroupRound(tgRound);

          // Fuente de verdad de la fase mata-mata: event_tiebreak_bracket_matches.
          // El rival, la fase y el resultado salen del bracket match, NO del pairing
          // (que en swiss BO2 [match_format='bo2'] puede estar compartido con la ronda suiza y apuntar a
          // otro jugador). El pairing solo se usa para contar el marcador parcial.
          setProfileMataByPhase(buildMataBuckets(bmRows));
          setProfileTiebreakRows([]);
        }
      } else {
        const gpRes = await supabase
          .from('event_tiebreak_group_participants')
          .select('participant_id, user_id')
          .eq('group_id', tgRes.data.id);
        if (!gpRes.error && gpRes.data) {
          const gList = gpRes.data as { participant_id: string; user_id: string }[];
          const gPidSet = new Set(gList.map((r) => r.participant_id));
          const uidByPid = new Map(gList.map((r) => [r.participant_id, r.user_id]));
          if (gPidSet.has(participantId)) {
            setProfileInTiebreakGroup(true);
            setProfileTiebreakGroupOrigin(
              tgOrigin === 'swiss_topcut'
                ? 'swiss_topcut'
                : tgOrigin === 'round_robin_topcut'
                  ? 'round_robin_topcut'
                  : 'tiebreak'
            );
            setProfileTiebreakGroupRound(tgRound);
            setProfileMataByPhase(null);
            const tbRows: TiebreakProfileRow[] = [];
            for (const m of matches) {
              if (m.match_type !== 'tiebreak' || m.status !== 'completed' || !m.winner_participant_id) continue;
              const pr = pairingById.get(m.pairing_id);
              if (!pr) continue;
              if (!gPidSet.has(pr.participant_a_id) || !gPidSet.has(pr.participant_b_id)) continue;
              let oppId: string | null = null;
              if (pr.participant_a_id === participantId) oppId = pr.participant_b_id;
              else if (pr.participant_b_id === participantId) oppId = pr.participant_a_id;
              else continue;
              const oppPlayer = players.find((p) => p.id === oppId);
              const winPid = String(m.winner_participant_id);
              const winnerPlayer = players.find((p) => p.id === winPid);
              const profileWon = winPid === participantId;
              tbRows.push({
                matchId: m.id,
                pairingId: pr.id,
                opponentParticipantId: oppId,
                opponentUserId: oppPlayer?.userId ?? uidByPid.get(oppId) ?? '',
                opponentName: oppPlayer?.displayName ?? 'Jugador',
                profileGames: profileWon ? 1 : 0,
                opponentGames: profileWon ? 0 : 1,
                winnerName: winnerPlayer?.displayName ?? 'Jugador',
                endedAt: m.ended_at,
                tiebreakRound: m.tiebreak_round != null ? Number(m.tiebreak_round) : 1,
              });
            }
            tbRows.sort((a, b) => {
              const ta = a.endedAt ? new Date(a.endedAt).getTime() : 0;
              const tb = b.endedAt ? new Date(b.endedAt).getTime() : 0;
              return ta - tb;
            });
            const merged = new Map<string, TiebreakProfileRow>();
            for (const row of tbRows) {
              const prev = merged.get(row.pairingId);
              if (!prev) merged.set(row.pairingId, { ...row });
              else {
                merged.set(row.pairingId, {
                  ...row,
                  profileGames: prev.profileGames + row.profileGames,
                  opponentGames: prev.opponentGames + row.opponentGames,
                });
              }
            }
            setProfileTiebreakRows(Array.from(merged.values()));
          }
        }
      }
    }

    // Desempate group_type='fourth_place' (4to puesto real de round_robin_bo1_top4, o 1er
    // puesto de round_robin BO3 clásico — 0075): query propia e independiente de la de arriba.
    // No puede vivir en tgRes (limit 1, la tapa un grupo 'bracket' más nuevo apenas se resuelve
    // el desempate de 4to puesto) — este grupo debe seguir mostrándose como historial aunque ya
    // no sea "el" grupo más reciente del evento. A lo sumo hay uno de estos por evento.
    const fpGroupRes = await supabase
      .from('event_tiebreak_groups')
      .select('id, group_origin')
      .eq('event_id', eventId)
      .eq('group_type', 'fourth_place')
      .maybeSingle();

    if (!fpGroupRes.error && fpGroupRes.data?.id) {
      setProfileFourthPlaceIsFirstPlace(
        (fpGroupRes.data as { group_origin?: string | null }).group_origin === 'round_robin_first_place'
      );
      const fpBmRes = await supabase
        .from('event_tiebreak_bracket_matches')
        .select('id, bracket_phase, pairing_id, participant_a_id, participant_b_id, winner_participant_id')
        .eq('group_id', fpGroupRes.data.id)
        // 0174: los cruces que "Dar por concluido" resolvió por siembra no se jugaron.
        .eq('is_simulated', false);
      const fpBmRows = (fpBmRes.data ?? []) as BracketBmRow[];
      const isFpMember = fpBmRows.some(
        (bm) => bm.participant_a_id === participantId || bm.participant_b_id === participantId
      );

      if (isFpMember) {
        setProfileInFourthPlaceGroup(true);
        const semiRows: OfficialH2HRow[] = [];
        const finalRows: OfficialH2HRow[] = [];
        for (const bm of fpBmRows) {
          let oppId: string | null = null;
          if (bm.participant_a_id === participantId) oppId = bm.participant_b_id;
          else if (bm.participant_b_id === participantId) oppId = bm.participant_a_id;
          else continue;
          const phase = bm.bracket_phase === 'semi' || bm.bracket_phase === 'final' ? bm.bracket_phase : null;
          if (!phase) continue;

          // Mismo criterio que el bracket real de arriba: walkover no infla el marcador, pero
          // determina el badge "Se fue".
          let profileWins = 0;
          let opponentWins = 0;
          let opponentIsWalkoverLoser = false;
          let selfIsWalkoverLoser = false;
          if (bm.pairing_id) {
            for (const m of matches) {
              if (m.match_type !== 'tiebreak' || m.status !== 'completed' || !m.winner_participant_id) continue;
              if (m.pairing_id !== bm.pairing_id) continue;
              const w = String(m.winner_participant_id);
              if (m.is_walkover) {
                if (w === participantId) opponentIsWalkoverLoser = true;
                else if (w === oppId) selfIsWalkoverLoser = true;
                continue;
              }
              if (w === participantId) profileWins += 1;
              else if (w === oppId) opponentWins += 1;
            }
          }
          const oppPlayer = players.find((p) => p.id === oppId);
          const row: OfficialH2HRow = {
            opponentId: oppId,
            opponentName: oppPlayer?.displayName ?? 'Jugador',
            pairingId: bm.pairing_id,
            profileWins,
            opponentWins,
            sortTier: 0,
            isDraw: false,
            bracketMatchId: bm.id,
            opponentIsWalkoverLoser,
            selfIsWalkoverLoser,
          };
          (phase === 'semi' ? semiRows : finalRows).push(row);
        }
        setProfileFourthPlaceRows({ semi: semiRows, final: finalRows });
      } else {
        setProfileInFourthPlaceGroup(false);
        setProfileFourthPlaceRows({ semi: [], final: [] });
      }
    } else {
      setProfileInFourthPlaceGroup(false);
      setProfileFourthPlaceIsFirstPlace(false);
      setProfileFourthPlaceRows({ semi: [], final: [] });
    }

    setLoading(false);
  }, [eventId, participantId]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load();
    }, [load])
  );

  const isSelf =
    !!myUserId &&
    (myUserId === userId || (isGiantEvent && myUserId === memberBUserId));
  const leftWord = genderedWord(profileGender, 'left');
  const markAsLeftLabel = `Marcar como ${leftWord}`;

  const markAsLeft = async (isSelfAction: boolean) => {
    if (!myUserId) return;
    const actorName = displayName || 'este jugador';

    // Bloqueo transversal: no se puede marcar como ido con una partida in_progress — el walkover
    // solo resuelve pairings pendientes SIN partida en curso (ver 0082); dejar avanzar acá
    // dejaría una partida en vivo huérfana conviviendo con un pairing ya resuelto por abandono.
    const ownPairingsRes = await supabase
      .from('pairings')
      .select('id')
      .eq('event_id', eventId)
      .or(`participant_a_id.eq.${participantId},participant_b_id.eq.${participantId}`);
    if (ownPairingsRes.error) {
      Alert.alert('Error', ownPairingsRes.error.message ?? 'No se pudo verificar el estado de las partidas.');
      return;
    }
    const ownPairingIds = (ownPairingsRes.data ?? []).map((row: { id: string }) => row.id);
    if (ownPairingIds.length > 0) {
      const inProgressRes = await supabase
        .from('matches')
        .select('id')
        .in('pairing_id', ownPairingIds)
        .eq('status', 'in_progress')
        .limit(1)
        .maybeSingle();
      if (inProgressRes.error) {
        Alert.alert('Error', inProgressRes.error.message ?? 'No se pudo verificar el estado de las partidas.');
        return;
      }
      if (inProgressRes.data) {
        Alert.alert(
          `No se puede marcar como ${leftWord}`,
          isSelfAction
            ? `No podés marcarte como ${leftWord}: tenés una partida en curso. Terminala primero.`
            : `No se puede marcar a ${actorName} como ${leftWord}: tiene una partida en curso. Termínenla primero.`
        );
        return;
      }
    }

    const isKnockout = eventCompetitionFormat === 'knockout';
    const confirmation = isKnockout
      ? isSelfAction
        ? `Si te marcás como ${leftWord}, tu rival avanza por walkover y no se puede revertir en una Copa. ¿Confirmás?`
        : `Vas a marcar a ${actorName} como ${leftWord} del evento. Su rival avanza por walkover y no se puede revertir en una Copa. ¿Confirmás?`
      : isSelfAction
        ? `Si te marcás como ${leftWord}, no vas a poder revertirlo vos mismo (solo el organizer puede). Tus enfrentamientos pendientes dejan de trabar el cierre del torneo. ¿Confirmás?`
        : `Vas a marcar a ${actorName} como ${leftWord} del evento. Sus enfrentamientos pendientes dejan de trabar el cierre del torneo. ¿Confirmás?`;
    Alert.alert(isSelfAction ? 'Me estoy yendo' : markAsLeftLabel, confirmation, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Confirmar',
        onPress: async () => {
          const { error } = await supabase
            .from('event_participants')
            .update({ left_event_at: new Date().toISOString(), left_event_by: myUserId })
            .eq('id', participantId);
          if (error) {
            Alert.alert('Error', error.message ?? `No se pudo marcar como ${leftWord}.`);
            return;
          }
          // Copa (sólo llaves): un único RPC de servidor resuelve todo el walkover de las llaves.
          // Va ANTES de apply_walkover_for_participant, que trata como "fase regular" cualquier
          // pairing sin resolver y le daría walkovers a cruces de llaves.
          if (isKnockout) {
            const knockoutRes = await supabase.rpc('apply_knockout_walkover', {
              p_participant_id: participantId,
            });
            if (knockoutRes.error) {
              Alert.alert('Error', knockoutRes.error.message ?? 'No se pudo resolver la salida en el mata-mata.');
              return;
            }
            await load();
            return;
          }
          // Resuelve por abandono los pairings de fase regular todavía pendientes de esta
          // persona (walkover) ANTES de recalcular el campeón, para que
          // compute_event_champion ya vea esos pairings resueltos, no bloqueados.
          const walkoverRes = await supabase.rpc('apply_walkover_for_participant', {
            p_participant_id: participantId,
          });
          if (walkoverRes.error) {
            Alert.alert('Error', walkoverRes.error.message ?? 'No se pudieron resolver los enfrentamientos pendientes.');
            return;
          }
          // Grupos + Copa: además de la fase de grupos, resuelve los cruces pendientes de las llaves (Copa y Consuelo), si ya
          // existen (apply_knockout_walkover, 0139). Antes del cierre de la fase no hay llaves y no hace nada.
          if (eventCompetitionFormat === 'zones_knockout') {
            const cupsRes = await supabase.rpc('apply_knockout_walkover', { p_participant_id: participantId });
            if (cupsRes.error) {
              Alert.alert('Error', cupsRes.error.message ?? 'No se pudo resolver la salida en el mata-mata.');
              return;
            }
          }

          // Fase 3 — ventana de recálculo del desempate de 1er puesto (round_robin BO3 clásico,
          // group_origin='round_robin_first_place'). Si esta persona integra un grupo activo de
          // ese tipo: ninguna pierna arrancó todavía → se recalcula el grupo en disputa desde
          // cero, sin ella (1 solo restante = campeón directo; 2+ = se recrea el desempate). Ya
          // arrancó alguna pierna → solo walkover puntual de sus piernas pendientes, nunca un
          // recálculo — misma regla para cualquier fase/instancia futura (semis, final, 4to
          // puesto), no es específica de este group_origin.
          const firstPlaceGroupRes = await supabase
            .from('event_tiebreak_groups')
            .select('id')
            .eq('event_id', eventId)
            .eq('group_type', 'fourth_place')
            .eq('group_origin', 'round_robin_first_place')
            .eq('status', 'active')
            .maybeSingle();
          if (firstPlaceGroupRes.error) {
            Alert.alert('Error', firstPlaceGroupRes.error.message ?? 'No se pudo verificar el desempate.');
            return;
          }
          const firstPlaceGroupId = firstPlaceGroupRes.data?.id ?? null;
          if (firstPlaceGroupId) {
            const membershipRes = await supabase
              .from('event_tiebreak_group_participants')
              .select('participant_id')
              .eq('group_id', firstPlaceGroupId)
              .eq('participant_id', participantId)
              .maybeSingle();
            if (membershipRes.error) {
              Alert.alert('Error', membershipRes.error.message ?? 'No se pudo verificar el desempate.');
              return;
            }
            if (membershipRes.data) {
              const bmRes = await supabase
                .from('event_tiebreak_bracket_matches')
                .select('pairing_id')
                .eq('group_id', firstPlaceGroupId);
              if (bmRes.error) {
                Alert.alert('Error', bmRes.error.message ?? 'No se pudo verificar el desempate.');
                return;
              }
              const legPairingIds = (bmRes.data ?? [])
                .map((row: { pairing_id: string | null }) => row.pairing_id)
                .filter((pid): pid is string => pid != null);
              let anyLegStarted = false;
              if (legPairingIds.length > 0) {
                const startedRes = await supabase
                  .from('matches')
                  .select('id')
                  .in('pairing_id', legPairingIds)
                  .eq('match_type', 'tiebreak')
                  .in('status', ['in_progress', 'completed'])
                  .limit(1)
                  .maybeSingle();
                if (startedRes.error) {
                  Alert.alert('Error', startedRes.error.message ?? 'No se pudo verificar el desempate.');
                  return;
                }
                anyLegStarted = !!startedRes.data;
              }

              if (anyLegStarted) {
                const legWalkoverRes = await supabase.rpc('apply_walkover_for_tiebreak_leg', {
                  p_participant_id: participantId,
                });
                if (legWalkoverRes.error) {
                  Alert.alert('Error', legWalkoverRes.error.message ?? 'No se pudo resolver el desempate por abandono.');
                  return;
                }
              } else {
                // Cierra el grupo viejo (status='resolved') en vez de borrarlo — preserva la
                // evidencia de que hubo una disputa real para el resaltado de StandingsScreen.
                const closeRes = await supabase.rpc('close_active_round_robin_first_place_group', {
                  p_event_id: eventId,
                });
                if (closeRes.error) {
                  Alert.alert('Error', closeRes.error.message ?? 'No se pudo recalcular el desempate.');
                  return;
                }
                if (closeRes.data === true) {
                  const [eventRowRes, playersRes] = await Promise.all([
                    supabase.from('draft_events').select('match_format').eq('id', eventId).maybeSingle(),
                    supabase
                      .from('event_participants')
                      .select('id, left_event_at')
                      .eq('event_id', eventId)
                      .eq('role', 'player'),
                  ]);
                  const isBo2 =
                    (eventRowRes.data as { match_format?: string | null } | null)?.match_format === 'bo2';
                  const recalcParticipants = (playersRes.data ?? []) as {
                    id: string;
                    left_event_at: string | null;
                  }[];
                  const outcome = await computeAndCreateFirstPlaceTiebreakGroup(
                    eventId,
                    isBo2,
                    recalcParticipants
                  );
                  if (outcome.kind === 'error') {
                    Alert.alert('Error', outcome.message);
                    return;
                  }
                } else {
                  // Alguna pierna arrancó justo entre el chequeo y el borrado (carrera) — cae a
                  // walkover puntual como fallback seguro, nunca a recalcular sobre un grupo que
                  // ya tiene actividad real.
                  const legWalkoverRes = await supabase.rpc('apply_walkover_for_tiebreak_leg', {
                    p_participant_id: participantId,
                  });
                  if (legWalkoverRes.error) {
                    Alert.alert('Error', legWalkoverRes.error.message ?? 'No se pudo resolver el desempate por abandono.');
                    return;
                  }
                }
              }
            }
          }

          // Fase 4 — mismo principio que la Fase 3 de arriba, aplicado al bracket REAL de top4
          // de round_robin_bo1_top4 (group_type='bracket', group_origin='round_robin_topcut',
          // 0089): ninguna semi arrancó todavía → recalcular el top4 completo (el siguiente en
          // mérito general sube a la seed vacante, cascada automática de
          // computeFinalStandingsWithTiebreakSplit — confirmado A2/B). Alguna semi ya tiene
          // actividad → walkover puntual de la fila pendiente vinculada a esta persona, sin
          // importar si ESA fila tuvo actividad propia (mismo criterio ya validado en 0088).
          const topcutGroupRes = await supabase
            .from('event_tiebreak_groups')
            .select('id')
            .eq('event_id', eventId)
            .eq('group_type', 'bracket')
            .eq('group_origin', 'round_robin_topcut')
            .eq('status', 'active')
            .maybeSingle();
          if (topcutGroupRes.error) {
            Alert.alert('Error', topcutGroupRes.error.message ?? 'No se pudo verificar el bracket de top4.');
            return;
          }
          const topcutGroupId = topcutGroupRes.data?.id ?? null;
          if (topcutGroupId) {
            const topcutMembershipRes = await supabase
              .from('event_tiebreak_group_participants')
              .select('participant_id')
              .eq('group_id', topcutGroupId)
              .eq('participant_id', participantId)
              .maybeSingle();
            if (topcutMembershipRes.error) {
              Alert.alert('Error', topcutMembershipRes.error.message ?? 'No se pudo verificar el bracket de top4.');
              return;
            }
            if (topcutMembershipRes.data) {
              const topcutBmRes = await supabase
                .from('event_tiebreak_bracket_matches')
                .select('pairing_id')
                .eq('group_id', topcutGroupId);
              if (topcutBmRes.error) {
                Alert.alert('Error', topcutBmRes.error.message ?? 'No se pudo verificar el bracket de top4.');
                return;
              }
              const topcutLegPairingIds = (topcutBmRes.data ?? [])
                .map((row: { pairing_id: string | null }) => row.pairing_id)
                .filter((pid): pid is string => pid != null);
              let anyTopcutLegStarted = false;
              if (topcutLegPairingIds.length > 0) {
                const startedRes = await supabase
                  .from('matches')
                  .select('id')
                  .in('pairing_id', topcutLegPairingIds)
                  .eq('match_type', 'tiebreak')
                  .in('status', ['in_progress', 'completed'])
                  .limit(1)
                  .maybeSingle();
                if (startedRes.error) {
                  Alert.alert('Error', startedRes.error.message ?? 'No se pudo verificar el bracket de top4.');
                  return;
                }
                anyTopcutLegStarted = !!startedRes.data;
              }

              if (anyTopcutLegStarted) {
                const legWalkoverRes = await supabase.rpc('apply_walkover_for_topcut_bracket_leg', {
                  p_participant_id: participantId,
                  p_group_origin: 'round_robin_topcut',
                });
                if (legWalkoverRes.error) {
                  Alert.alert('Error', legWalkoverRes.error.message ?? 'No se pudo resolver el bracket por abandono.');
                  return;
                }
              } else {
                const closeRes = await supabase.rpc('close_active_topcut_bracket_group', {
                  p_event_id: eventId,
                  p_group_origin: 'round_robin_topcut',
                });
                if (closeRes.error) {
                  Alert.alert('Error', closeRes.error.message ?? 'No se pudo recalcular el top4.');
                  return;
                }
                if (closeRes.data === true) {
                  const [eventRowRes, playersRes] = await Promise.all([
                    supabase.from('draft_events').select('match_format').eq('id', eventId).maybeSingle(),
                    supabase
                      .from('event_participants')
                      .select('id, left_event_at')
                      .eq('event_id', eventId)
                      .eq('role', 'player'),
                  ]);
                  const isBo2 =
                    (eventRowRes.data as { match_format?: string | null } | null)?.match_format === 'bo2';
                  const recalcParticipants = (playersRes.data ?? []) as {
                    id: string;
                    left_event_at: string | null;
                  }[];
                  const outcome = await computeAndCreateTop4Bracket(eventId, isBo2, recalcParticipants);
                  if (outcome.kind === 'error') {
                    Alert.alert('Error', outcome.message);
                    return;
                  }
                } else {
                  // Alguna semi arrancó justo entre el chequeo y el cierre (carrera) — cae a
                  // walkover puntual como fallback seguro, nunca a recalcular sobre un bracket
                  // que ya tiene actividad real.
                  const legWalkoverRes = await supabase.rpc('apply_walkover_for_topcut_bracket_leg', {
                    p_participant_id: participantId,
                    p_group_origin: 'round_robin_topcut',
                  });
                  if (legWalkoverRes.error) {
                    Alert.alert('Error', legWalkoverRes.error.message ?? 'No se pudo resolver el bracket por abandono.');
                    return;
                  }
                }
              }
            }
          }

          // Fase 6.8 — mismo principio que la Fase 4 de arriba (round_robin), aplicado al
          // bracket real de topcut de Suizo (group_type='bracket', group_origin='swiss_topcut',
          // 6.6/6.8): ninguna semi arrancó todavía → recalcular el top4 completo —
          // computeAndCreateSwissTop4Bracket ya lee swiss_points/omw/gw/ogw persistidas
          // (hechos históricos propios de cada jugador, no afectados por la salida de un
          // tercero) y ya excluye left_event_at, así que el corrimiento al siguiente en mérito
          // es automático, sin parámetros extra (a diferencia de round_robin, Suizo no tiene
          // equivalente a la Fase 5 — el corte se resuelve matemáticamente, sin disputa en vivo,
          // así que no hace falta ningún minDisputeSize). Alguna semi ya tiene actividad →
          // walkover puntual de la fila pendiente vinculada a esta persona (mismas funciones
          // generalizadas de arriba, con group_origin='swiss_topcut').
          const swissTopcutGroupRes = await supabase
            .from('event_tiebreak_groups')
            .select('id')
            .eq('event_id', eventId)
            .eq('group_type', 'bracket')
            .eq('group_origin', 'swiss_topcut')
            .eq('status', 'active')
            .maybeSingle();
          if (swissTopcutGroupRes.error) {
            Alert.alert('Error', swissTopcutGroupRes.error.message ?? 'No se pudo verificar el bracket de top4.');
            return;
          }
          const swissTopcutGroupId = swissTopcutGroupRes.data?.id ?? null;
          if (swissTopcutGroupId) {
            const swissTopcutMembershipRes = await supabase
              .from('event_tiebreak_group_participants')
              .select('participant_id')
              .eq('group_id', swissTopcutGroupId)
              .eq('participant_id', participantId)
              .maybeSingle();
            if (swissTopcutMembershipRes.error) {
              Alert.alert('Error', swissTopcutMembershipRes.error.message ?? 'No se pudo verificar el bracket de top4.');
              return;
            }
            if (swissTopcutMembershipRes.data) {
              const swissTopcutBmRes = await supabase
                .from('event_tiebreak_bracket_matches')
                .select('pairing_id')
                .eq('group_id', swissTopcutGroupId);
              if (swissTopcutBmRes.error) {
                Alert.alert('Error', swissTopcutBmRes.error.message ?? 'No se pudo verificar el bracket de top4.');
                return;
              }
              const swissTopcutLegPairingIds = (swissTopcutBmRes.data ?? [])
                .map((row: { pairing_id: string | null }) => row.pairing_id)
                .filter((pid): pid is string => pid != null);
              let anySwissTopcutLegStarted = false;
              if (swissTopcutLegPairingIds.length > 0) {
                const startedRes = await supabase
                  .from('matches')
                  .select('id')
                  .in('pairing_id', swissTopcutLegPairingIds)
                  .eq('match_type', 'tiebreak')
                  .in('status', ['in_progress', 'completed'])
                  .limit(1)
                  .maybeSingle();
                if (startedRes.error) {
                  Alert.alert('Error', startedRes.error.message ?? 'No se pudo verificar el bracket de top4.');
                  return;
                }
                anySwissTopcutLegStarted = !!startedRes.data;
              }

              if (anySwissTopcutLegStarted) {
                const legWalkoverRes = await supabase.rpc('apply_walkover_for_topcut_bracket_leg', {
                  p_participant_id: participantId,
                  p_group_origin: 'swiss_topcut',
                });
                if (legWalkoverRes.error) {
                  Alert.alert('Error', legWalkoverRes.error.message ?? 'No se pudo resolver el bracket por abandono.');
                  return;
                }
              } else {
                const closeRes = await supabase.rpc('close_active_topcut_bracket_group', {
                  p_event_id: eventId,
                  p_group_origin: 'swiss_topcut',
                });
                if (closeRes.error) {
                  Alert.alert('Error', closeRes.error.message ?? 'No se pudo recalcular el top4.');
                  return;
                }
                if (closeRes.data === true) {
                  const outcome = await computeAndCreateSwissTop4Bracket(eventId);
                  if (outcome.kind === 'error') {
                    Alert.alert('Error', outcome.message);
                    return;
                  }
                } else {
                  // Alguna semi arrancó justo entre el chequeo y el cierre (carrera) — cae a
                  // walkover puntual como fallback seguro, nunca a recalcular sobre un bracket
                  // que ya tiene actividad real.
                  const legWalkoverRes = await supabase.rpc('apply_walkover_for_topcut_bracket_leg', {
                    p_participant_id: participantId,
                    p_group_origin: 'swiss_topcut',
                  });
                  if (legWalkoverRes.error) {
                    Alert.alert('Error', legWalkoverRes.error.message ?? 'No se pudo resolver el bracket por abandono.');
                    return;
                  }
                }
              }
            }
          }

          // Fase 5 — mismo principio que las anteriores, aplicado a la disputa por el último
          // cupo del top4 (group_type='fourth_place', group_origin='round_robin_fourth_place',
          // 0071/0072/0091). A diferencia de las ramas de arriba, la membership NO puede
          // chequearse contra event_tiebreak_group_participants (esa tabla también tiene al
          // top3 YA resuelto, que no está en disputa) — se usa pending_bracket_matches, el
          // jsonb con TODOS los participantIds concretos en disputa (mismo criterio que ya usa
          // StandingsScreen para "quién disputa").
          const fourthPlaceGroupRes = await supabase
            .from('event_tiebreak_groups')
            .select('id, pending_bracket_matches')
            .eq('event_id', eventId)
            .eq('group_type', 'fourth_place')
            .eq('group_origin', 'round_robin_fourth_place')
            .eq('status', 'active')
            .maybeSingle();
          if (fourthPlaceGroupRes.error) {
            Alert.alert(
              'Error',
              fourthPlaceGroupRes.error.message ?? 'No se pudo verificar la disputa por el 4to puesto.'
            );
            return;
          }
          const fourthPlaceGroupId = fourthPlaceGroupRes.data?.id ?? null;
          if (fourthPlaceGroupId) {
            const pending = (fourthPlaceGroupRes.data?.pending_bracket_matches ?? null) as
              | { a?: { participantId?: string }; b?: { participantId?: string } }[]
              | null;
            const disputedIds = new Set<string>();
            for (const m of pending ?? []) {
              if (m.a?.participantId) disputedIds.add(m.a.participantId);
              if (m.b?.participantId) disputedIds.add(m.b.participantId);
            }
            if (disputedIds.has(participantId)) {
              const fourthPlaceBmRes = await supabase
                .from('event_tiebreak_bracket_matches')
                .select('pairing_id')
                .eq('group_id', fourthPlaceGroupId);
              if (fourthPlaceBmRes.error) {
                Alert.alert(
                  'Error',
                  fourthPlaceBmRes.error.message ?? 'No se pudo verificar la disputa por el 4to puesto.'
                );
                return;
              }
              const fourthPlaceLegPairingIds = (fourthPlaceBmRes.data ?? [])
                .map((row: { pairing_id: string | null }) => row.pairing_id)
                .filter((pid): pid is string => pid != null);
              let anyFourthPlaceLegStarted = false;
              if (fourthPlaceLegPairingIds.length > 0) {
                const startedRes = await supabase
                  .from('matches')
                  .select('id')
                  .in('pairing_id', fourthPlaceLegPairingIds)
                  .eq('match_type', 'tiebreak')
                  .in('status', ['in_progress', 'completed'])
                  .limit(1)
                  .maybeSingle();
                if (startedRes.error) {
                  Alert.alert(
                    'Error',
                    startedRes.error.message ?? 'No se pudo verificar la disputa por el 4to puesto.'
                  );
                  return;
                }
                anyFourthPlaceLegStarted = !!startedRes.data;
              }

              if (anyFourthPlaceLegStarted) {
                const legWalkoverRes = await supabase.rpc('apply_walkover_for_tiebreak_leg', {
                  p_participant_id: participantId,
                });
                if (legWalkoverRes.error) {
                  Alert.alert(
                    'Error',
                    legWalkoverRes.error.message ?? 'No se pudo resolver la disputa por abandono.'
                  );
                  return;
                }
              } else {
                // Cierra el grupo viejo (status='resolved') en vez de borrarlo — preserva la
                // evidencia de la disputa.
                const closeRes = await supabase.rpc('close_active_round_robin_fourth_place_group', {
                  p_event_id: eventId,
                });
                if (closeRes.error) {
                  Alert.alert('Error', closeRes.error.message ?? 'No se pudo recalcular la disputa.');
                  return;
                }
                if (closeRes.data === true) {
                  const [eventRowRes, playersRes] = await Promise.all([
                    supabase.from('draft_events').select('match_format').eq('id', eventId).maybeSingle(),
                    supabase
                      .from('event_participants')
                      .select('id, left_event_at')
                      .eq('event_id', eventId)
                      .eq('role', 'player'),
                  ]);
                  const isBo2 =
                    (eventRowRes.data as { match_format?: string | null } | null)?.match_format === 'bo2';
                  const recalcParticipants = (playersRes.data ?? []) as {
                    id: string;
                    left_event_at: string | null;
                  }[];
                  // minDisputeSize = tamaño de la disputa ANTES de esta salida (disputedIds ya
                  // incluye a quien se va, todavía no se excluyó de pending_bracket_matches) —
                  // completa el grupo empatado recalculado hasta ese tamaño en vez de dejarlo
                  // reducido en uno (confirmado: nunca se achica, se reemplaza en cascada).
                  const outcome = await computeAndCreateTop4Bracket(eventId, isBo2, recalcParticipants, {
                    minDisputeSize: disputedIds.size,
                  });
                  if (outcome.kind === 'error') {
                    Alert.alert('Error', outcome.message);
                    return;
                  }
                } else {
                  // Alguna pierna arrancó justo entre el chequeo y el cierre (carrera) — cae a
                  // walkover puntual como fallback seguro, nunca a recalcular sobre una disputa
                  // que ya tiene actividad real.
                  const legWalkoverRes = await supabase.rpc('apply_walkover_for_tiebreak_leg', {
                    p_participant_id: participantId,
                  });
                  if (legWalkoverRes.error) {
                    Alert.alert(
                      'Error',
                      legWalkoverRes.error.message ?? 'No se pudo resolver la disputa por abandono.'
                    );
                    return;
                  }
                }
              }
            }
          }

          await supabase.rpc('compute_event_champion', { p_event_id: eventId });
          await load();
        },
      },
    ]);
  };

  const revertLeft = async () => {
    const { error } = await supabase
      .from('event_participants')
      .update({ left_event_at: null, left_event_by: null })
      .eq('id', participantId);
    if (error) {
      Alert.alert('Error', error.message ?? 'No se pudo revertir el estado.');
      return;
    }
    // Deshace las matches walkover generadas por la salida de esta persona y resetea el
    // resultado oficial de los pairings que quedaron resueltos por abandono.
    const revertWalkoverRes = await supabase.rpc('revert_walkover_for_participant', {
      p_participant_id: participantId,
    });
    if (revertWalkoverRes.error) {
      Alert.alert('Error', revertWalkoverRes.error.message ?? 'No se pudo revertir el walkover.');
      return;
    }
    await supabase.rpc('compute_event_champion', { p_event_id: eventId });
    await load();
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={themeColors.accent} />
      </View>
    );
  }

  const renderOfficialContent = () => {
    const bo3Pills = (
      winsProfile: number,
      winsOpp: number,
      tint: 'blue' | 'green' | 'orange',
      forceSingle?: boolean
    ) => {
      const filled =
        tint === 'blue' ? styles.bo3FilledBlue : tint === 'orange' ? styles.bo3FilledOrange : styles.bo3FilledGreen;
      // round_robin_bo1_top4: el oficial de la fase regular (tint 'blue') es a una sola
      // partida — una sola píldora. El bracket (tint 'green') depende de topcut_format y de
      // la fase (semi/final/third_place) vía topcutWinsNeededClient — cada caller de
      // tint='green' pasa forceSingle según corresponda (ver swissMataBracketSection). El
      // desempate (tint 'orange') NO es single siempre: el 4to puesto real
      // (round_robin_fourth_place) sí lo es, pero el de 1er puesto (round_robin_first_place)
      // es BO1 en semi y BO3 en la final — cada caller de tint='orange' decide vía forceSingle
      // según fase/origin (ver fourthPlaceMataSection).
      const singlePill = (tint === 'blue' && isRoundRobinBo1) || !!forceSingle;
      return (
        <View style={styles.h2hBo3Outer}>
          <View style={styles.h2hBo3Group}>
            <View style={styles.bo3Row}>
              <View style={[styles.bo3Box, winsProfile >= 1 && filled]} />
              {!singlePill ? <View style={[styles.bo3Box, winsProfile >= 2 && filled]} /> : null}
            </View>
          </View>
          <View style={styles.h2hBo3Group}>
            <View style={[styles.bo3Row, styles.bo3RowRight]}>
              <View style={[styles.bo3Box, winsOpp >= 1 && filled]} />
              {!singlePill ? <View style={[styles.bo3Box, winsOpp >= 2 && filled]} /> : null}
            </View>
          </View>
        </View>
      );
    };

    const officialPairingCard = (
      row: OfficialH2HRow,
      tint: 'blue' | 'green' | 'orange',
      forceSinglePill?: boolean
    ) => (
      <TouchableOpacity
        key={`${tint}-${row.opponentId}-${row.pairingId ?? row.bracketMatchId ?? 'pending'}`}
        style={styles.h2hCard}
        activeOpacity={row.pairingId ? 0.7 : 1}
        disabled={!row.pairingId}
        onPress={() => {
          if (!row.pairingId) return;
          navigation.navigate('PairingDetail', {
            pairingId: row.pairingId,
            fromTab: 'official',
            fromPlayerProfile: { eventId, participantId, from: profileFrom },
            ...(row.bracketMatchId ? { bracketMatchId: row.bracketMatchId } : {}),
          });
        }}
      >
        <View style={styles.h2hNamesRow}>
          <View style={styles.h2hNameSideWrap}>
            <Text style={[styles.h2hNameSide, styles.h2hNameSideInWrap]} numberOfLines={1}>
              {isGiantEvent ? (giantName ?? displayName) : displayName}
            </Text>
            {row.selfIsWalkoverLoser ? <Text style={styles.h2hLeftBadge}>Se fue</Text> : null}
          </View>
          <Text style={styles.h2hVs}>vs</Text>
          <View style={[styles.h2hNameSideWrap, styles.h2hNameSideWrapRight]}>
            {row.opponentIsWalkoverLoser ? <Text style={styles.h2hLeftBadge}>Se fue</Text> : null}
            <Text style={[styles.h2hNameSide, styles.h2hNameSideRight, styles.h2hNameSideInWrap]} numberOfLines={1}>
              {row.opponentName}
            </Text>
          </View>
        </View>
        {bo3Pills(row.profileWins, row.opponentWins, tint, forceSinglePill)}
      </TouchableOpacity>
    );

    const tiebreakRoundRobinCards = () => {
      if (!profileInTiebreakGroup) return null;
      if (eventCompetitionFormat === 'swiss') return null;
      // round_robin_topcut se muestra con la sección de fases (swissMataBracketSection).
      if (profileTiebreakGroupOrigin === 'round_robin_topcut') return null;
      if (profileTiebreakGroupOrigin === 'knockout_bracket') return null;
      return (
        <>
          <Text style={styles.sectionTitle}>
            {profileTiebreakGroupOrigin === 'swiss_topcut' ? 'Fase mata-mata' : 'Desempate'}
          </Text>
          {profileTiebreakRows.length === 0 ? (
            <Text style={styles.muted}>Sin partidas de desempate jugadas.</Text>
          ) : profileTiebreakGroupRound >= 2 ? (
            <>
              {[2, 1].map((rn) => {
                const rows = profileTiebreakRows.filter((r) => r.tiebreakRound === rn);
                if (rows.length === 0) return null;
                return (
                  <React.Fragment key={`tb-prof-${rn}`}>
                    <Text style={styles.tiebreakProfileRoundTitle}>Ronda {rn}</Text>
                    {rows.map((row) => (
                      <TouchableOpacity
                        key={row.matchId}
                        style={styles.h2hCard}
                        activeOpacity={0.7}
                        onPress={() => navigation.navigate('MatchResult', { matchId: row.matchId })}
                      >
                        <View style={styles.tiebreakVsRow}>
                          <View style={styles.tiebreakVsLeft}>
                            {userId ? (
                              <PlayerAvatar
                                userId={userId}
                                participantId={participantId}
                                size="small"
                                withColorBorder
                                borderWidth={3}
                              />
                            ) : null}
                            <View style={styles.tiebreakVsLeftText}>
                              <Text style={styles.tiebreakH2hOpponentName} numberOfLines={1}>
                                {isGiantEvent ? (giantName ?? displayName) : displayName}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.tiebreakVsMid}>
                            <Text style={styles.tiebreakH2hScore}>
                              {row.profileGames} - {row.opponentGames}
                            </Text>
                            <Text style={styles.tiebreakH2hWinner}>Ganó: {row.winnerName}</Text>
                          </View>
                          <View style={styles.tiebreakVsRight}>
                            <View style={styles.tiebreakVsRightText}>
                              <Text
                                style={[styles.tiebreakH2hOpponentName, styles.tiebreakH2hNameRight]}
                                numberOfLines={1}
                              >
                                {row.opponentName}
                              </Text>
                            </View>
                            <PlayerAvatar
                              userId={row.opponentUserId}
                              participantId={row.opponentParticipantId}
                              size="small"
                              withColorBorder
                              borderWidth={3}
                            />
                          </View>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </React.Fragment>
                );
              })}
            </>
          ) : (
            profileTiebreakRows.map((row) => (
              <TouchableOpacity
                key={row.matchId}
                style={styles.h2hCard}
                activeOpacity={0.7}
                onPress={() => navigation.navigate('MatchResult', { matchId: row.matchId })}
              >
                <View style={styles.tiebreakVsRow}>
                  <View style={styles.tiebreakVsLeft}>
                    {userId ? (
                      <PlayerAvatar
                        userId={userId}
                        participantId={participantId}
                        size="small"
                        withColorBorder
                        borderWidth={3}
                      />
                    ) : null}
                    <View style={styles.tiebreakVsLeftText}>
                      <Text style={styles.tiebreakH2hOpponentName} numberOfLines={1}>
                        {displayName}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.tiebreakVsMid}>
                    <Text style={styles.tiebreakH2hScore}>
                      {row.profileGames} - {row.opponentGames}
                    </Text>
                    <Text style={styles.tiebreakH2hWinner}>Ganó: {row.winnerName}</Text>
                  </View>
                  <View style={styles.tiebreakVsRight}>
                    <View style={styles.tiebreakVsRightText}>
                      <Text
                        style={[styles.tiebreakH2hOpponentName, styles.tiebreakH2hNameRight]}
                        numberOfLines={1}
                      >
                        {row.opponentName}
                      </Text>
                    </View>
                    <PlayerAvatar
                      userId={row.opponentUserId}
                      participantId={row.opponentParticipantId}
                      size="small"
                      withColorBorder
                      borderWidth={3}
                    />
                  </View>
                </View>
              </TouchableOpacity>
            ))
          )}
        </>
      );
    };

    const swissTiebreakGreenCards = () => {
      if (!profileInTiebreakGroup || profileTiebreakRows.length === 0) {
        return <Text style={styles.muted}>Sin partidas de desempate jugadas.</Text>;
      }
      return profileTiebreakRows.map((row) => (
        <TouchableOpacity
          key={row.matchId}
          style={styles.h2hCard}
          activeOpacity={0.7}
          onPress={() => navigation.navigate('MatchResult', { matchId: row.matchId })}
        >
          <View style={styles.h2hNamesRow}>
            <Text style={styles.h2hNameSide} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={styles.h2hVs}>vs</Text>
            <Text style={[styles.h2hNameSide, styles.h2hNameSideRight]} numberOfLines={1}>
              {row.opponentName}
            </Text>
          </View>
          {bo3Pills(row.profileGames, row.opponentGames, 'green')}
        </TouchableOpacity>
      ));
    };

    // Dibuja los cruces del jugador por ronda (principal o 2da oportunidad).
    const renderMataBuckets = (buckets: MataPhaseBuckets, headerEl: React.ReactNode) => {
      const total =
        buckets.roundOf16.length +
        buckets.quarter.length +
        buckets.semi.length +
        buckets.final.length +
        buckets.third.length;
      return (
        <>
          {headerEl}
          {total === 0 ? (
            <Text style={styles.muted}>Sin partidas de desempate jugadas.</Text>
          ) : (
            <>
              {buckets.roundOf16.length > 0 ? (
                <>
                  <Text style={styles.profilePhaseSubtitle}>{bracketPhaseSingularName('round_of_16')}</Text>
                  {buckets.roundOf16.map((row) =>
                    officialPairingCard(row, 'green', topcutWinsNeededClient(topcutFormat, 'round_of_16') < 2)
                  )}
                </>
              ) : null}
              {buckets.quarter.length > 0 ? (
                <>
                  <Text style={styles.profilePhaseSubtitle}>{bracketPhaseSingularName('quarter')}</Text>
                  {buckets.quarter.map((row) =>
                    officialPairingCard(row, 'green', topcutWinsNeededClient(topcutFormat, 'quarter') < 2)
                  )}
                </>
              ) : null}
              {buckets.semi.length > 0 ? (
                <>
                  <Text style={styles.profilePhaseSubtitle}>Semifinal</Text>
                  {buckets.semi.map((row) =>
                    officialPairingCard(row, 'green', topcutWinsNeededClient(topcutFormat, 'semi') < 2)
                  )}
                </>
              ) : null}
              {buckets.final.length > 0 ? (
                <>
                  <Text style={styles.profilePhaseSubtitle}>Final</Text>
                  {buckets.final.map((row) =>
                    officialPairingCard(row, 'green', topcutWinsNeededClient(topcutFormat, 'final') < 2)
                  )}
                </>
              ) : null}
              {buckets.third.length > 0 ? (
                <>
                  <Text style={styles.profilePhaseSubtitle}>3er y 4to puesto</Text>
                  {buckets.third.map((row) =>
                    officialPairingCard(row, 'green', topcutWinsNeededClient(topcutFormat, 'third_place') < 2)
                  )}
                </>
              ) : null}
            </>
          )}
        </>
      );
    };

    const secondChanceSection = () =>
      profileSecondByPhase
        ? renderMataBuckets(profileSecondByPhase, <Text style={styles.sectionTitle}>
              {eventCompetitionFormat === 'zones_knockout' ? `Fase ${CUP_CONSUELO_NAME}` : CUP_CONSUELO_NAME}
            </Text>)
        : null;

    const swissMataBracketSection = () => {
      if (
        !profileInTiebreakGroup ||
        (profileTiebreakGroupOrigin !== 'swiss_topcut' &&
          profileTiebreakGroupOrigin !== 'round_robin_topcut' &&
          profileTiebreakGroupOrigin !== 'knockout_bracket')
      ) {
        return null;
      }
      // Copa (sólo llaves): sin el header superior; quedan los de cada instancia. Los demás formatos lo conservan.
      const showMataHeader = eventCompetitionFormat !== 'knockout';
      if (!profileMataByPhase) {
        return (
          <>
            {showMataHeader ? <Text style={styles.sectionTitle}>Fase mata-mata</Text> : null}
            {profileTiebreakRows.length === 0 ? (
              <Text style={styles.muted}>Sin partidas de desempate jugadas.</Text>
            ) : (
              swissTiebreakGreenCards()
            )}
          </>
        );
      }
      return renderMataBuckets(
        profileMataByPhase,
        eventCompetitionFormat === 'zones_knockout' ? (
          <Text style={styles.sectionTitle}>{`Fase ${cupPrimaName(venueName)}`}</Text>
        ) : showMataHeader ? (
          <Text style={styles.sectionTitle}>Fase mata-mata</Text>
        ) : profileSecondByPhase ? (
          <Text style={styles.sectionTitle}>{cupPrimaName(venueName)}</Text>
        ) : null
      );
    };

    const fourthPlaceMataSection = () => {
      if (!profileInFourthPlaceGroup) return null;
      const total = profileFourthPlaceRows.semi.length + profileFourthPlaceRows.final.length;
      return (
        <>
          <Text style={styles.sectionTitle}>
            {profileFourthPlaceIsFirstPlace ? 'Desempate por el 1er puesto' : 'Desempate por el 4to puesto'}
          </Text>
          {total === 0 ? (
            <Text style={styles.muted}>Sin partidas de desempate jugadas.</Text>
          ) : (
            <>
              {profileFourthPlaceRows.semi.length > 0 ? (
                <>
                  <Text style={[styles.profilePhaseSubtitle, styles.profilePhaseSubtitleOrange]}>Semifinal</Text>
                  {/* Semi siempre es BO1 (1 píldora), en los dos origin de group_type='fourth_place'. */}
                  {profileFourthPlaceRows.semi.map((row) => officialPairingCard(row, 'orange', true))}
                </>
              ) : null}
              {profileFourthPlaceRows.final.length > 0 ? (
                <>
                  <Text style={[styles.profilePhaseSubtitle, styles.profilePhaseSubtitleOrange]}>Final</Text>
                  {/* La final del 4to puesto real sigue siendo BO1 (1 píldora); la del 1er puesto
                      (round_robin_first_place) es BO3 (2 píldoras, ver 0075). */}
                  {profileFourthPlaceRows.final.map((row) =>
                    officialPairingCard(row, 'orange', !profileFourthPlaceIsFirstPlace)
                  )}
                </>
              ) : null}
            </>
          )}
        </>
      );
    };

    return (
      <>
        <View style={styles.statCard}>
          <View style={styles.statCardLeft}>
            <Text style={styles.statLine}>Enfrentamientos ganados: {pairingsWon}</Text>
            <Text style={styles.statLine}>Enfrentamientos completados: {pairingsCompleted}</Text>
          </View>
          <View style={styles.winRateBox}>
            <Text style={styles.winRateLabel}>Win Rate</Text>
            <Text style={styles.winRateValue}>{formatWinRate(pairingsWon, pairingsCompleted)}</Text>
          </View>
        </View>
        <View style={styles.statCard}>
          <View style={styles.statCardLeft}>
            <Text style={styles.statLine}>Partidas jugadas: {matchesPlayed}</Text>
            <Text style={styles.statLine}>Partidas ganadas: {matchesWon}</Text>
          </View>
          <View style={styles.winRateBox}>
            <Text style={styles.winRateLabel}>Win Rate</Text>
            <Text style={styles.winRateValue}>{formatWinRate(matchesWon, matchesPlayed)}</Text>
          </View>
        </View>
        {eventCompetitionFormat === 'swiss' ? (
          <>
            {secondChanceSection()}
            {swissMataBracketSection()}
            {profileInTiebreakGroup && profileTiebreakGroupOrigin !== 'swiss_topcut' ? (
              <>
                <Text style={styles.sectionTitle}>Desempate</Text>
                {profileTiebreakRows.length === 0 ? (
                  <Text style={styles.muted}>Sin partidas de desempate jugadas.</Text>
                ) : (
                  swissTiebreakGreenCards()
                )}
              </>
            ) : null}
            <Text style={styles.sectionTitle}>Rondas suizas</Text>
            {officialH2h.map((row) => officialPairingCard(row, 'blue'))}
          </>
        ) : (
          <>
            {secondChanceSection()}
            {swissMataBracketSection()}
            {fourthPlaceMataSection()}
            {tiebreakRoundRobinCards()}
            {eventCompetitionFormat === 'knockout' ? null : (
              <Text style={styles.sectionTitle}>
                {isRoundRobinTop4 ? 'Fase todos contra todos' : eventCompetitionFormat === 'zones_knockout' ? 'Fase de grupos' : 'Enfrentamientos'}
              </Text>
            )}
            {officialH2h.map((row) => officialPairingCard(row, 'blue'))}
          </>
        )}
        {isSelf ? (
          <View style={styles.selfBlock}>
            <Text style={styles.sectionTitle}>Tu valoración para hoy</Text>
            {selfEval != null ? (
              <Text style={styles.stars}>
                {Array.from({ length: 10 }, (_, i) => (i < selfEval ? '★' : '☆')).join('')}
              </Text>
            ) : (
              <Text style={styles.muted}>Sin valorar</Text>
            )}
          </View>
        ) : null}
      </>
    );
  };

  const renderRevengeContent = () => (
    <>
      <View style={styles.statCard}>
        <View style={styles.statCardLeft}>
          <Text style={styles.statLine}>Venganzas ganadas: {revengeWon}</Text>
          <Text style={styles.statLine}>Venganzas jugadas: {revengePlayed}</Text>
        </View>
        <View style={styles.winRateBox}>
          <Text style={styles.winRateLabel}>Win Rate</Text>
          <Text style={styles.winRateValue}>{formatWinRate(revengeWon, revengePlayed)}</Text>
        </View>
      </View>
      <View style={styles.statCard}>
        <View style={styles.statCardLeft}>
          <Text style={styles.statLine}>Copas Venganza ganadas: {revengeCupsWon}</Text>
          <Text style={styles.statLine}>Súper Copas ganadas: {superCupsWon}</Text>
        </View>
      </View>
      <Text style={styles.sectionTitle}>Cruces</Text>
      {revengeH2h.map((row) => (
        <TouchableOpacity
          key={row.opponentId}
          style={styles.h2hCard}
          activeOpacity={0.7}
          onPress={() =>
            navigation.navigate('PairingDetail', {
              pairingId: row.pairingId,
              fromTab: 'revenge',
              fromPlayerProfile: { eventId, participantId, from: profileFrom },
            })
          }
        >
          <View style={styles.revengeH2hRow}>
            <View style={styles.revengeH2hLeft}>
              <Text style={styles.revengeH2hNameLeft} numberOfLines={1}>
                {isGiantEvent ? (giantName ?? displayName) : displayName}
              </Text>
              {row.profileHasRevengeCup || row.profileHasSuperCup ? (
                <View style={styles.cupsColumn}>
                  {row.profileHasRevengeCup ? (
                    <View style={styles.cupInsignia}>
                      <Text style={styles.cupInsigniaTxt}>🏆 CV</Text>
                    </View>
                  ) : null}
                  {row.profileHasSuperCup ? (
                    <View style={styles.cupInsignia}>
                      <Text style={styles.cupInsigniaTxt}>🏆 SC</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <Text style={styles.revengeH2hScore} numberOfLines={1}>
              {row.profileWins} - {row.opponentWins}
            </Text>
            <View style={styles.revengeH2hRight}>
              {row.opponentHasRevengeCup || row.opponentHasSuperCup ? (
                <View style={styles.cupsColumn}>
                  {row.opponentHasRevengeCup ? (
                    <View style={styles.cupInsignia}>
                      <Text style={styles.cupInsigniaTxt}>🏆 CV</Text>
                    </View>
                  ) : null}
                  {row.opponentHasSuperCup ? (
                    <View style={styles.cupInsignia}>
                      <Text style={styles.cupInsigniaTxt}>🏆 SC</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <Text style={styles.revengeH2hNameRight} numberOfLines={1}>
                {row.opponentName}
              </Text>
            </View>
          </View>
        </TouchableOpacity>
      ))}
    </>
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scroll}>
      <View style={styles.hero}>
        {!isGiantEvent ? (
          <View style={styles.profileStreakAbsolute}>
            {workspaceStreak.length > 0 ? (
              <View style={styles.profileStreakDots}>
                {workspaceStreak.map((result, idx) => (
                  (() => {
                    const size = getStreakCircleSize(idx, workspaceStreak.length);
                    return (
                  <View
                    key={`${result}-${idx}`}
                    style={[
                      styles.profileStreakDot,
                      { width: size, height: size, borderRadius: size / 2 },
                      result === 'V' ? styles.profileStreakWin : styles.profileStreakLoss,
                    ]}
                  >
                    <Text style={styles.profileStreakDotTxt}>{result}</Text>
                  </View>
                    );
                  })()
                ))}
              </View>
            ) : (
              <Text style={styles.profileStreakEmpty}>Racha: -</Text>
            )}
          </View>
        ) : null}
        {isGiantEvent ? (
          <View style={styles.giantAvatarPairProfile}>
            <PlayerAvatar
              userId={userId ?? ''}
              participantId={participantId}
              size="xlarge"
              withColorBorder
              borderWidth={5}
              giantSide="left"
              showShinyAnimation={participantIsShiny}
            />
            {memberBUserId ? (
              <PlayerAvatar
                userId={memberBUserId}
                participantId={participantId}
                isMemberB
                size="xlarge"
                withColorBorder
                borderWidth={5}
                giantSide="right"
                memberColors={memberBColors}
                style={{ marginLeft: -20 }}
              />
            ) : null}
          </View>
        ) : (
          <PlayerAvatar
            userId={userId ?? ''}
            participantId={participantId}
            size="xlarge"
            withColorBorder
            borderWidth={5}
            showShinyAnimation={participantIsShiny}
          />
        )}
        <Text style={styles.name}>
          {isGiantEvent ? (giantName ?? displayName) : displayName}
        </Text>
        {leftEventAt ? (
          <View style={styles.leftEventChip}>
            <Text style={styles.leftEventChipText}>{isSelf ? 'Te fuiste' : 'Se fue'}</Text>
          </View>
        ) : null}
        <View style={styles.heroChipsColumn}>
          {isWorkspaceOrganizer ? (
            <View style={styles.orgChip}>
              <Text style={styles.orgChipTxt}>{genderedWord(profileGender, 'organizer', { capitalize: true })}</Text>
            </View>
          ) : null}
          {isSelf && !isGiantEvent ? (
            <TouchableOpacity
              style={styles.editColorsBtn}
              onPress={() =>
                navigation.navigate('EventCheckIn', {
                  eventId,
                  returnTo: 'PlayerProfileInEvent',
                  participantId,
                  profileReturnFrom: profileFrom,
                })
              }
              activeOpacity={0.7}
            >
              <Text style={styles.editColorsBtnTxt}>Editar colores del mazo</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {!isGiantEvent ? (
        <View style={styles.flagRow}>
          {colors.length === 0 ? (
            <Text style={styles.muted}>Sin declarar</Text>
          ) : (
            colors.map((c) => (
              <View key={c} style={[styles.flagSeg, { backgroundColor: COLOR_BG[c] }]}>
                <Text style={[styles.flagLetter, c === 'B' && styles.flagLetterOnDark]}>{c}</Text>
              </View>
            ))
          )}
        </View>
      ) : null}

      {showRevengeTabs ? (
        <View style={styles.tabsRow}>
          <TouchableOpacity style={styles.tabBtn} onPress={() => setTab('official')} activeOpacity={0.7}>
            <Text style={[styles.tabLabel, tab === 'official' && styles.tabLabelActive]}>Oficial</Text>
            <View style={[styles.tabUnderline, tab !== 'official' && styles.tabUnderlineHidden]} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.tabBtn} onPress={() => setTab('revenge')} activeOpacity={0.7}>
            <Text style={[styles.tabLabel, tab === 'revenge' && styles.tabLabelActive]}>Venganzas</Text>
            <View style={[styles.tabUnderline, tab !== 'revenge' && styles.tabUnderlineHidden]} />
          </TouchableOpacity>
        </View>
      ) : null}

      {showRevengeTabs ? (tab === 'official' ? renderOfficialContent() : renderRevengeContent()) : renderOfficialContent()}
      <View style={styles.leaveActionWrap}>
        {isSelf ? (
          leftEventAt ? (
            <>
              <Text style={styles.leftEventText}>
                Te marcaste como {leftWord} el {formatLeftEventAt(leftEventAt)}
              </Text>
              {canManageEvent && eventCompetitionFormat !== 'knockout' ? (
                <TouchableOpacity style={styles.primaryBtn} onPress={() => void revertLeft()}>
                  <Text style={styles.primaryBtnTxt}>Revertir</Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : (
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => void markAsLeft(true)}>
              <Text style={styles.secondaryBtnTxt}>Me estoy yendo</Text>
            </TouchableOpacity>
          )
        ) : canManageEvent ? (
          leftEventAt ? (
            <>
              <Text style={styles.leftEventText}>
                {displayName} se marcó como {leftWord} el {formatLeftEventAt(leftEventAt)}
              </Text>
              {eventCompetitionFormat !== 'knockout' ? (
                <TouchableOpacity style={styles.primaryBtn} onPress={() => void revertLeft()}>
                  <Text style={styles.primaryBtnTxt}>Revertir</Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : (
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => void markAsLeft(false)}>
              <Text style={styles.secondaryBtnTxt}>{markAsLeftLabel}</Text>
            </TouchableOpacity>
          )
        ) : null}
      </View>
    </ScrollView>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    scroll: { padding: 24, paddingBottom: 40 },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.background },
    hero: { alignItems: 'center', marginBottom: 7, position: 'relative', width: '100%' },
    giantAvatarPairProfile: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
    name: { marginTop: 14, fontSize: 22, fontWeight: '800', color: c.text, textAlign: 'center' },
    profileStreakAbsolute: { position: 'absolute', left: 0, top: 78 },
    profileStreakDots: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    profileStreakDot: {
      width: 18,
      height: 18,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
    },
    profileStreakWin: { backgroundColor: c.status.success.solid },
    profileStreakLoss: { backgroundColor: c.status.error.solid },
    profileStreakDotTxt: { color: c.onAccent, fontSize: 10, fontWeight: '700' },
    profileStreakEmpty: { color: c.textSecondary, fontSize: 11, fontWeight: '600' },
    heroChipsColumn: { marginTop: 10, alignItems: 'center', gap: 16, width: '100%' },
    leftEventChip: {
      marginTop: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: c.backgroundAlt,
      borderColor: c.borderStrong,
    },
    leftEventChipText: { fontSize: 11, fontWeight: '700', color: c.textSecondary },
    orgChip: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: c.organizer.subtle,
      borderWidth: 1,
      borderColor: c.organizer.border,
    },
    orgChipTxt: { fontSize: 12, fontWeight: '700', color: c.organizer.text },
    editColorsBtn: {
      backgroundColor: c.accent,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      alignItems: 'center',
    },
    editColorsBtnTxt: { color: c.onAccent, fontSize: 13, fontWeight: '600' },
    sectionTitle: { fontSize: 16, fontWeight: '700', color: c.text, marginTop: 18, marginBottom: 10 },
    // Letras sobre los segmentos de color (COLOR_BG, contenido MTG): fondo fijo, texto fijo.
    flagRow: { flexDirection: 'row', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: c.border },
    flagSeg: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
    flagLetter: { fontSize: 22, fontWeight: '900', color: '#111' },
    flagLetterOnDark: { color: '#fff' },
    statCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      backgroundColor: c.card,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 10,
    },
    statCardLeft: { flex: 1, marginRight: 12 },
    statLine: { fontSize: 15, color: c.textBody, marginBottom: 6 },
    winRateBox: {
      borderWidth: 1,
      borderColor: c.status.warning.text,
      backgroundColor: c.status.warning.subtle,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    winRateLabel: { fontSize: 9, color: c.status.warning.text, fontWeight: '600' },
    winRateValue: { fontSize: 14, color: c.status.warning.text, fontWeight: '800' },
    leaveActionWrap: { marginTop: 12, marginBottom: 8, gap: 8 },
    secondaryBtn: {
      backgroundColor: c.backgroundAlt,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 8,
      paddingVertical: 10,
      alignItems: 'center',
    },
    secondaryBtnTxt: { color: c.textBody, fontSize: 14, fontWeight: '600' },
    primaryBtn: {
      backgroundColor: c.accent,
      borderRadius: 8,
      paddingVertical: 10,
      alignItems: 'center',
    },
    primaryBtnTxt: { color: c.onAccent, fontSize: 14, fontWeight: '600' },
    leftEventText: { color: c.textSecondary, fontSize: 13, fontWeight: '600' },
    muted: { color: c.textSecondary, fontSize: 15 },
    stars: { fontSize: 22, color: c.status.warning.solid, marginBottom: 14, letterSpacing: 2 },
    selfBlock: { marginTop: 24 },
    tabsRow: {
      flexDirection: 'row',
      marginBottom: 12,
      marginTop: 4,
      paddingBottom: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    tabBtn: { marginRight: 22, paddingBottom: 4 },
    tabLabel: { fontSize: 15, fontWeight: '600', color: c.textSecondary },
    tabLabelActive: { color: c.text, fontWeight: '800' },
    tabUnderline: { height: 2, backgroundColor: c.accent, borderRadius: 1, marginTop: 6 },
    tabUnderlineHidden: { backgroundColor: 'transparent' },
    h2hCard: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      padding: 12,
      marginBottom: 10,
      backgroundColor: c.card,
    },
    h2hNamesRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    h2hNameSide: { flex: 1, fontSize: 13, fontWeight: '700', color: c.text },
    h2hNameSideRight: { textAlign: 'right' },
    h2hNameSideWrap: { flex: 1, flexDirection: 'row', alignItems: 'center' },
    h2hNameSideWrapRight: { justifyContent: 'flex-end' },
    // Anula el flex:1 de h2hNameSide dentro del wrap: sin esto el texto se estira hasta el borde
    // del wrap y el badge queda pegado a ese borde (cerca del "vs"), no al nombre.
    h2hNameSideInWrap: { flex: 0, flexShrink: 1 },
    h2hLeftBadge: {
      fontSize: 10,
      fontWeight: '700',
      color: c.status.warning.text,
      backgroundColor: c.status.warning.subtle,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 5,
      marginHorizontal: 4,
    },
    h2hVs: { fontSize: 12, fontWeight: '700', color: c.textSecondary, flexShrink: 0 },
    tiebreakVsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    tiebreakVsLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minWidth: 0,
    },
    tiebreakVsLeftText: { flex: 1, minWidth: 0 },
    tiebreakVsMid: { alignItems: 'center', minWidth: 76, paddingHorizontal: 4 },
    tiebreakVsRight: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 8,
      minWidth: 0,
    },
    tiebreakVsRightText: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
    tiebreakH2hNameRight: { textAlign: 'right', alignSelf: 'stretch' },
    tiebreakH2hOpponentName: { fontSize: 13, fontWeight: '700', color: c.text },
    tiebreakH2hScore: {
      fontSize: 14,
      fontWeight: '800',
      color: c.text,
      marginTop: 4,
    },
    tiebreakH2hWinner: { fontSize: 12, fontWeight: '600', color: c.status.success.text, marginTop: 4 },
    h2hDrawLabel: { fontSize: 13, fontWeight: '700', color: c.textSecondary, marginTop: 6, textAlign: 'center' },
    tiebreakProfileRoundTitle: { fontSize: 15, fontWeight: '800', color: c.text, marginTop: 12, marginBottom: 8 },
    h2hBo3Outer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 10,
    },
    h2hBo3Group: { minWidth: 40 },
    bo3Row: { flexDirection: 'row' },
    bo3RowRight: { justifyContent: 'flex-end' },
    bo3Box: {
      width: 14,
      height: 7,
      borderRadius: 2,
      borderWidth: 1,
      borderColor: c.borderStrong,
      marginRight: 4,
    },
    bo3Filled: { backgroundColor: c.accent, borderColor: c.accent },
    bo3FilledBlue: { backgroundColor: c.accent, borderColor: c.accent },
    bo3FilledGreen: { backgroundColor: c.status.success.solid, borderColor: c.status.success.solid },
    bo3FilledOrange: { backgroundColor: c.status.warning.solid, borderColor: c.status.warning.solid },
    profilePhaseSubtitle: {
      fontSize: 14,
      fontWeight: '800',
      color: c.status.success.text,
      marginTop: 14,
      marginBottom: 8,
    },
    profilePhaseSubtitleOrange: { color: c.status.warning.text },
    revengeH2hRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    revengeH2hLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      flexWrap: 'wrap',
      gap: 4,
    },
    revengeH2hNameLeft: { fontSize: 13, fontWeight: '700', color: c.text, flexShrink: 1 },
    revengeH2hScore: {
      flexShrink: 0,
      fontSize: 14,
      fontWeight: '800',
      color: c.text,
      paddingHorizontal: 4,
    },
    revengeH2hRight: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      flexWrap: 'wrap',
      gap: 4,
    },
    revengeH2hNameRight: { fontSize: 13, fontWeight: '700', color: c.text, flexShrink: 1, textAlign: 'right' },
    cupInsignia: {
      backgroundColor: c.status.info.subtle,
      borderWidth: 1,
      borderColor: c.status.info.border,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 999,
    },
    cupInsigniaTxt: { fontSize: 11, fontWeight: '700', color: c.status.info.text },
    cupsColumn: { flexDirection: 'column', gap: 4, alignItems: 'center' },
  });
