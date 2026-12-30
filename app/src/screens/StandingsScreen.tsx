import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ConfettiCannon from 'react-native-confetti-cannon';
import { supabase } from '../lib/supabase';
import { fetchEventVenueName } from '../lib/eventVenueName';
import { zonePhaseCompleteness } from '../lib/zonesPairingsList';
import { cupHighlightOf, provisionalCupHighlights } from '../lib/zonesCupHighlight';
import { buildZoneOption } from '../lib/zonesPlanner';
import { zoneConsueloTotalText, zoneFormatLine, zoneQualifiersToCupText } from '../lib/zonesPlannerText';
import ZonesSchema from '../components/ZonesSchema';
import { consueloWillBeCreated } from '../lib/zonesPlanner';
import { CUP_CONSUELO_NAME, cupPrimaName } from '../lib/knockoutRounds';
import type { MainStackParamList } from '../navigation/mainStackParams';
import { hierarchicalHeaderBack } from '../navigation/hierarchicalBack';
import type { MtgColor } from '../lib/database.types';
import PlayerAvatar, { type PlayerAvatarSize } from '../components/PlayerAvatar';
import KnockoutBracket from '../components/KnockoutBracket';
import { releaseLandscape as releaseLandscapeLock, requestLandscape } from '../lib/screenOrientationPolicy';
import { countSeriesWins } from '../lib/bracketSeries';
import {
  buildKnockoutBracketModel,
  knockoutFirstMatchLosers,
  type KnockoutBracketMatchRow,
  type KnockoutBracketModel,
  type KnockoutNode,
  type KnockoutSlotRow,
} from '../lib/knockoutBracketModel';
import ColorFlag from '../components/ColorFlag';
import { genderedWord, resolveGenderedText, type Gender } from '../lib/genderText';
import { normalizeCompetitionFormat, type CompetitionFormat } from '../lib/eventMode';
import { computeAndCreateFirstPlaceTiebreakGroup } from '../lib/roundRobinFirstPlaceTiebreak';
import {
  computePodium,
  podiumFromPositions,
  PODIUM_DEFINING_TIEBREAK_TEXT,
  buildForcedPairingKeys,
  buildGameWinrateMap,
  rrPairingKey,
  computeFinalStandingsWithTiebreakSplit,
  rankRoundRobinBo1Standings,
  type PodiumState,
  type ActiveTiebreakGroupPodiumInput,
  type TiebreakMatchPodiumInput,
  type BracketMatchPodiumInput,
  type RoundRobinStandingInput,
  type RoundRobinPairingResult,
  type GameWinrateMatchInput,
} from '../lib/podium';
import { buildRoundRobinStandingInputs } from '../lib/rrStandingInputs';
import {
  buildPairingRemain,
  buildPodiumPlayers,
  fetchPodiumTiebreakInputs,
  type PodiumMatchRow,
  type PodiumPairingRow,
  type PodiumParticipantRow,
  type PodiumTiebreakGroupRow,
} from '../lib/eventPodium';
import { useTheme, useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

/** Igual que `styles.podiumCol.width`: ancho útil de la fila de avatares del step. */
const PODIUM_COL_WIDTH = 132;
const PODIUM_AVATAR_ROW_GAP = 6;
const AVATAR_BORDER_W = 2;
const AVATAR_DIAM_MEDIUM = 48;
const AVATAR_DIAM_SMALL = 32;
const AVATAR_DIAM_TINY = 24;

function avatarOuterApprox(diameterPx: number): number {
  return diameterPx + 2 * AVATAR_BORDER_W;
}

function podiumRowMinWidthPx(n: number, diameterPx: number, gapPx: number): number {
  if (n <= 0) return 0;
  return diameterPx * n + gapPx * (n - 1);
}

type Props = NativeStackScreenProps<MainStackParamList, 'Standings'>;

type RowView = {
  participantId: string;
  userId: string;
  name: string;
  colors: MtgColor[];
  memberBColors: MtgColor[];
  pg: number;
  pj: number;
  eg: number;
  /** Enfrentamientos con BO3 cerrado (ganados o perdidos). */
  ec: number;
  /** round_robin BO2: enfrentamientos empatados (official_draw=true). */
  ee: number;
  /** round_robin BO2: enfrentamientos perdidos. */
  ep: number;
  /** round_robin BO2: puntos acumulados (3 por ganado, 1 por empatado, 0 por perdido). */
  pts: number;
  /** swiss BO2: partidas individuales finalizadas (match_type='draft', status='completed'). */
  pf: number;
  /** Diferencial medio de vida (sin tracking de turnos); null si no aplica o sin datos. */
  dmv: number | null;
  /** DMV por turnos (evento con turn_tracking_enabled); null si no aplica o sin datos. */
  dmvt: number | null;
  /** Tiempo medio por partida (s); null si no hay partidas completadas con duración. */
  tmp: number | null;
  swissPoints: number;
  swissOmw: number | null;
  swissGw: number | null;
  swissOgw: number | null;
  /** Suizo: bye en ronda ya cerrada (todos los pairings con official_winner). */
  showCompletedByeL: boolean;
  inProgress: boolean;
  leftEventAt: string | null;
  gender: Gender | null;
  giantName: string | null;
  memberBUserId: string | null;
};

type RevengeRowView = {
  participantId: string;
  userId: string;
  name: string;
  colors: MtgColor[];
  vg: number;
  vj: number;
  cv: number;
  sc: number;
  /** Match de venganza en curso en alguno de sus pairings. */
  inProgress: boolean;
  leftEventAt: string | null;
  gender: Gender | null;
};

type LifeEvRow = { match_id: string; participant_id: string; resulting_life: number; occurred_at: string };

type SwissTopcutPlayerSlot = {
  kind: 'player';
  participantId: string;
  userId: string;
  name: string;
  seed: number;
};

type SwissTopcutPlaceholderSlot = { kind: 'placeholder'; label: string };

type SwissTopcutNodeSlot = SwissTopcutPlayerSlot | SwissTopcutPlaceholderSlot;

type SwissTopcutSemiView = {
  top: SwissTopcutNodeSlot;
  bottom: SwissTopcutNodeSlot;
  winnerParticipantId: string | null;
  /** Raw match ids for loser resolution */
  participantAId: string;
  participantBId: string;
};

type SwissTopcutBracketView = {
  semi1: SwissTopcutSemiView;
  semi2: SwissTopcutSemiView;
  finalTop: SwissTopcutNodeSlot;
  finalBottom: SwissTopcutNodeSlot;
  finalWinnerParticipantId: string | null;
  thirdTop: SwissTopcutNodeSlot;
  thirdBottom: SwissTopcutNodeSlot;
  thirdWinnerParticipantId: string | null;
};

function buildSwissTopcutBracketModel(
  gpRows: { participant_id: string; user_id: string; seed: number }[],
  matches: BracketMatchPodiumInput[],
  infoByParticipantId: Map<string, { userId: string; name: string }>
): SwissTopcutBracketView | null {
  const seedByPid = new Map<string, number>();
  for (const r of gpRows) {
    seedByPid.set(String(r.participant_id), Number(r.seed));
  }
  const slot = (pid: string): SwissTopcutPlayerSlot | null => {
    const info = infoByParticipantId.get(pid);
    if (!info) return null;
    const s = seedByPid.get(pid);
    return {
      kind: 'player',
      participantId: pid,
      userId: info.userId,
      name: info.name,
      // Sin seed válido (datos viejos sin seedear) usamos 0; el render lo trata
      // como "sin número" en vez de descartar todo el cuadro.
      seed: s != null && Number.isFinite(s) ? s : 0,
    };
  };

  const semis = matches.filter((m) => m.bracket_phase === 'semi');
  if (semis.length < 2) return null;

  const seedsOf = (m: BracketMatchPodiumInput) => ({
    sa: seedByPid.get(m.participant_a_id),
    sb: seedByPid.get(m.participant_b_id),
  });

  let semi14: BracketMatchPodiumInput | null = null;
  let semi23: BracketMatchPodiumInput | null = null;
  for (const m of semis) {
    const { sa, sb } = seedsOf(m);
    const set = new Set([sa, sb].filter((x) => x != null) as number[]);
    if (set.has(1) && set.has(4)) semi14 = m;
    else if (set.has(2) && set.has(3)) semi23 = m;
  }
  // Fallback: si los seeds no identifican el cruce 1‑4 / 2‑3 (ej. bracket cuyos
  // group_participants no quedaron seedeados 1..4), tomar las dos primeras semis
  // en orden para no perder el render. Con seeds limpios (bo3 y bo2 normal) este
  // bloque no cambia nada: semi14/semi23 ya quedaron resueltos arriba. Es lo que
  // hace que el cuadro aparezca igual que en PairingsList (que no depende de seeds).
  if (!semi14 || !semi23) {
    semi14 = semi14 ?? semis[0] ?? null;
    semi23 = semi23 ?? semis.find((m) => m !== semi14) ?? null;
  }
  if (!semi14 || !semi23) return null;

  const s1a = slot(semi14.participant_a_id);
  const s1b = slot(semi14.participant_b_id);
  if (!s1a || !s1b) return null;
  // Seed 1 arriba, seed 4 abajo; sin seeds limpios, participant_a arriba.
  const topSf1 = s1a.seed === 1 ? s1a : s1b.seed === 1 ? s1b : null;
  const botSf1 = s1a.seed === 4 ? s1a : s1b.seed === 4 ? s1b : null;
  const semi1Top = topSf1 ?? s1a;
  const semi1Bottom = botSf1 ?? (semi1Top === s1a ? s1b : s1a);
  const semi1View: SwissTopcutSemiView = {
    top: semi1Top,
    bottom: semi1Bottom,
    winnerParticipantId: semi14.winner_participant_id,
    participantAId: semi14.participant_a_id,
    participantBId: semi14.participant_b_id,
  };

  const pa2 = slot(semi23.participant_a_id);
  const pb2 = slot(semi23.participant_b_id);
  if (!pa2 || !pb2) return null;
  // Convención de cuadro: seed 3 arriba, seed 2 abajo (cerca de la final).
  const topSf2 = pa2.seed === 3 ? pa2 : pb2.seed === 3 ? pb2 : null;
  const bottomSf2 = pa2.seed === 2 ? pa2 : pb2.seed === 2 ? pb2 : null;
  const semi2Top = topSf2 ?? pa2;
  const semi2Bottom = bottomSf2 ?? (semi2Top === pa2 ? pb2 : pa2);
  const semi2View: SwissTopcutSemiView = {
    top: semi2Top,
    bottom: semi2Bottom,
    winnerParticipantId: semi23.winner_participant_id,
    participantAId: semi23.participant_a_id,
    participantBId: semi23.participant_b_id,
  };

  const loserOf = (semi: SwissTopcutSemiView): string | null => {
    const w = semi.winnerParticipantId;
    if (!w) return null;
    if (w === semi.participantAId) return semi.participantBId;
    if (w === semi.participantBId) return semi.participantAId;
    return null;
  };

  const finalM = matches.find((m) => m.bracket_phase === 'final');
  const thirdM = matches.find((m) => m.bracket_phase === 'third_place');

  const wSf1 = semi1View.winnerParticipantId;
  const wSf2 = semi2View.winnerParticipantId;

  let finalTop: SwissTopcutNodeSlot;
  let finalBottom: SwissTopcutNodeSlot;
  let finalWinner = finalM?.winner_participant_id ?? null;

  if (finalM) {
    const ta = slot(finalM.participant_a_id);
    const tb = slot(finalM.participant_b_id);
    finalTop = ta ?? { kind: 'placeholder', label: 'Ganador SF1' };
    finalBottom = tb ?? { kind: 'placeholder', label: 'Ganador SF2' };
  } else if (wSf1 && wSf2) {
    const a = slot(wSf1);
    const b = slot(wSf2);
    finalTop = a ?? { kind: 'placeholder', label: 'Ganador SF1' };
    finalBottom = b ?? { kind: 'placeholder', label: 'Ganador SF2' };
  } else {
    finalTop = wSf1 ? (slot(wSf1) ?? { kind: 'placeholder', label: 'Ganador SF1' }) : { kind: 'placeholder', label: 'Ganador SF1' };
    finalBottom = wSf2 ? (slot(wSf2) ?? { kind: 'placeholder', label: 'Ganador SF2' }) : { kind: 'placeholder', label: 'Ganador SF2' };
  }

  let thirdTop: SwissTopcutNodeSlot;
  let thirdBottom: SwissTopcutNodeSlot;
  let thirdWinner = thirdM?.winner_participant_id ?? null;

  if (thirdM) {
    const ta = slot(thirdM.participant_a_id);
    const tb = slot(thirdM.participant_b_id);
    thirdTop = ta ?? { kind: 'placeholder', label: 'Perdedor SF1' };
    thirdBottom = tb ?? { kind: 'placeholder', label: 'Perdedor SF2' };
  } else {
    const l1 = loserOf(semi1View);
    const l2 = loserOf(semi2View);
    if (l1 && l2) {
      thirdTop = slot(l1) ?? { kind: 'placeholder', label: 'Perdedor SF1' };
      thirdBottom = slot(l2) ?? { kind: 'placeholder', label: 'Perdedor SF2' };
    } else {
      thirdTop = { kind: 'placeholder', label: 'Perdedor SF1' };
      thirdBottom = { kind: 'placeholder', label: 'Perdedor SF2' };
    }
  }

  return {
    semi1: semi1View,
    semi2: semi2View,
    finalTop,
    finalBottom,
    finalWinnerParticipantId: finalWinner,
    thirdTop,
    thirdBottom,
    thirdWinnerParticipantId: thirdWinner,
  };
}

type MatchTurnRow = {
  match_id: string;
  turn_number: number;
  life_a_after: number;
  life_b_after: number;
};

/**
 * DMVt del match: promedio de (vida propia − vida oponente) después de cada turno válido.
 * Turnos válidos: desde el primer turno con vida distinta de 20-20 hasta el penúltimo turno (excluye el que cierra).
 */
function computeMatchDmvt(turns: MatchTurnRow[], myPid: string, pa: string, pb: string): number | null {
  if (turns.length === 0) return null;
  const sorted = [...turns].sort((a, b) => a.turn_number - b.turn_number);
  const maxTurnNum = sorted[sorted.length - 1]!.turn_number;
  let firstChangeNum: number | null = null;
  for (const t of sorted) {
    if (t.life_a_after !== 20 || t.life_b_after !== 20) {
      firstChangeNum = t.turn_number;
      break;
    }
  }
  if (firstChangeNum == null) return null;
  const lastValidTurnNum = maxTurnNum - 1;
  if (firstChangeNum > lastValidTurnNum) return null;

  const myAfter = (t: MatchTurnRow) => (myPid === pa ? t.life_a_after : t.life_b_after);
  const oppAfter = (t: MatchTurnRow) => (myPid === pa ? t.life_b_after : t.life_a_after);

  const valid = sorted.filter(
    (t) => t.turn_number >= firstChangeNum && t.turn_number <= lastValidTurnNum
  );
  if (valid.length === 0) return null;

  let sum = 0;
  for (const t of valid) {
    sum += myAfter(t) - oppAfter(t);
  }
  return sum / valid.length;
}

function parseEventMs(iso: string): number {
  return new Date(iso).getTime();
}

/**
 * DMV del match: promedio temporal de (vida_propia − vida_oponente) entre el primer y último
 * life_event. Solo estados después de cada evento i y antes de i+1 (el post-último evento no cuenta).
 * Peso dur_i / (lastEventTime − firstEventTime); se incluyen todos los diffs, también 0.
 */
function computeMatchDmv(events: LifeEvRow[], myPid: string, oppPid: string): number | null {
  const filtered = events.filter((e) => {
    const pid = String(e.participant_id);
    return pid === myPid || pid === oppPid;
  });
  if (filtered.length < 2) return null;

  const sorted = [...filtered].sort((a, b) => {
    const dt = parseEventMs(String(a.occurred_at)) - parseEventMs(String(b.occurred_at));
    if (dt !== 0) return dt;
    return String(a.participant_id).localeCompare(String(b.participant_id));
  });

  const tFirst = parseEventMs(String(sorted[0]!.occurred_at));
  const tLast = parseEventMs(String(sorted[sorted.length - 1]!.occurred_at));
  const duracionEfectiva = tLast - tFirst;
  if (!Number.isFinite(tFirst) || !Number.isFinite(tLast) || duracionEfectiva <= 0) return null;

  const apply = (ev: LifeEvRow, life: { my: number; opp: number }) => {
    const pid = String(ev.participant_id);
    if (pid === myPid) life.my = Number(ev.resulting_life);
    else life.opp = Number(ev.resulting_life);
  };

  const life = { my: 20, opp: 20 };
  apply(sorted[0]!, life);

  let weightedSum = 0;
  const n = sorted.length;
  for (let i = 0; i < n - 1; i++) {
    const durI = parseEventMs(String(sorted[i + 1]!.occurred_at)) - parseEventMs(String(sorted[i]!.occurred_at));
    const diffI = life.my - life.opp;
    weightedSum += diffI * (durI / duracionEfectiva);
    if (i < n - 2) {
      apply(sorted[i + 1]!, life);
    }
  }

  return weightedSum;
}

/** TMP en minutos para la tabla; cálculo interno sigue en segundos. */
function formatTmpDisplay(tmpSeconds: number | null): string {
  if (tmpSeconds == null || !Number.isFinite(tmpSeconds)) return '—';
  const minutes = tmpSeconds / 60;
  if (minutes < 10) {
    return `${minutes.toFixed(1).replace('.', ',')} min`;
  }
  return `${Math.round(minutes)} min`;
}

/** Porcentaje con un decimal y coma (0–100 como fracción del total). */
function formatPctOneDecimal(fraction: number): string {
  if (!Number.isFinite(fraction)) return '0,0%';
  const pct = fraction * 100;
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

/** Porcentaje suizo (OMW%, GW%): 1 decimal si hace falta; "33%" sin coma si es entero. No usar con null: usar celda "—" explícita. */
function formatSwissPctDisplay(rate: number): string {
  if (!Number.isFinite(rate)) return '—';
  const pct = rate * 100;
  const rounded = Math.round(pct * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 1e-9) return `${Math.round(rounded)}%`;
  return `${rounded.toFixed(1).replace('.', ',')}%`;
}

function relationOne<T>(x: T | T[] | null | undefined): T | null {
  if (x == null) return null;
  return Array.isArray(x) ? (x[0] ?? null) : x;
}

/** Ronda suiza cerrada: todos los pairings de esa ronda tienen ganador oficial o empate (match_format='bo2'). */
function isSwissRoundFullyResolved(
  pairings: {
    swiss_round?: number | string | null;
    official_winner_participant_id?: string | null;
    official_draw?: boolean | null;
  }[],
  round: number
): boolean {
  const inRound = pairings.filter((pr) => Number(pr.swiss_round) === round);
  if (inRound.length === 0) return false;
  return inRound.every((pr) => pr.official_winner_participant_id != null || pr.official_draw === true);
}

/** Tamaño por cantidad y por si caben con `gap` en el peldaño (misma lógica en 1º, 2º y 3º). */
function podiumStepAvatarSize(nInStep: number): PlayerAvatarSize {
  const w = PODIUM_COL_WIDTH;
  const g = PODIUM_AVATAR_ROW_GAP;

  if (nInStep <= 1) return 'large';

  if (nInStep === 2) {
    if (w < podiumRowMinWidthPx(2, avatarOuterApprox(AVATAR_DIAM_MEDIUM), g)) return 'small';
    return 'medium';
  }

  if (nInStep <= 4) {
    if (w < podiumRowMinWidthPx(nInStep, avatarOuterApprox(AVATAR_DIAM_SMALL), g)) return 'tiny';
    return 'small';
  }

  return 'tiny';
}

/** Ciclo ~1.2s; opacidad 1 ↔ 0.3. Usa `View` (no anidar en `Text`) para que `useNativeDriver` componga bien. */
const PULSE_HALF_MS = 600;

function PulsingLiveDot() {
  const styles = useThemedStyles(createStyles);
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.3, duration: PULSE_HALF_MS, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: PULSE_HALF_MS, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [opacity]);
  return (
    <Animated.View style={[styles.liveDotWrap, { opacity }]} accessibilityLabel="En juego">
      <Text style={styles.liveDot}>●</Text>
    </Animated.View>
  );
}

type Bo3Footer = {
  pct20: string;
  pct21: string;
  bold20: boolean;
  bold21: boolean;
};

type EventFooterStats = { torneo: string | null; bo3: Bo3Footer | null };

const STC_ROW_H = 46;

function SwissTopcutBracketBlock({ model }: { model: SwissTopcutBracketView }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const winW = Dimensions.get('window').width;
  const totalW = Math.min(Math.max(winW - 24, 300), 540);
  const gap = Math.max(30, Math.round(totalW * 0.07));
  const finalW = Math.min(196, Math.round(totalW * 0.36));
  const semiW = Math.floor((totalW - 2 * gap - finalW) / 2);
  const cardH = STC_ROW_H * 2 + 1;
  const yTop = STC_ROW_H / 2;
  const yBot = STC_ROW_H + 1 + STC_ROW_H / 2;
  const semi1Right = semiW;
  const finalLeft = semiW + gap;
  const finalRight = semiW + gap + finalW;
  const semi2Left = finalRight + gap;
  const hStub = Math.min(20, gap * 0.42);
  const midL = semi1Right + hStub;
  const midR = semi2Left - hStub;
  const jog = 10;
  const dLeftTop = `M ${semi1Right} ${yTop} L ${midL} ${yTop} L ${midL} ${yTop + jog} L ${finalLeft} ${yTop + jog} L ${finalLeft} ${yTop}`;
  const dLeftBot = `M ${semi1Right} ${yBot} L ${midL} ${yBot} L ${midL} ${yBot - jog} L ${finalLeft} ${yBot - jog} L ${finalLeft} ${yBot}`;
  const dRightTop = `M ${semi2Left} ${yTop} L ${midR} ${yTop} L ${midR} ${yTop + jog} L ${finalRight} ${yTop + jog} L ${finalRight} ${yTop}`;
  const dRightBot = `M ${semi2Left} ${yBot} L ${midR} ${yBot} L ${midR} ${yBot - jog} L ${finalRight} ${yBot - jog} L ${finalRight} ${yBot}`;

  const finalDecided = model.finalWinnerParticipantId != null;
  const finalWinnerId = model.finalWinnerParticipantId;

  const rowHighlight = (
    slot: SwissTopcutNodeSlot,
    winnerPid: string | null,
    matchDone: boolean
  ): 'none' | 'win' | 'lose' => {
    if (slot.kind !== 'player') return 'none';
    if (!matchDone || winnerPid == null) return 'none';
    if (winnerPid === slot.participantId) return 'win';
    return 'lose';
  };

  const renderMatchRow = (
    slot: SwissTopcutNodeSlot,
    hi: 'none' | 'win' | 'lose',
    text: string,
    opts: { isTop: boolean; showCrown: boolean }
  ) => {
    const rowStyle = [
      styles.tcMatchRow,
      !opts.isTop && styles.tcMatchRowBorder,
      hi === 'win' && styles.tcMatchRowWin,
      hi === 'lose' && styles.tcMatchRowLose,
    ];
    if (slot.kind === 'placeholder') {
      return (
        <View style={rowStyle}>
          <View style={styles.tcPhAvatarSm} />
          <Text style={styles.tcMatchNamePh} numberOfLines={1} ellipsizeMode="tail">
            {slot.label}
          </Text>
        </View>
      );
    }
    return (
      <View style={rowStyle}>
        <PlayerAvatar
          userId={slot.userId}
          participantId={slot.participantId}
          size="small"
          withColorBorder={false}
        />
        <Text style={styles.tcMatchName} numberOfLines={1} ellipsizeMode="tail">
          {opts.showCrown ? `${text} 👑` : text}
        </Text>
      </View>
    );
  };

  const semiCard = (semi: SwissTopcutSemiView) => {
    const done = semi.winnerParticipantId != null;
    const topHi = rowHighlight(semi.top, semi.winnerParticipantId, done);
    const botHi = rowHighlight(semi.bottom, semi.winnerParticipantId, done);
    // Con seed válido mostramos "N°"; sin seed (0) caemos al nombre para no mostrar "0°".
    const topLabel =
      semi.top.kind === 'player' ? (semi.top.seed > 0 ? `${semi.top.seed}°` : semi.top.name) : semi.top.label;
    const botLabel =
      semi.bottom.kind === 'player'
        ? semi.bottom.seed > 0
          ? `${semi.bottom.seed}°`
          : semi.bottom.name
        : semi.bottom.label;
    return (
      <View style={[styles.tcMatchCard, { width: semiW }]}>
        {renderMatchRow(semi.top, topHi, topLabel, { isTop: true, showCrown: false })}
        {renderMatchRow(semi.bottom, botHi, botLabel, { isTop: false, showCrown: false })}
      </View>
    );
  };

  const topHiF = rowHighlight(model.finalTop, finalWinnerId, finalDecided);
  const botHiF = rowHighlight(model.finalBottom, finalWinnerId, finalDecided);
  const topTextF = model.finalTop.kind === 'player' ? model.finalTop.name : model.finalTop.label;
  const botTextF = model.finalBottom.kind === 'player' ? model.finalBottom.name : model.finalBottom.label;
  const crownTop =
    finalDecided &&
    model.finalTop.kind === 'player' &&
    finalWinnerId === model.finalTop.participantId;
  const crownBot =
    finalDecided &&
    model.finalBottom.kind === 'player' &&
    finalWinnerId === model.finalBottom.participantId;

  return (
    <View style={styles.tcSection}>
      <View style={[styles.tcBracketOuter, { width: totalW, alignSelf: 'center' }]}>
        <View style={[styles.tcHdrRow, { width: totalW }]}>
          <Text style={[styles.tcHdrCol, { width: semiW }]}>Semifinal</Text>
          <View style={{ width: gap }} />
          <Text style={[styles.tcHdrCol, { width: finalW }]}>Final</Text>
          <View style={{ width: gap }} />
          <Text style={[styles.tcHdrCol, { width: semiW }]}>Semifinal</Text>
        </View>
        <View style={[styles.tcBodyWrap, { width: totalW, height: cardH }]}>
          <Svg
            width={totalW}
            height={cardH}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Path d={dLeftTop} stroke={colors.textMuted} strokeWidth={1.25} fill="none" />
            <Path d={dLeftBot} stroke={colors.textMuted} strokeWidth={1.25} fill="none" />
            <Path d={dRightTop} stroke={colors.textMuted} strokeWidth={1.25} fill="none" />
            <Path d={dRightBot} stroke={colors.textMuted} strokeWidth={1.25} fill="none" />
          </Svg>
          <View style={[styles.tcBodyRow, { width: totalW }]}>
            {semiCard(model.semi1)}
            <View style={{ width: gap }} />
            <View style={[styles.tcMatchCard, styles.tcMatchCardFinal, { width: finalW }]}>
              {renderMatchRow(model.finalTop, topHiF, topTextF, {
                isTop: true,
                showCrown: crownTop,
              })}
              {renderMatchRow(model.finalBottom, botHiF, botTextF, {
                isTop: false,
                showCrown: crownBot,
              })}
            </View>
            <View style={{ width: gap }} />
            {semiCard(model.semi2)}
          </View>
        </View>
      </View>
    </View>
  );
}

export default function StandingsScreen({ route, navigation }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { eventId, showPodiumIntro, cup } = route.params;
  // Grupos + Copa: la misma pantalla hace de tabla por zona (por defecto) o de "Cruces de copa" (view = 'cups').
  const cupsView = route.params.view === 'cups';
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [rows, setRows] = useState<RowView[]>([]);
  const [revengeRows, setRevengeRows] = useState<RevengeRowView[]>([]);
  const [tab, setTab] = useState<'official' | 'revenge'>('official');
  const [eventFooter, setEventFooter] = useState<EventFooterStats>({ torneo: null, bo3: null });
  const [podiumState, setPodiumState] = useState<PodiumState | null>(null);
  const [swissTopcutBracketView, setSwissTopcutBracketView] = useState<SwissTopcutBracketView | null>(null);
  /** Copa (sólo llaves): alto visible del scroll, para que el cuadro ajuste el alto de sus tarjetas. */
  const [knockoutViewportH, setKnockoutViewportH] = useState(0);
  /** Copa (sólo llaves): árbol de knockout_slots + datos para pintar el cuadro. */
  const [knockoutBracket, setKnockoutBracket] = useState<{
    model: KnockoutBracketModel | null;
    names: Map<string, { userId: string; name: string }>;
    seriesMatches: { pairing_id: string; status: string | null; winner_participant_id: string | null; is_walkover: boolean | null }[];
    bo3: boolean;
    /** 2da oportunidad (0135): cuadro, ya sorteada y eliminados en su primer partido (para la lista previa al sorteo). */
    secondModel: KnockoutBracketModel | null;
    secondDrawn: boolean;
    eliminated: { id: string; userId: string; name: string }[];
  } | null>(null);
  const [secondPodiumState, setSecondPodiumState] = useState<PodiumState | null>(null);
  const [copaTab, setCopaTab] = useState<'main' | 'second'>('main');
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

  const [eventStatusStored, setEventStatusStored] = useState<string | null>(null);
  // Evento concluido trunco (sin campeón, nadie suma): no hay celebración, ni confeti.
  const [eventTruncated, setEventTruncated] = useState(false);
  const [showConfettiOnce, setShowConfettiOnce] = useState(false);
  const [competitionFormat, setCompetitionFormat] = useState<CompetitionFormat>('round_robin');
  /** Grupos + Copa (0136/0137): zonas del evento y a qué zona pertenece cada jugador; el orden dentro de la zona sale de zone_standings. */
  const [zonesTable, setZonesTable] = useState<{ zones: { id: string; name: string }[]; zoneByParticipant: Map<string, string> } | null>(null);
  const [zoneTab, setZoneTab] = useState<string | null>(null);
  /** Grupos + Copa: participantes de cada copa armada (event_tiebreak_group_participants); null mientras no existen las copas. */
  const [zonesCups, setZonesCups] = useState<{ main: Set<string>; second: Set<string> | null } | null>(null);
  /** Grupos + Copa: completitud parcial por zona (pie de cada tabla) y si Consuelo se arma (N - T >= 4). */
  const [zonesCompleteness, setZonesCompleteness] = useState<Map<string, { done: number; total: number }>>(new Map());
  const [zonesConsuelo, setZonesConsuelo] = useState(false);
  /** Grupos + Copa: posición en la zona (zone_standings) y configuración q / w / zonas, para el resalte provisorio previo al armado. */
  const [zonesRanks, setZonesRanks] = useState<Map<string, number>>(new Map());
  const [zonesCfg, setZonesCfg] = useState<{ q: number; w: number; count: number } | null>(null);
  /** Grupos + Copa: modalidad (grupos / llaves) y si hay interzonal, para el esquema bajo la tabla. */
  const [zonesModes, setZonesModes] = useState<{ match: string | null; topcut: string | null; interzonal: boolean }>({ match: null, topcut: null, interzonal: false });
  /** Grupos + Copa: la fase de grupos terminó (zones_phase_completed_at); recién ahí se muestran las tabs de copa. */
  const [zonesPhaseDone, setZonesPhaseDone] = useState(false);
  /** True cuando el evento es swiss con match_format='bo2' (competitionFormat ya viene mapeado a 'swiss' para cualquier BO; este flag distingue matices de display). */
  const [isSwissBo2, setIsSwissBo2] = useState(false);
  /** True cuando es round_robin con top_size=4: sin EG/EC (no hay BO3 en fase regular). */
  const [isRoundRobinBo1, setIsRoundRobinBo1] = useState(false);
  /** True cuando es round_robin con match_format='bo2': tabla con PTS/EG/EE/EP en vez de PG/PJ, sin % E_2-0/E_2-1. */
  const [isRoundRobinBo2, setIsRoundRobinBo2] = useState(false);
  /** round_robin con top_size=4: participantIds que disputaron el desempate por el 4to puesto (si lo hubo). */
  const [fourthPlaceDisputantIds, setFourthPlaceDisputantIds] = useState<Set<string>>(new Set());
  /** Subconjunto de fourthPlaceDisputantIds que ya perdió su partido dentro de ese desempate. */
  const [fourthPlaceEliminatedIds, setFourthPlaceEliminatedIds] = useState<Set<string>>(new Set());
  /** Suizo completado: nombre + campeón/campeona (sin otras estadísticas en el banner ni en la meta junto al banner). */
  const [swissChampionName, setSwissChampionName] = useState<string | null>(null);
  const [swissChampionHonorific, setSwissChampionHonorific] = useState<string | null>(null);
  const [eventChampionUserId, setEventChampionUserId] = useState<string | null>(null);
  const [eventChampionIsShiny, setEventChampionIsShiny] = useState(false);
  const [eventTypeStored, setEventTypeStored] = useState<string | null>(null);
  const firstRef = useRef(true);
  const standingsChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  /** Todos contra todos con empate por el 1º ya detectado (final_pending) y sin grupo de desempate: lo que hace falta para crearlo (ver el efecto de abajo). */
  const [firstPlaceTiebreakJob, setFirstPlaceTiebreakJob] = useState<{
    isBo2: boolean;
    participants: { id: string; left_event_at: string | null }[];
  } | null>(null);
  const creatingFirstPlaceRef = useRef(false);
  const firstPlaceFailedAtRef = useRef(0);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: hierarchicalHeaderBack(navigation, 'EventDetail', { eventId }, true),
    });
  }, [navigation, eventId]);

  // Copa (sólo llaves): la pantalla se llama "Cruces de copa" (el resto de los formatos conserva el
  // título del stack).
  useLayoutEffect(() => {
    if (competitionFormat === 'knockout' || (competitionFormat === 'zones_knockout' && cupsView)) {
      navigation.setOptions({ title: 'Cruces de copa' });
    }
  }, [navigation, competitionFormat, cupsView]);

  // Copa (sólo llaves): el cuadro se ve en horizontal. Se bloquea mientras la pantalla tiene el foco y
  // se restaura a vertical (la orientación de la app, ver app.json) al salir, incluso al navegar a
  // otra pantalla; al volver con el foco se vuelve a bloquear.
  // El bloqueo se aplica sólo con la pantalla en foco y se libera una única vez. Ningún setState ni
  // recarga (la suscripción en vivo sigue corriendo con la pantalla tapada) puede re-dispararlo fuera
  // del foco: el formato se lee desde un ref y todo pasa por applyLandscape/releaseLandscape.
  const knockoutRef = useRef(false);
  knockoutRef.current = competitionFormat === 'knockout' || (competitionFormat === 'zones_knockout' && cupsView);
  const landscapeLockedRef = useRef(false);
  const applyLandscape = useCallback(() => {
    if (!knockoutRef.current || landscapeLockedRef.current || !navigation.isFocused()) return;
    landscapeLockedRef.current = true;
    void requestLandscape(route.key);
  }, [navigation, route.key]);
  const releaseLandscape = useCallback(() => {
    if (!landscapeLockedRef.current) return;
    landscapeLockedRef.current = false;
    void releaseLandscapeLock(route.key);
  }, [route.key]);
  // Foco: bloquea; pérdida de foco (incluida la navegación a otra pantalla): restaura.
  useFocusEffect(
    useCallback(() => {
      applyLandscape();
      return releaseLandscape;
    }, [applyLandscape, releaseLandscape])
  );
  // El formato se conoce recién al cargar: si ya hay foco, bloquea en ese momento.
  useEffect(() => {
    if (competitionFormat === 'knockout' || (competitionFormat === 'zones_knockout' && cupsView)) applyLandscape();
  }, [competitionFormat, cupsView, applyLandscape]);
  // Al desmontar la pantalla, restaura si quedó bloqueada.
  useEffect(() => releaseLandscape, [releaseLandscape]);

  const load = useCallback(async () => {
    let swissTopcutBracketModel: SwissTopcutBracketView | null = null;
    const [partsRes, pairingsRes, eventRes, tiebreakGroupRes] = await Promise.all([
      supabase
        .from('event_participants')
        .select(
          `
          id,
          user_id,
          zone_id,
          is_shiny,
          left_event_at,
          bye_rounds,
          swiss_points,
          swiss_omw,
          swiss_gw,
          swiss_ogw,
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
        .eq('event_id', eventId)
        .eq('role', 'player'),
      supabase
        .from('pairings')
        .select(
          'id, participant_a_id, participant_b_id, official_winner_participant_id, official_draw, super_cup_winner_participant_id, revenge_cup_winner_participant_id, swiss_round, stage'
        )
        .eq('event_id', eventId),
      supabase
        .from('draft_events')
        .select(
          'status, final_pending, champion_user_id, champion_decided_by, polemica_winners, recognition_winners, turn_tracking_enabled, competition_format, top_size, match_format, event_type, topcut_format, zones_count, zone_qualifiers, zone_wildcards, zones_phase_completed_at'
        )
        .eq('id', eventId)
        .maybeSingle(),
      supabase
        .from('event_tiebreak_groups')
        .select('id, champion_user_id, status, group_type, round_number, created_at, group_origin')
        .eq('event_id', eventId)
        // Mismos estados que PairingsList/PlayerProfile (que sí muestran el cuadro).
        // El podio del evento es el de la copa principal; el de la 2da oportunidad se arma aparte (0135).
        .neq('group_origin', 'knockout_second_chance')
        .in('status', ['active', 'resolved', 'failed'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (partsRes.error || pairingsRes.error) {
      setRows([]);
      setRevengeRows([]);
      setEventFooter({ torneo: null, bo3: null });
      setPodiumState(null);
      setSwissTopcutBracketView(null);
      setSwissChampionName(null);
      setSwissChampionHonorific(null);
      setEventChampionUserId(null);
      setEventChampionIsShiny(false);
      setEventTypeStored(null);
      return;
    }

    const participants = partsRes.data ?? [];
    const infoByParticipantId = new Map<string, { userId: string; name: string }>();
    for (const p of participants as { id: string; user_id: string; users?: unknown }[]) {
      const u = relationOne(p.users) as { display_name?: string; username?: string } | null;
      infoByParticipantId.set(String(p.id), {
        userId: String(p.user_id),
        name: u?.display_name || u?.username || 'Jugador',
      });
    }
    const participantIds = participants.map((p) => p.id as string);

    const colorsRes =
      participantIds.length > 0
        ? await supabase
            .from('participant_colors')
            .select('participant_id, color, member')
            .in('participant_id', participantIds)
        : { data: [], error: null };
    if (colorsRes.error) {
      setRows([]);
      setRevengeRows([]);
      setEventFooter({ torneo: null, bo3: null });
      setPodiumState(null);
      setSwissTopcutBracketView(null);
      setSwissChampionName(null);
      setSwissChampionHonorific(null);
      setEventChampionUserId(null);
      setEventChampionIsShiny(false);
      setEventTypeStored(null);
      return;
    }
    const colorMapA: Record<string, MtgColor[]> = {};
    const colorMapB: Record<string, MtgColor[]> = {};
    for (const row of colorsRes.data ?? []) {
      const pid = row.participant_id as string;
      const mem = (row as { member?: string | null }).member;
      const map = mem === 'b' ? colorMapB : colorMapA;
      if (!map[pid]) map[pid] = [];
      map[pid].push(row.color as MtgColor);
    }
    const pairings = pairingsRes.data ?? [];
    const pairingIds = pairings.map((p) => p.id as string);

    const turnTrackOn = !!(
      eventRes.data as { turn_tracking_enabled?: boolean | null } | null
    )?.turn_tracking_enabled;
    const rawFmt = (eventRes.data as { competition_format?: string | null } | null)?.competition_format;
    // Paso 1 de la unificación (ver 0076): round_robin_bo1_top4 pasa a ser
    // competition_format='round_robin' + top_size=4. "Todos contra todos con top4" ya no es
    // un competition_format aparte — se distingue leyendo esta columna.
    const rawTopSize = (eventRes.data as { top_size?: number | null } | null)?.top_size ?? null;
    const rawMatchFormat = (eventRes.data as { match_format?: string | null } | null)?.match_format;
    const hasTop4 = rawFmt === 'round_robin' && rawTopSize === 4;
    // Los puntos ya vienen calculados por swiss_points_of (unificada en 0094) en la columna
    // swiss_points, para cualquier match_format de swiss.
    const fmt = normalizeCompetitionFormat(rawFmt);
    setCompetitionFormat(fmt);
    // isSwissBo2: antes derivaba de competition_format='swiss_bo2' (valor propio); desde 0096
    // swiss_bo2 se unificó en competition_format='swiss' + match_format='bo2'.
    setIsSwissBo2(rawFmt === 'swiss' && rawMatchFormat === 'bo2');
    // EG/EC son redundantes con PG/PJ cuando match_format='bo1' (cada enfrentamiento ES una sola
    // partida) — aplica igual con o sin top4, son ejes independientes (antes solo miraba
    // top_size=4, ocultando EG/EC de más para BO2/BO3+top4 y de menos para BO1 sin top).
    // Grupos + Copa usa la misma tabla que el todos contra todos (mismas columnas según BO1/BO2/BO3).
    const isLeagueTable = rawFmt === 'round_robin' || rawFmt === 'zones_knockout';
    setIsRoundRobinBo1(isLeagueTable && rawMatchFormat === 'bo1');
    setIsRoundRobinBo2(isLeagueTable && rawMatchFormat === 'bo2');

    // round_robin con top_size=4 (4to puesto real) O round_robin sin top (1er puesto, 0075):
    // resaltar en la tabla a quienes disputaron el desempate (si el evento tuvo uno). Query
    // dedicada e independiente de tiebreakGroupRes de arriba: con top_size=4 ese trae "el"
    // grupo más reciente por event_id (limit 1), que una vez resuelto el desempate de 4to
    // puesto queda reemplazado por el bracket real de top4 recién creado — este resaltado
    // necesita el grupo fourth_place puntualmente, exista o no todavía uno más nuevo (sin top
    // no tiene ese problema — nunca hay un grupo posterior — pero usamos la misma query
    // dedicada por consistencia).
    // Los eliminados salen de event_tiebreak_bracket_matches (filas ya jugables/resueltas), pero
    // los disputantes NO: esa tabla no tiene fila para quien tiene bye hasta que se resuelve el
    // primer partido (el patrón de "insertar recién cuando la dependencia está lista", ver
    // 0071/0072). La fuente completa de quién disputa es pending_bracket_matches — el jsonb
    // íntegro armado por computeFourthPlaceTiebreakBracket, con TODOS los participantIds
    // concretos del grupo (jugables ahora o no todavía) — no event_tiebreak_group_participants
    // (para 'fourth_place' esa tabla solo tiene el trío de posiciones 1-3 ya resueltas en
    // round_robin_fourth_place, o a todos los empatados en round_robin_first_place — cualquiera
    // de las dos alcanza igual con pending_bracket_matches, no hace falta leerla acá).
    const newFourthPlaceDisputantIds = new Set<string>();
    const newFourthPlaceEliminatedIds = new Set<string>();
    const tiebreakDisputeGroupOrigin =
      hasTop4
        ? 'round_robin_fourth_place'
        : rawFmt === 'round_robin' && rawTopSize == null
          ? 'round_robin_first_place'
          : null;
    if (tiebreakDisputeGroupOrigin) {
      // Puede haber más de una fila con este group_origin para el mismo evento: desde la Fase 3
      // del walkover, un recálculo de 1er puesto tras un abandono CIERRA (no borra) el grupo
      // viejo para preservar la evidencia de la disputa, y arma uno nuevo si el conjunto
      // recalculado sigue en empate — así que se agrega sobre TODAS las filas encontradas, no
      // solo "la" fila (round_robin_fourth_place, en cambio, sigue siendo a lo sumo una).
      const fpGroupRes = await supabase
        .from('event_tiebreak_groups')
        .select('id, pending_bracket_matches')
        .eq('event_id', eventId)
        .eq('group_origin', tiebreakDisputeGroupOrigin);
      if (!fpGroupRes.error && fpGroupRes.data && fpGroupRes.data.length > 0) {
        const groupIds: string[] = [];
        for (const g of fpGroupRes.data as { id: string; pending_bracket_matches?: unknown }[]) {
          groupIds.push(g.id);
          const pending = g.pending_bracket_matches as
            | { a?: { participantId?: string }; b?: { participantId?: string } }[]
            | null;
          for (const m of pending ?? []) {
            if (m.a?.participantId) newFourthPlaceDisputantIds.add(m.a.participantId);
            if (m.b?.participantId) newFourthPlaceDisputantIds.add(m.b.participantId);
          }
        }

        const fpBmRes = await supabase
          .from('event_tiebreak_bracket_matches')
          .select('participant_a_id, participant_b_id, winner_participant_id')
          .in('group_id', groupIds);
        if (!fpBmRes.error && fpBmRes.data) {
          for (const bm of fpBmRes.data as {
            participant_a_id: string;
            participant_b_id: string;
            winner_participant_id: string | null;
          }[]) {
            newFourthPlaceDisputantIds.add(bm.participant_a_id);
            newFourthPlaceDisputantIds.add(bm.participant_b_id);
            if (bm.winner_participant_id != null) {
              const loser =
                bm.winner_participant_id === bm.participant_a_id
                  ? bm.participant_b_id
                  : bm.participant_a_id;
              newFourthPlaceEliminatedIds.add(loser);
            }
          }
        }
      }
    }
    setFourthPlaceDisputantIds(newFourthPlaceDisputantIds);
    setFourthPlaceEliminatedIds(newFourthPlaceEliminatedIds);

    const matchesRes =
      pairingIds.length > 0
        ? await supabase
            .from('matches')
            .select('id, pairing_id, winner_participant_id, status, started_at, ended_at, match_type, tiebreak_round, is_walkover')
            .in('pairing_id', pairingIds)
        : { data: [], error: null };

    const matches = (matchesRes.data ?? []) as any[];
    const matchIds = matches.map((m) => String(m.id));

    // Copa (sólo llaves): estructura del árbol (knockout_slots) y filas jugables de cada copa (principal y
    // 2da oportunidad, 0135).
    let knockoutBracketData: typeof knockoutBracket = null;
    let secondGroupRow: PodiumTiebreakGroupRow | null = null;
    if (fmt === 'knockout' || fmt === 'zones_knockout') {
      const loadBracket = async (groupId: string | null) => {
        if (!groupId) return { model: null as KnockoutBracketModel | null, slots: [] as KnockoutSlotRow[] };
        const [slotsRes, bmRes] = await Promise.all([
          supabase
            .from('knockout_slots')
            .select(
              'id, round_key, position, participant_a_id, participant_b_id, is_bye, feeds_slot_id, feeds_as, winner_participant_id, bracket_match_id'
            )
            .eq('group_id', groupId),
          supabase
            .from('event_tiebreak_bracket_matches')
            .select('id, pairing_id, winner_participant_id')
            .eq('group_id', groupId),
        ]);
        if (slotsRes.error || bmRes.error) return { model: null as KnockoutBracketModel | null, slots: [] as KnockoutSlotRow[] };
        const slots = (slotsRes.data ?? []) as KnockoutSlotRow[];
        return {
          model: buildKnockoutBracketModel(slots, (bmRes.data ?? []) as KnockoutBracketMatchRow[]),
          slots,
        };
      };
      const [mainGrpRes, secondGrpRes] = await Promise.all([
        supabase
          .from('event_tiebreak_groups')
          .select('id')
          .eq('event_id', eventId)
          .eq('group_origin', 'knockout_bracket')
          .neq('status', 'superseded')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('event_tiebreak_groups')
          .select('id, champion_user_id, status, group_type, round_number, created_at, group_origin')
          .eq('event_id', eventId)
          .eq('group_origin', 'knockout_second_chance')
          .neq('status', 'superseded')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      const main = await loadBracket((mainGrpRes.data as { id: string } | null)?.id ?? null);
      const second = await loadBracket((secondGrpRes.data as { id: string } | null)?.id ?? null);
      secondGroupRow = (secondGrpRes.data as PodiumTiebreakGroupRow | null) ?? null;
      // Grupos + Copa: quiénes clasificaron a cada copa, tal cual quedó armado (no se recalcula en el cliente).
      if (fmt === 'zones_knockout') {
        const mainGid = (mainGrpRes.data as { id: string } | null)?.id ?? null;
        const secondGid = (secondGrpRes.data as { id: string } | null)?.id ?? null;
        const gids = [mainGid, secondGid].filter((x): x is string => !!x);
        if (mainGid && gids.length > 0) {
          const gpRes = await supabase
            .from('event_tiebreak_group_participants')
            .select('group_id, participant_id')
            .in('group_id', gids);
          const rowsGp = (gpRes.error ? [] : (gpRes.data ?? [])) as { group_id: string; participant_id: string }[];
          setZonesCups({
            main: new Set(rowsGp.filter((r) => r.group_id === mainGid).map((r) => r.participant_id)),
            second: secondGid ? new Set(rowsGp.filter((r) => r.group_id === secondGid).map((r) => r.participant_id)) : null,
          });
        } else {
          setZonesCups(null);
        }
      }
      // Eliminados en su primer partido (lista previa al sorteo de la 2da oportunidad).
      const leftIds = new Set(
        (participants as { id: string; left_event_at?: string | null }[]).filter((p) => p.left_event_at).map((p) => String(p.id))
      );
      const firstLosers = knockoutFirstMatchLosers(main.slots, leftIds);
      knockoutBracketData = {
        model: main.model,
        names: infoByParticipantId,
        seriesMatches: matches
          .filter((m) => m.match_type === 'tiebreak')
          .map((m) => ({
            pairing_id: String(m.pairing_id),
            status: m.status ?? null,
            winner_participant_id: m.winner_participant_id ?? null,
            is_walkover: m.is_walkover ?? null,
          })),
        bo3: (eventRes.data as { topcut_format?: string | null } | null)?.topcut_format === 'bo3',
        secondModel: second.model,
        secondDrawn: secondGroupRow != null,
        eliminated: firstLosers.losers.map((id) => ({
          id,
          userId: infoByParticipantId.get(id)?.userId ?? '',
          name: infoByParticipantId.get(id)?.name ?? 'Jugador',
        })),
      };
    }

    const lifeRes =
      !turnTrackOn && matchIds.length > 0
        ? await supabase
            .from('life_events')
            .select('match_id, participant_id, resulting_life, occurred_at')
            .in('match_id', matchIds)
        : { data: [], error: null };

    const officialCompletedMatchIds = matches
      .filter(
        (m: any) =>
          m.status === 'completed' &&
          (m.match_type === 'draft' || m.match_type === 'final') &&
          m.winner_participant_id != null &&
          String(m.winner_participant_id).length > 0
      )
      .map((m: any) => String(m.id));

    const turnsRes =
      turnTrackOn && officialCompletedMatchIds.length > 0
        ? await supabase
            .from('match_turns')
            .select('match_id, turn_number, life_a_after, life_b_after')
            .in('match_id', officialCompletedMatchIds)
        : { data: [], error: null };

    if (matchesRes.error || lifeRes.error || turnsRes.error) {
      setRows([]);
      setRevengeRows([]);
      setEventFooter({ torneo: null, bo3: null });
      setPodiumState(null);
      setSwissTopcutBracketView(null);
      setSwissChampionName(null);
      setSwissChampionHonorific(null);
      setEventChampionUserId(null);
      setEventChampionIsShiny(false);
      setEventTypeStored(null);
      return;
    }

    const eventStatus = eventRes.data?.status as string | undefined;
    const championUserId = (eventRes.data as { champion_user_id?: string | null } | null)?.champion_user_id ?? null;
    const championDecidedBy =
      (eventRes.data as { champion_decided_by?: string | null } | null)?.champion_decided_by ?? null;
    const polemicaWinners = ((eventRes.data as { polemica_winners?: string[] | null } | null)?.polemica_winners ??
      []) as string[];
    const recognitionWinners = ((eventRes.data as { recognition_winners?: string[] | null } | null)
      ?.recognition_winners ?? []) as string[];
    setEventTruncated(eventStatus === 'concluded' && (championUserId == null || String(championUserId).trim() === ''));
    setEventStatusStored(eventStatus ?? null);
    const finalPending = (eventRes.data as { final_pending?: boolean | null } | null)?.final_pending === true;
    let swissChampName: string | null = null;
    let swissChampHonorific: string | null = null;
    if (fmt === 'swiss' && eventStatus === 'completed' && championUserId) {
      const cp = (participants as { id: string; user_id: string; users?: unknown }[]).find(
        (p) => String(p.user_id) === String(championUserId)
      );
      if (cp) {
        const u = relationOne(
          cp.users as
            | { display_name?: string; username?: string; gender?: Gender | null }
            | { display_name?: string; username?: string; gender?: Gender | null }[]
            | null
        );
        swissChampName = u?.display_name || u?.username || 'Campeón';
        const gen = (u?.gender as Gender | null | undefined) ?? null;
        swissChampHonorific = resolveGenderedText(gen, 'campeón', 'campeona');
      }
    }
    setSwissChampionName(swissChampName);
    setSwissChampionHonorific(swissChampHonorific);
    setEventChampionUserId(
      championUserId != null && String(championUserId).trim() !== '' ? String(championUserId) : null
    );
    setEventTypeStored(
      (eventRes.data as { event_type?: string | null } | null)?.event_type ?? null
    );
    const championPart = championUserId
      ? (participants as { user_id: string; is_shiny?: boolean }[]).find(
          (p) => String(p.user_id) === String(championUserId)
        )
      : null;
    setEventChampionIsShiny(!!championPart?.is_shiny);
    const totalPairings = pairings.length;
    const resolvedPairings = pairings.filter(
      (pr: any) => pr.official_winner_participant_id != null || pr.official_draw === true
    ).length;
    let torneoLine: string | null = null;
    if (
      fmt !== 'swiss' &&
      (eventStatus === 'playing' || eventStatus === 'completed' || eventStatus === 'concluded')
    ) {
      const frac = totalPairings > 0 ? resolvedPairings / totalPairings : 0;
      torneoLine = `Completitud: ${formatPctOneDecimal(frac)} (${resolvedPairings}/${totalPairings})`;
    }

    // % E_2-0/E_2-1 es específico de BO3 (partidas individuales por pairing): en BO2 un
    // pairing siempre cierra con exactamente 2 partidas jugadas (gane o empate), así que estos
    // porcentajes no tienen sentido — se omiten para match_format='bo2'.
    let bo3Footer: Bo3Footer | null = null;
    if (rawMatchFormat !== 'bo2') {
      let bo3TwoZero = 0;
      let bo3TwoOne = 0;
      for (const pr of pairings as { id: string; official_winner_participant_id: string | null }[]) {
        if (pr.official_winner_participant_id == null) continue;
        const officialCompleted = matches.filter(
          (m: any) =>
            m.pairing_id === pr.id &&
            m.status === 'completed' &&
            (m.match_type === 'draft' || m.match_type === 'final')
        ).length;
        if (officialCompleted === 2) bo3TwoZero += 1;
        else if (officialCompleted === 3) bo3TwoOne += 1;
      }
      const bo3ClosedTotal = bo3TwoZero + bo3TwoOne;
      if (bo3ClosedTotal > 0) {
        const pct20 = formatPctOneDecimal(bo3TwoZero / bo3ClosedTotal);
        const pct21 = formatPctOneDecimal(bo3TwoOne / bo3ClosedTotal);
        let bold20 = false;
        let bold21 = false;
        if (bo3TwoZero === bo3TwoOne) {
          bold20 = true;
          bold21 = true;
        } else if (bo3TwoZero > bo3TwoOne) {
          bold20 = true;
        } else {
          bold21 = true;
        }
        bo3Footer = { pct20, pct21, bold20, bold21 };
      }
    }
    setEventFooter({ torneo: torneoLine, bo3: bo3Footer });

    // Armado de los datos de computePodium en lib/eventPodium.ts (compartido con el cierre forzado
    // de temporadas, que congela el podio asegurado de eventos inconclusos con el mismo código).
    const podiumPlayers = buildPodiumPlayers(
      participants as PodiumParticipantRow[],
      pairings as PodiumPairingRow[],
      matches as PodiumMatchRow[]
    );
    const pairingRemain = buildPairingRemain(pairings as PodiumPairingRow[]);

    let podiumTiebreakGroup: ActiveTiebreakGroupPodiumInput | null = null;
    let podiumTiebreakMatches: TiebreakMatchPodiumInput[] = [];
    let podiumBracketMatches: BracketMatchPodiumInput[] = [];
    if (!tiebreakGroupRes.error && tiebreakGroupRes.data) {
      const tb = await fetchPodiumTiebreakInputs(
        tiebreakGroupRes.data as PodiumTiebreakGroupRow,
        pairings as PodiumPairingRow[],
        matches as PodiumMatchRow[]
      );
      podiumTiebreakGroup = tb.group;
      podiumTiebreakMatches = tb.matches;
      podiumBracketMatches = tb.bracketMatches;
      if (
        (tb.groupOrigin === 'swiss_topcut' || tb.groupOrigin === 'round_robin_topcut') &&
        tb.groupParticipants &&
        tb.groupParticipants.length >= 4 &&
        podiumBracketMatches.length >= 2
      ) {
        const built = buildSwissTopcutBracketModel(tb.groupParticipants, podiumBracketMatches, infoByParticipantId);
        if (built) swissTopcutBracketModel = built;
      }
    }

    // Top 4 / Suizo + top 4 dado por concluido (0186): el podio es lo que quedó congelado en la base (puede tener el 3º
    // vacante o un 2º/3º compartido), no una proyección del bracket.
    let frozenPositions: { user_id: string; position: number }[] | null = null;
    // Copa concluida (0188): lo congelado es el podio. Principal = 1..3; Consuelo = 1001..1003 (puntos fijos 3/1/1). Si no hay
    // filas (copa trunca o anterior a la 0183) se sigue con el cálculo desde el cuadro.
    const isCopaFmt = rawFmt === 'knockout' || rawFmt === 'zones_knockout';
    let frozenConsuelo: { user_id: string; position: number }[] | null = null;
    if (
      eventStatus === 'concluded' &&
      ((rawTopSize === 4 && (rawFmt === 'round_robin' || rawFmt === 'swiss')) || isCopaFmt)
    ) {
      const posRes = await supabase.from('event_concluded_positions').select('user_id, position').eq('event_id', eventId);
      if (!posRes.error) {
        const rows = (posRes.data ?? []) as { user_id: string; position: number }[];
        if (isCopaFmt) {
          const main = rows.filter((r) => r.position < 1000);
          const cons = rows.filter((r) => r.position > 1000).map((r) => ({ ...r, position: r.position - 1000 }));
          if (main.length > 0) frozenPositions = main;
          if (cons.length > 0) frozenConsuelo = cons;
        } else {
          frozenPositions = rows;
        }
      }
    }
    setPodiumState(
      frozenPositions
        ? podiumFromPositions(podiumPlayers, frozenPositions)
        : computePodium(
        podiumPlayers,
        pairingRemain,
        participants.length,
        championUserId,
        podiumTiebreakGroup,
        podiumTiebreakMatches,
        championDecidedBy,
        polemicaWinners,
        recognitionWinners,
        podiumBracketMatches,
        rawFmt,
        rawTopSize,
        rawMatchFormat,
        eventStatus,
        // Solo si la consulta del grupo salió bien: un error de lectura no debe vaciar un podio legítimo.
        !tiebreakGroupRes.error && finalPending
      )
    );

    // Misma condición que EventDetailScreen: el grupo de desempate por el 1er puesto lo arma el cliente; acá no se depende de que alguien pase por el detalle.
    setFirstPlaceTiebreakJob(
      eventStatus === 'playing' &&
        finalPending &&
        rawFmt === 'round_robin' &&
        rawTopSize == null &&
        !(championUserId != null && String(championUserId).trim() !== '') &&
        !tiebreakGroupRes.error &&
        !tiebreakGroupRes.data
        ? {
            isBo2: rawMatchFormat === 'bo2',
            participants: (participants as { id: string; left_event_at?: string | null }[]).map((p) => ({ id: p.id, left_event_at: p.left_event_at ?? null })),
          }
        : null
    );

    // 2da oportunidad (0135): su propio podio, calculado solo con lo que se resolvió en su cuadro.
    if (frozenConsuelo) {
      setSecondPodiumState(podiumFromPositions(podiumPlayers, frozenConsuelo));
    } else if (secondGroupRow) {
      const tb2 = await fetchPodiumTiebreakInputs(
        secondGroupRow,
        pairings as PodiumPairingRow[],
        matches as PodiumMatchRow[]
      );
      setSecondPodiumState(
        computePodium(
          podiumPlayers,
          [],
          participants.length,
          null,
          tb2.group,
          tb2.matches,
          'tiebreak',
          null,
          null,
          tb2.bracketMatches,
          rawFmt,
          rawTopSize,
          rawMatchFormat,
          eventStatus
        )
      );
    } else {
      setSecondPodiumState(null);
    }

    const lifeEvents = (lifeRes.data ?? []) as LifeEvRow[];
    const lifeByMatchId = new Map<string, LifeEvRow[]>();
    for (const e of lifeEvents) {
      const mid = String(e.match_id);
      if (!lifeByMatchId.has(mid)) lifeByMatchId.set(mid, []);
      lifeByMatchId.get(mid)!.push(e);
    }

    const turnRows = (turnsRes.data ?? []) as MatchTurnRow[];
    const turnsByMatchId = new Map<string, MatchTurnRow[]>();
    for (const t of turnRows) {
      const mid = String(t.match_id);
      if (!turnsByMatchId.has(mid)) turnsByMatchId.set(mid, []);
      turnsByMatchId.get(mid)!.push(t);
    }

    const swissRoundResolved = new Map<number, boolean>();
    if (fmt === 'swiss') {
      const rounds = new Set<number>();
      for (const pr of pairings as { swiss_round?: number | string | null }[]) {
        const r = pr.swiss_round;
        if (r == null || r === '') continue;
        const n = typeof r === 'number' ? r : Number(r);
        if (Number.isFinite(n)) rounds.add(n);
      }
      for (const r of rounds) {
        swissRoundResolved.set(r, isSwissRoundFullyResolved(pairings as any, r));
      }
    }

    const rowsBuilt: RowView[] = participants.map((p: any) => {
      const pid = p.id as string;
      const u = relationOne(p.users);
      const name = u?.display_name || u?.username || 'Jugador';
      const userId = p.user_id as string;
      const colors = colorMapA[pid] ?? [];
      const memberBColors = colorMapB[pid] ?? [];
      const gender = (u?.gender as Gender | null | undefined) ?? null;

      const playerPairings = pairings.filter((pr: any) => pr.participant_a_id === pid || pr.participant_b_id === pid);
      const pairingSet = new Set(playerPairings.map((x: any) => x.id));
      const playerMatches = matches.filter((m: any) => pairingSet.has(m.pairing_id));
      const completedMatches = playerMatches.filter(
        (m: any) =>
          !!m.winner_participant_id &&
          (m.match_type === 'draft' || m.match_type === 'final')
      );
      const pg = completedMatches.filter((m: any) => m.winner_participant_id === pid).length;
      const pj = completedMatches.length;
      // swiss BO2: partidas finalizadas (sin importar si tienen ganador declarado).
      const pf = playerMatches.filter(
        (m: any) => m.match_type === 'draft' && m.status === 'completed'
      ).length;
      const eg = playerPairings.filter((pr: any) => pr.official_winner_participant_id === pid).length;
      const ec = playerPairings.filter(
        (pr: any) => pr.official_winner_participant_id != null || pr.official_draw === true
      ).length;
      // round_robin BO2: enfrentamientos empatados/perdidos y puntos (3/1/0).
      const ee = playerPairings.filter((pr: any) => pr.official_draw === true).length;
      const ep = playerPairings.filter(
        (pr: any) => pr.official_winner_participant_id != null && pr.official_winner_participant_id !== pid
      ).length;
      const pts = eg * 3 + ee;
      const inProgress = playerMatches.some(
        (m: any) =>
          m.status === 'in_progress' && (m.match_type === 'draft' || m.match_type === 'final')
      );
      const leftEventAt = (p.left_event_at as string | null) ?? null;

      const swissPoints = Number((p as { swiss_points?: number | null }).swiss_points ?? 0);
      const rawOmw = (p as { swiss_omw?: number | string | null }).swiss_omw;
      const rawGw = (p as { swiss_gw?: number | string | null }).swiss_gw;
      const rawOgw = (p as { swiss_ogw?: number | string | null }).swiss_ogw;
      const swissOmw = rawOmw != null && rawOmw !== '' ? Number(rawOmw) : null;
      const swissGw = rawGw != null && rawGw !== '' ? Number(rawGw) : null;
      const swissOgw = rawOgw != null && rawOgw !== '' ? Number(rawOgw) : null;

      const rawBye = (p as { bye_rounds?: (number | string)[] | null }).bye_rounds;
      const byeRounds = Array.isArray(rawBye)
        ? rawBye.map((x) => (typeof x === 'number' ? x : Number(x))).filter((n) => Number.isFinite(n))
        : [];
      const showCompletedByeL =
        fmt === 'swiss' &&
        byeRounds.length > 0 &&
        byeRounds.some((r) => swissRoundResolved.get(r) === true);

      const matchDmvs: number[] = [];
      const matchDmvts: number[] = [];
      for (const m of playerMatches) {
        if (m.match_type !== 'draft' && m.match_type !== 'final') continue;
        if (m.status !== 'completed') continue;
        const mid = String(m.id);
        const pr = pairings.find((x: any) => x.id === m.pairing_id);
        if (!pr) continue;
        const pa = pr.participant_a_id as string;
        const pb = pr.participant_b_id as string;
        if (pid !== pa && pid !== pb) continue;
        const opp = pid === pa ? pb : pa;
        if (turnTrackOn) {
          const tns = turnsByMatchId.get(mid) ?? [];
          const dmvtOne = computeMatchDmvt(tns, pid, pa, pb);
          if (dmvtOne != null) matchDmvts.push(dmvtOne);
        } else {
          const evs = lifeByMatchId.get(mid) ?? [];
          if (evs.length === 0) continue;
          const mdv = computeMatchDmv(evs, pid, opp);
          if (mdv != null) matchDmvs.push(mdv);
        }
      }
      const dmv =
        !turnTrackOn && matchDmvs.length > 0
          ? matchDmvs.reduce((a, b) => a + b, 0) / matchDmvs.length
          : null;
      const dmvt =
        turnTrackOn && matchDmvts.length > 0
          ? matchDmvts.reduce((a, b) => a + b, 0) / matchDmvts.length
          : null;

      // TMP: excluye walkover — started_at/ended_at de esas matches no representan tiempo de
      // juego real (se insertan en el mismo instante), así que arrastrarían el promedio a ~0.
      const durations = completedMatches
        .filter((m: any) => m.ended_at && !m.is_walkover)
        .map((m: any) => (new Date(m.ended_at as string).getTime() - new Date(m.started_at as string).getTime()) / 1000);
      const tmp =
        durations.length > 0 ? durations.reduce((a: number, b: number) => a + b, 0) / durations.length : null;

      return {
        participantId: pid,
        userId,
        name,
        colors,
        memberBColors,
        pg,
        pj,
        eg,
        ec,
        ee,
        ep,
        pts,
        pf,
        dmv,
        dmvt,
        tmp,
        swissPoints,
        swissOmw: swissOmw != null && Number.isFinite(swissOmw) ? swissOmw : null,
        swissGw: swissGw != null && Number.isFinite(swissGw) ? swissGw : null,
        swissOgw: swissOgw != null && Number.isFinite(swissOgw) ? swissOgw : null,
        showCompletedByeL,
        inProgress,
        leftEventAt,
        gender,
        giantName: (p as { giant_name?: string | null }).giant_name ?? null,
        memberBUserId: (p as { member_b_user_id?: string | null }).member_b_user_id ?? null,
      };
    });

    if (fmt === 'swiss') {
      rowsBuilt.sort((a, b) => {
        if (b.swissPoints !== a.swissPoints) return b.swissPoints - a.swissPoints;
        const oa = a.swissOmw ?? -Infinity;
        const ob = b.swissOmw ?? -Infinity;
        if (ob !== oa) return ob - oa;
        const ga = a.swissGw ?? -Infinity;
        const gb = b.swissGw ?? -Infinity;
        if (gb !== ga) return gb - ga;
        const wa = a.swissOgw ?? -Infinity;
        const wb = b.swissOgw ?? -Infinity;
        if (wb !== wa) return wb - wa;
        // Desempate FINAL determinístico: mismo criterio que el seeding del
        // bracket de top cut en maybe_advance_swiss_round (ORDER BY ...,
        // ep.user_id). Debe ser el MISMO campo y dirección en ambos lados para
        // que la tabla y el cuadro rompan el empate exacto de forma idéntica.
        return a.userId.localeCompare(b.userId);
      });
    } else if (rawFmt === 'zones_knockout') {
      // Grupos + Copa: el orden DENTRO de cada zona lo calcula el servidor (zone_standings, 0137) con la misma cascada
      // del todos contra todos y contando el interzonal en los números; las estadísticas de cada fila (PG, PJ, EG, EC,
      // en vivo...) salen de TODOS los pairings del jugador, interzonal incluido, sin listarlo como partido aparte.
      const zsRes = await supabase.rpc('zone_standings', { p_event_id: eventId });
      const zsRows = (zsRes.error ? [] : (zsRes.data ?? [])) as {
        zone_id: string;
        zone_index: number;
        zone_name: string;
        participant_id: string;
        rank_in_zone: number;
      }[];
      const zoneByParticipant = new Map<string, string>();
      const zoneList = new Map<string, { id: string; name: string; index: number }>();
      const orderKey = new Map<string, number>();
      for (const z of zsRows) {
        zoneByParticipant.set(z.participant_id, z.zone_id);
        if (!zoneList.has(z.zone_id)) zoneList.set(z.zone_id, { id: z.zone_id, name: z.zone_name, index: z.zone_index });
        orderKey.set(z.participant_id, z.zone_index * 1000 + z.rank_in_zone);
      }
      rowsBuilt.sort((a, b) => (orderKey.get(a.participantId) ?? 1e9) - (orderKey.get(b.participantId) ?? 1e9));
      const zones = [...zoneList.values()].sort((a, b) => a.index - b.index).map((z) => ({ id: z.id, name: z.name }));
      setZonesTable({ zones, zoneByParticipant });
      setZonesRanks(new Map(zsRows.map((z) => [z.participant_id, z.rank_in_zone])));
      const leftIdSet = new Set(
        (participants as { id: string; left_event_at?: string | null }[]).filter((p) => p.left_event_at).map((p) => String(p.id))
      );
      const completeness = new Map<string, { done: number; total: number }>();
      for (const z of zones) {
        completeness.set(z.id, zonePhaseCompleteness(z.id, pairings as any, zoneByParticipant, leftIdSet));
      }
      setZonesCompleteness(completeness);
      const evZ = eventRes.data as { zones_count?: number | null; zone_qualifiers?: number | null; zone_wildcards?: number | null; zones_phase_completed_at?: string | null } | null;
      setZonesPhaseDone(!!evZ?.zones_phase_completed_at);
      setZonesModes({
        match: rawMatchFormat ?? null,
        topcut: (eventRes.data as { topcut_format?: string | null } | null)?.topcut_format ?? null,
        interzonal: (pairings as { stage?: string | null }[]).some((p) => p.stage === 'interzonal'),
      });
      setZonesCfg(
        evZ?.zones_count != null && evZ?.zone_qualifiers != null
          ? { q: evZ.zone_qualifiers, w: evZ.zone_wildcards ?? 0, count: evZ.zones_count }
          : null
      );
      setZonesConsuelo(
        evZ?.zones_count != null && evZ?.zone_qualifiers != null
          ? consueloWillBeCreated(zoneByParticipant.size, evZ.zones_count, evZ.zone_qualifiers, evZ.zone_wildcards ?? 0)
          : false
      );
      setZoneTab((prev) => (prev && zones.some((z) => z.id === prev) ? prev : (zones[0]?.id ?? null)));
    } else if (rawFmt === 'round_robin') {
      // Mismo orden que decide el desempate jugable de este modo (con top_size=4: el bracket de
      // top4, ver EventDetailScreen; sin top: el desempate de 1er puesto, ver 0075): desempate
      // olímpico (head-to-head) → calidad de rivales → hash determinístico. El sort de
      // winrate+DMV de abajo NO es equivalente acá: en ambos casos eg/ec y pg/pj pueden
      // coincidir o casi coincidir entre empatados, así que el desempate real terminaba siendo
      // winrate de partidas individuales o DMV — sin relación con el criterio que realmente
      // decide el desempate/bracket, dando un orden distinto en empates (ver bug reportado).
      // cutoffPosition=0 para el caso sin top (frontera = 1er puesto); con top_size=4 no
      // importa el valor acá — solo se usa `standings`, no `cutoffTieGroup` (el cutoff real de
      // top4 lo calcula EventDetailScreen aparte).
      // Orden primario por enfrentamientos GANADOS (fase 2); BO2: por puntos (3/1/0). Los walkovers ya figuran como ganados del rival y perdidos de quien se fue (regla B).
      const isBo2 = rawMatchFormat === 'bo2';
      const standingInputs: RoundRobinStandingInput[] = buildRoundRobinStandingInputs(
        rowsBuilt.map((r) => ({ id: r.participantId, left_event_at: r.leftEventAt })),
        (pairings as any[]).map((pr) => ({
          participant_a_id: String(pr.participant_a_id),
          participant_b_id: String(pr.participant_b_id),
          official_winner_participant_id:
            pr.official_winner_participant_id != null ? String(pr.official_winner_participant_id) : null,
          official_draw: !!pr.official_draw,
        })),
        isBo2
      );
      // Cruces resueltos sólo por walkover: no cuentan para la calidad de rivales (decisión E).
      const forcedKeys = buildForcedPairingKeys(
        pairings as { id: string; participant_a_id: string; participant_b_id: string }[],
        matches as { pairing_id: string; status: string; is_walkover?: boolean | null }[]
      );
      const pairingResultsForRanking: RoundRobinPairingResult[] = (pairings as any[]).map((pr) => {
        const winnerParticipantId =
          pr.official_winner_participant_id != null ? String(pr.official_winner_participant_id) : null;
        const isDraw = winnerParticipantId == null && !!pr.official_draw;
        const winnerIsA = winnerParticipantId === String(pr.participant_a_id);
        const winnerIsB = winnerParticipantId === String(pr.participant_b_id);
        return {
          participantAId: String(pr.participant_a_id),
          participantBId: String(pr.participant_b_id),
          winnerParticipantId,
          isDraw,
          pointsA: isBo2 ? (winnerIsA ? 3 : isDraw ? 1 : 0) : winnerIsA ? 1 : 0,
          pointsB: isBo2 ? (winnerIsB ? 3 : isDraw ? 1 : 0) : winnerIsB ? 1 : 0,
          forced: forcedKeys.has(rrPairingKey(String(pr.participant_a_id), String(pr.participant_b_id))),
        };
      });
      // Orden de mérito real (head-to-head → calidad de rivales → hash), con TODOS los
      // participantes — irse no recalcula el desempate de los demás, y la propia posición de
      // quien se fue debe reflejar su mérito real, no quedar forzada al final de su propio
      // empate (confirmado en el diseño de Fase 3: el "seat" se libera, el resultado no se
      // borra). computeFinalStandingsWithTiebreakSplit no sirve para esto: filtra a quienes
      // tienen left_event_at ANTES de resolver el empate (correcto para decidir quién compite
      // por la disputa, ver EventDetailScreen/roundRobinFirstPlaceTiebreak.ts), lo que además
      // cambiaba la calidad de rivales de los que quedan activos. rankRoundRobinBo1Standings no
      // filtra por left_event_at — misma cascada de desempate, orden total, sin exclusiones.
      // Paso 3 del desempate (ciclos): winrate de partidas SIN walkovers. En BO2 no aplica.
      const gameWinrateMap = isBo2
        ? undefined
        : buildGameWinrateMap(
            rowsBuilt.map((r) => r.participantId),
            pairings as { id: string; participant_a_id: string; participant_b_id: string }[],
            matches as GameWinrateMatchInput[]
          );
      const standings = rankRoundRobinBo1Standings(standingInputs, pairingResultsForRanking, gameWinrateMap);
      const rowsById = new Map(rowsBuilt.map((r) => [r.participantId, r]));
      rowsBuilt.length = 0;
      rowsBuilt.push(...standings.map((pid) => rowsById.get(pid)).filter((r): r is RowView => r != null));
    } else {
      const winrateBO3 = (r: RowView) => (r.ec > 0 ? r.eg / r.ec : 0);
      const winrateMatches = (r: RowView) => (r.pj > 0 ? r.pg / r.pj : 0);
      rowsBuilt.sort((a, b) => {
        const wbA = winrateBO3(a);
        const wbB = winrateBO3(b);
        if (wbA !== wbB) return wbB - wbA;
        const wmA = winrateMatches(a);
        const wmB = winrateMatches(b);
        if (wmA !== wmB) return wmB - wmA;
        const av = turnTrackOn ? (a.dmvt ?? -Infinity) : (a.dmv ?? -Infinity);
        const bv = turnTrackOn ? (b.dmvt ?? -Infinity) : (b.dmv ?? -Infinity);
        return bv - av;
      });
    }
    if (rawFmt !== 'zones_knockout') {
      setZonesTable(null);
      setZonesCups(null);
    }
    setSwissTopcutBracketView(swissTopcutBracketModel);
    setKnockoutBracket(knockoutBracketData);
    setRows(rowsBuilt);

    const revengeRowsBuilt: RevengeRowView[] = participants.map((p: any) => {
      const pid = p.id as string;
      const u = relationOne(p.users);
      const name = u?.display_name || u?.username || 'Jugador';
      const userId = p.user_id as string;
      const colors = colorMapA[pid] ?? [];
      const gender = (u?.gender as Gender | null | undefined) ?? null;

      const playerPairings = pairings.filter((pr: any) => pr.participant_a_id === pid || pr.participant_b_id === pid);
      const pairingSet = new Set(playerPairings.map((x: any) => x.id));
      const playerMatches = matches.filter((m: any) => pairingSet.has(m.pairing_id));

      const revengeCompleted = playerMatches.filter(
        (m: any) => m.match_type === 'revenge' && m.status === 'completed'
      );
      const vj = revengeCompleted.length;
      const vg = revengeCompleted.filter((m: any) => m.winner_participant_id === pid).length;

      const cv = playerPairings.filter((pr: any) => pr.revenge_cup_winner_participant_id === pid).length;
      const sc = playerPairings.filter((pr: any) => pr.super_cup_winner_participant_id === pid).length;

      const inProgress = playerMatches.some(
        (m: any) => m.status === 'in_progress' && m.match_type === 'revenge'
      );
      const leftEventAt = (p.left_event_at as string | null) ?? null;

      return { participantId: pid, userId, name, colors, vg, vj, cv, sc, inProgress, leftEventAt, gender };
    });

    const revengeFiltered = revengeRowsBuilt.filter((r) => r.vj > 0);
    revengeFiltered.sort((a, b) => {
      const ra = a.vj > 0 ? a.vg / a.vj : 0;
      const rb = b.vj > 0 ? b.vg / b.vj : 0;
      if (rb !== ra) return rb - ra;
      return b.vg - a.vg;
    });
    setRevengeRows(revengeFiltered);
    if (revengeFiltered.length === 0) {
      setTab('official');
    }
  }, [eventId]);

  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      void (async () => {
        if (firstRef.current) setLoading(true);
        await load();
        if (mounted && firstRef.current) {
          setLoading(false);
          firstRef.current = false;
        }
      })();
      return () => {
        mounted = false;
      };
    }, [load])
  );

  useEffect(() => {
    if (standingsChannelRef.current) return;
    const channel = supabase
      .channel(`standings-live:${eventId}:${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, () => {
        void load();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pairings', filter: `event_id=eq.${eventId}` },
        () => {
          void load();
        }
      )
      // Grupos + Copa: el cierre de la fase de grupos (zones_phase_completed_at) refresca la pantalla sin reiniciar.
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'draft_events', filter: `id=eq.${eventId}` }, () => {
        void load();
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_tiebreak_groups',
          filter: `event_id=eq.${eventId}`,
        },
        () => {
          void load();
        }
      )
      .subscribe();
    standingsChannelRef.current = channel;
    return () => {
      void channel.unsubscribe();
      void supabase.removeChannel(channel);
      standingsChannelRef.current = null;
    };
  }, [eventId, load]);

  // Crea el desempate por el 1er puesto (idempotente en el servidor; el RPC acepta a cualquier miembro). Una sola llamada en vuelo; si falla no se
  // reintenta por 15 s y la pantalla sigue en "definiendo desempate" (no se rompe). Al terminar recarga: el grupo nuevo también llega por realtime.
  useEffect(() => {
    const job = firstPlaceTiebreakJob;
    if (!job || creatingFirstPlaceRef.current) return;
    if (Date.now() - firstPlaceFailedAtRef.current < 15000) return;
    creatingFirstPlaceRef.current = true;
    let alive = true;
    void (async () => {
      try {
        const existing = await supabase
          .from('event_tiebreak_groups')
          .select('id')
          .eq('event_id', eventId)
          .eq('group_origin', 'round_robin_first_place')
          .eq('status', 'active')
          .maybeSingle();
        if (existing.error) throw new Error(existing.error.message);
        if (!existing.data) {
          const out = await computeAndCreateFirstPlaceTiebreakGroup(eventId, job.isBo2, job.participants);
          if (out.kind === 'error') throw new Error(out.message);
          // Sin disputa real (nadie elegible): no insistir en cada recarga.
          if (out.kind === 'no_dispute') firstPlaceFailedAtRef.current = Date.now();
        }
        if (alive) await load();
      } catch (e) {
        firstPlaceFailedAtRef.current = Date.now();
        if (__DEV__) console.warn('[Standings] desempate 1er puesto', e);
      } finally {
        creatingFirstPlaceRef.current = false;
      }
    })();
    return () => {
      alive = false;
    };
  }, [firstPlaceTiebreakJob, eventId, load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  useEffect(() => {
    // Copa (y Grupos + Copa): el confeti sólo sale al llegar desde el resultado de una final (showPodiumIntro), nunca por
    // entrar al podio ni por un evento concluido (que puede no tener campeón).
    if (competitionFormat === 'knockout' || competitionFormat === 'zones_knockout') return undefined;
    if (eventStatusStored !== 'completed' && eventStatusStored !== 'concluded') return undefined;
    if (eventTruncated) return undefined;
    let cancelled = false;
    let dismissT: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const k = `confetti_seen_${eventId}`;
        const seen = await AsyncStorage.getItem(k);
        if (cancelled || seen != null) return;
        setShowConfettiOnce(true);
        await AsyncStorage.setItem(k, '1');
        dismissT = setTimeout(() => {
          if (!cancelled) setShowConfettiOnce(false);
        }, 4500);
      } catch {
        // ignore storage errors
      }
    })();
    return () => {
      cancelled = true;
      if (dismissT) clearTimeout(dismissT);
    };
  }, [eventId, eventStatusStored, competitionFormat, eventTruncated]);

  // Copa: navegación desde el resultado de una final -> la copa de ESA final queda seleccionada.
  useEffect(() => {
    if (!cup) return;
    setCopaTab(cup === 'second' ? 'second' : 'main');
    navigation.setParams({ eventId, cup: undefined });
  }, [cup, eventId, navigation]);

  useEffect(() => {
    if (!showPodiumIntro) return;
    const isCupFmt = competitionFormat === 'knockout' || competitionFormat === 'zones_knockout';
    if (!isCupFmt && eventStatusStored !== 'completed' && eventStatusStored !== 'concluded') return;
    if (eventTruncated) {
      navigation.setParams({ eventId, showPodiumIntro: undefined });
      return;
    }
    let cancelled = false;
    setShowConfettiOnce(true);
    void (async () => {
      try {
        await AsyncStorage.setItem(`confetti_seen_${eventId}`, '1');
      } catch {
        // ignore
      }
    })();
    navigation.setParams({ eventId, showPodiumIntro: undefined });
    const t = setTimeout(() => {
      if (!cancelled) setShowConfettiOnce(false);
    }, 4500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [showPodiumIntro, eventStatusStored, competitionFormat, eventId, navigation, eventTruncated]);

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  const winW = Dimensions.get('window').width;

  // ps / isMainCup: la Copa tiene dos podios (principal y 2da oportunidad, 0135); el campeón del evento
  // (brillo del shiny) es solo el de la principal.
  const renderPedestalColumn = (
    rank: 1 | 2 | 3,
    baseH: number,
    bgColor: string,
    ps: PodiumState | null = podiumState,
    isMainCup = true
  ) => {
    if (!ps) return null;
    const step =
      ps.steps.find((s) => s.rank === rank) ??
      ({
        rank,
        players: [],
        topPlayerOnStool: null,
      } as (typeof ps.steps)[number]);
    const players = step.players;
    const stoolId = step.topPlayerOnStool;
    const cnt = players.length;
    const avatarSize = cnt > 0 ? podiumStepAvatarSize(cnt) : ('large' as PlayerAvatarSize);
    const avatarBorder = cnt <= 1 ? 3 : 2;

    const isCompactStep = cnt >= 5;
    const compactBorder = 1;
    const compactNativeOuter = AVATAR_DIAM_TINY + 2 * compactBorder;
    const compactFitMax =
      cnt > 1
        ? Math.floor((PODIUM_COL_WIDTH - (cnt - 1) * PODIUM_AVATAR_ROW_GAP) / cnt)
        : compactNativeOuter;
    const compactOuter = Math.max(12, Math.min(20, compactFitMax));
    const compactScale = compactOuter / compactNativeOuter;

    const renderOneAvatar = (pl: (typeof players)[number]) => {
      const isEventChampion =
        rank === 1 &&
        isMainCup &&
        eventChampionUserId != null &&
        String(pl.userId) === String(eventChampionUserId);
      const showChampionShinyAnim = isEventChampion && eventChampionIsShiny;
      // Género del jugador de este puesto (rows ya lo trae); sin fila (p. ej. cruces de Copa) queda masculino.
      const plGender = rows.find((r) => r.participantId === pl.participantId)?.gender ?? null;

      return (
        <TouchableOpacity
          key={pl.participantId}
          activeOpacity={0.75}
          style={[styles.podiumPlayerStack, styles.podiumAvatarCol]}
          onPress={() =>
            navigation.navigate('PlayerProfileInEvent', {
              eventId,
              participantId: pl.participantId,
              from: 'Standings',
            })
          }
        >
          {isEventChampion ? (
            <Text style={styles.podiumCrownMark} accessibilityLabel={`${genderedWord(plGender, 'champion', { capitalize: true })} del evento`}>
              👑
            </Text>
          ) : null}
          {isCompactStep ? (
            <View
              style={{
                width: compactOuter,
                height: compactOuter,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View style={{ transform: [{ scale: compactScale }] }}>
                <PlayerAvatar
                  userId={pl.avatarUserId}
                  participantId={pl.participantId}
                  size="tiny"
                  withColorBorder
                  borderWidth={compactBorder}
                  showShinyAnimation={showChampionShinyAnim}
                />
              </View>
            </View>
          ) : eventTypeStored === 'two_headed_giant' && pl.memberBUserId ? (
            <View style={{ flexDirection: 'row' }}>
              <PlayerAvatar
                userId={pl.avatarUserId}
                participantId={pl.participantId}
                size="small"
                withColorBorder
                borderWidth={avatarBorder}
                showShinyAnimation={showChampionShinyAnim}
                giantSide="left"
              />
              <PlayerAvatar
                userId={pl.memberBUserId}
                participantId={pl.participantId}
                isMemberB
                size="small"
                withColorBorder
                borderWidth={avatarBorder}
                giantSide="right"
                style={{ marginLeft: -8 }}
              />
            </View>
          ) : (
            <PlayerAvatar
              userId={pl.avatarUserId}
              participantId={pl.participantId}
              size={avatarSize}
              withColorBorder
              borderWidth={avatarBorder}
              showShinyAnimation={showChampionShinyAnim}
            />
          )}
          {(pl.onStool === true || stoolId === pl.participantId) ? (
            <Text style={styles.podiumStoolMark} accessibilityLabel={`${plGender === 'female' ? 'Primera' : 'Primero'} sobre el banquito`}>
              🪑
            </Text>
          ) : null}
        </TouchableOpacity>
      );
    };

    return (
      <View key={rank} style={styles.podiumCol}>
        <View style={styles.podiumAvatarArea}>
          {cnt === 0 ? (
            <View style={styles.podiumAvatarSpacer} />
          ) : (
            <View style={styles.podiumAvatarRow}>{players.map(renderOneAvatar)}</View>
          )}
        </View>
        <View style={[styles.podiumBaseBlock, { height: baseH, backgroundColor: bgColor }]}>
          <Text style={[styles.podiumBaseRank, rank === 3 && styles.podiumBaseRankLight]}>{rank}</Text>
        </View>
      </View>
    );
  };

  const buildPodiumBlock = (ps: PodiumState | null, title: string | null, isMainCup: boolean, needTop2 = false) => {
    // Podio de una copa (needTop2): se arma por puesto resuelto, así que alcanza con que figure alguno (por ejemplo el 3º
    // cuando la final todavía no se jugó); los puestos que faltan quedan vacíos y no hay campeón inventado.
    const filled =
      ps != null &&
      (needTop2
        ? ps.steps.some((s) => s.players.length > 0)
        : (ps.steps.find((s) => s.rank === 1)?.players.length ?? 0) > 0);
    if (ps?.definingTiebreak) {
      return (
        <View style={styles.podiumSection}>
          <Text style={styles.podiumDefining}>{PODIUM_DEFINING_TIEBREAK_TEXT}</Text>
        </View>
      );
    }
    if (!ps || !filled) return null;
    return (
      <View style={styles.podiumSection}>
        {title ? <Text style={styles.podiumTitle}>{title}</Text> : null}
        <View style={styles.podiumArena}>
          <View style={styles.podiumCenterRow}>
            {/* Fondos del podio (plata/oro/bronce): contenido, iguales en ambos modos. */}
            {renderPedestalColumn(2, 90, '#D1D5DB', ps, isMainCup)}
            {renderPedestalColumn(1, 124, '#FCD34D', ps, isMainCup)}
            {renderPedestalColumn(3, 70, '#B45309', ps, isMainCup)}
          </View>
        </View>
      </View>
    );
  };

  const podiumBlock = buildPodiumBlock(podiumState, null, true);

  // Copa (sólo llaves): no hay tabla de liga (sería una tabla en cero). Se muestran los podios y el
  // cuadro de llaves simétrico (knockout_slots) de cada copa.
  const renderCopaBracket = (model: KnockoutBracketModel) =>
    knockoutBracket ? (
      <KnockoutBracket
        model={model}
        names={knockoutBracket.names}
        bo3={knockoutBracket.bo3}
        viewportHeight={knockoutViewportH}
        seriesWins={(pairingId, participantId) =>
          pairingId == null
            ? 0
            : countSeriesWins(
                knockoutBracket.seriesMatches.filter((m) => m.pairing_id === pairingId),
                participantId
              )
        }
        onPressMatch={(node: KnockoutNode) => {
          if (!node.pairingId) return;
          navigation.navigate('PairingDetail', {
            pairingId: node.pairingId,
            fromTab: 'official',
            fromStandings: true,
            ...(node.bracketMatchId ? { bracketMatchId: node.bracketMatchId } : {}),
          });
        }}
      />
    ) : null;
  // Hay pestañas (Copa Prima | Copa 2da chance) sólo si la 2da chance ya se sorteó.
  // Grupos + Copa: Consuelo se muestra si se va a armar (N - T >= 4) o ya existe.
  const showSecondTab =
    competitionFormat === 'zones_knockout'
      ? zonesPhaseDone && (zonesConsuelo || (knockoutBracket?.secondDrawn ?? false))
      : knockoutBracket != null && knockoutBracket.secondDrawn;
  const selectedCup: 'main' | 'second' = showSecondTab ? copaTab : 'main';
  // Grupos + Copa: una tabla por zona (tabs Grupo A, B, ...), la de la zona elegida con las filas ya ordenadas.
  // Resalte y leyenda de copas: sólo con la fase de grupos cerrada (zones_phase_completed_at) y los grupos de llaves armados.
  // Antes del armado el resalte es provisorio y por zona (sólo zonas con todos sus enfrentamientos cerrados); con las copas
  // armadas manda la membresía de los grupos de llaves.
  const provisionalCups = (() => {
    if (!zonesTable || zonesCups != null || !zonesCfg) return new Map<string, 'main' | 'second'>();
    const byZone = new Map<string, { participantId: string; rank: number }[]>();
    for (const [pid, zid] of zonesTable.zoneByParticipant) {
      if (!byZone.has(zid)) byZone.set(zid, []);
      byZone.get(zid)!.push({ participantId: pid, rank: zonesRanks.get(pid) ?? 1e9 });
    }
    return provisionalCupHighlights({
      zones: zonesTable.zones.map((z) => {
        const c = zonesCompleteness.get(z.id);
        return { complete: !!c && c.total > 0 && c.done >= c.total, players: byZone.get(z.id) ?? [] };
      }),
      qualifiers: zonesCfg.q,
      wildcards: zonesCfg.w,
      playerCount: zonesTable.zoneByParticipant.size,
      zonesCount: zonesCfg.count,
    });
  })();
  const highlightOf = (pid: string) => (zonesTable ? cupHighlightOf(zonesCups, provisionalCups, pid) : null);
  const visibleRows = zonesTable ? rows.filter((r) => zonesTable.zoneByParticipant.get(r.participantId) === zoneTab) : rows;
  const visibleHighlights = visibleRows.map((r) => highlightOf(r.participantId));
  const cupsActive = visibleHighlights.some((h) => h != null);
  const legendMain = visibleHighlights.includes('main');
  const legendSecond = zonesCups != null ? cupsActive && !!zonesCups.second : visibleHighlights.includes('second');

  if (competitionFormat === 'knockout' || (competitionFormat === 'zones_knockout' && cupsView)) {
    return (
      <View style={styles.screenRoot}>
        {showConfettiOnce ? (
          <View pointerEvents="none" style={styles.confettiOverlay}>
            <ConfettiCannon count={150} origin={{ x: Math.max(80, winW / 2), y: -6 }} fadeOut />
          </View>
        ) : null}
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          onLayout={(e) => setKnockoutViewportH(Math.round(e.nativeEvent.layout.height))}
        >
          {/* Orden: pestañas de copa, podio de la copa elegida (con 1er y 2do definidos) y su cuadro. */}
          {showSecondTab ? (
            <View style={styles.tabsRow}>
              <TouchableOpacity style={styles.tabBtn} onPress={() => setCopaTab('main')} activeOpacity={0.7}>
                <Text style={[styles.tabLabel, selectedCup === 'main' && styles.tabLabelActive]}>{cupPrimaName(venueName)}</Text>
                <View style={[styles.tabUnderline, selectedCup !== 'main' && styles.tabUnderlineHidden]} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.tabBtn} onPress={() => setCopaTab('second')} activeOpacity={0.7}>
                <Text style={[styles.tabLabel, selectedCup === 'second' && styles.tabLabelActive]}>{CUP_CONSUELO_NAME}</Text>
                <View style={[styles.tabUnderline, selectedCup !== 'second' && styles.tabUnderlineHidden]} />
              </TouchableOpacity>
            </View>
          ) : null}
          {selectedCup === 'second'
            ? buildPodiumBlock(secondPodiumState, null, false, true)
            : buildPodiumBlock(podiumState, null, true, true)}
          {selectedCup === 'second' && knockoutBracket?.secondModel ? (
            renderCopaBracket(knockoutBracket.secondModel)
          ) : selectedCup === 'main' && knockoutBracket?.model ? (
            renderCopaBracket(knockoutBracket.model)
          ) : (
            <Text style={styles.knockoutNotice}>
              {competitionFormat === 'zones_knockout'
                ? zonesPhaseDone
                  ? 'Mata-mata en preparación'
                  : 'Se definen al terminar la fase de grupos'
                : 'El mata-mata se sortea al finalizar el draft'}
            </Text>
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.screenRoot}>
      {showConfettiOnce ? (
        <View pointerEvents="none" style={styles.confettiOverlay}>
          <ConfettiCannon count={150} origin={{ x: Math.max(80, winW / 2), y: -6 }} fadeOut />
        </View>
      ) : null}
      <ScrollView style={styles.container} contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      {competitionFormat === 'zones_knockout' ? null : podiumBlock}
      {revengeRows.length > 0 ? (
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

      {tab === 'official' ? (
        <>
          {zonesTable && zonesTable.zones.length > 0 ? (
            <View style={styles.tabsRow}>
              {zonesTable.zones.map((z) => (
                <TouchableOpacity key={z.id} style={styles.tabBtn} onPress={() => setZoneTab(z.id)} activeOpacity={0.7}>
                  <Text style={[styles.tabLabel, zoneTab === z.id && styles.tabLabelActive]}>{'Grupo ' + z.name}</Text>
                  <View style={[styles.tabUnderline, zoneTab !== z.id && styles.tabUnderlineHidden]} />
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          <View style={styles.header}>
            <Text style={[styles.cell, styles.playerCol]}>Jugador</Text>
            {competitionFormat === 'swiss' ? (
              <>
                <Text style={[styles.cell, styles.statCol]}>Pts</Text>
                <Text style={[styles.cell, styles.swissPctCol]}>OMW%</Text>
                <Text style={[styles.cell, styles.swissPctCol]}>GW%</Text>
                {isSwissBo2 ? (
                  <Text style={[styles.cell, styles.statCol]}>PF</Text>
                ) : null}
              </>
            ) : isRoundRobinBo2 ? (
              <>
                <Text style={[styles.cell, styles.statCol]}>Pts</Text>
                <Text style={[styles.cell, styles.statCol]}>EG</Text>
                <Text style={[styles.cell, styles.statCol]}>EE</Text>
                <Text style={[styles.cell, styles.statCol]}>EP</Text>
              </>
            ) : (
              <>
                <Text style={[styles.cell, styles.statCol]}>PG</Text>
                <Text style={[styles.cell, styles.statCol]}>PJ</Text>
                {!isRoundRobinBo1 ? (
                  <>
                    <Text style={[styles.cell, styles.statCol]}>EG</Text>
                    <Text style={[styles.cell, styles.statCol]}>EC</Text>
                  </>
                ) : null}
              </>
            )}
            <Text style={[styles.cell, styles.tmpCol]}>TMP</Text>
          </View>
          {visibleRows.map((r) => {
            const isFourthPlaceDisputant = fourthPlaceDisputantIds.has(r.participantId);
            const isFourthPlaceEliminated = isFourthPlaceDisputant && fourthPlaceEliminatedIds.has(r.participantId);
            return (
            <TouchableOpacity
              key={r.participantId}
              style={[
                styles.row,
                isFourthPlaceDisputant ? styles.rowFourthPlaceDispute : null,
                r.leftEventAt ? styles.rowLeftEvent : null,
                cupsActive ? styles.rowCupBar : null,
                highlightOf(r.participantId) === 'main' ? styles.rowCupMain : null,
                highlightOf(r.participantId) === 'second' ? styles.rowCupConsuelo : null,
              ]}
              activeOpacity={0.7}
              onPress={() =>
                navigation.navigate('PlayerProfileInEvent', {
                  eventId,
                  participantId: r.participantId,
                  from: 'Standings',
                })
              }
            >
              <View style={[styles.rowContent, isFourthPlaceEliminated ? styles.rowContentDimmed : null]}>
              <View style={[styles.playerCell, styles.playerCol]}>
                {eventTypeStored === 'two_headed_giant' ? (
                  <View style={styles.giantAvatarPairStandings}>
                    <View style={{ alignItems: 'center' }}>
                      <PlayerAvatar
                        userId={r.userId}
                        participantId={r.participantId}
                        size="tiny"
                        withColorBorder={false}
                      />
                      <ColorFlag colors={r.colors} />
                    </View>
                    {r.memberBUserId ? (
                      <View style={{ alignItems: 'center' }}>
                        <PlayerAvatar
                          userId={r.memberBUserId}
                          participantId={r.participantId}
                          isMemberB
                          size="tiny"
                          withColorBorder={false}
                        />
                        <ColorFlag colors={r.memberBColors} />
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <PlayerAvatar
                    userId={r.userId}
                    participantId={r.participantId}
                    size="tiny"
                    withColorBorder={false}
                    style={styles.standingsAvatar}
                  />
                )}
                <View style={styles.playerNameRow}>
                  <View style={styles.playerNameInner}>
                    {r.inProgress ? <PulsingLiveDot /> : null}
                    <View style={styles.playerNameWithByeRow}>
                      <Text style={styles.playerNameSwiss} numberOfLines={1}>
                        {eventTypeStored === 'two_headed_giant'
                          ? (r.giantName ?? r.name)
                          : r.name}
                        {r.leftEventAt ? ' *' : ''}
                      </Text>
                      {competitionFormat === 'swiss' && r.showCompletedByeL ? (
                        <Text style={styles.byeLMark}>L</Text>
                      ) : null}
                    </View>
                  </View>
                  {eventTypeStored !== 'two_headed_giant' ? <ColorFlag colors={r.colors} /> : null}
                </View>
              </View>
              {competitionFormat === 'swiss' ? (
                <>
                  <Text style={[styles.cell, styles.statCol]}>{r.swissPoints}</Text>
                  <Text style={[styles.cell, styles.swissPctCol]}>
                    {r.swissOmw == null ? '—' : formatSwissPctDisplay(r.swissOmw)}
                  </Text>
                  <Text style={[styles.cell, styles.swissPctCol]}>
                    {r.swissGw == null ? '—' : formatSwissPctDisplay(r.swissGw)}
                  </Text>
                  {isSwissBo2 ? (
                    <Text style={[styles.cell, styles.statCol]}>{r.pf}</Text>
                  ) : null}
                </>
              ) : isRoundRobinBo2 ? (
                <>
                  <Text style={[styles.cell, styles.statCol]}>{r.pts}</Text>
                  <Text style={[styles.cell, styles.statCol]}>{r.eg}</Text>
                  <Text style={[styles.cell, styles.statCol]}>{r.ee}</Text>
                  <Text style={[styles.cell, styles.statCol]}>{r.ep}</Text>
                </>
              ) : (
                <>
                  <Text style={[styles.cell, styles.statCol]}>{r.pg}</Text>
                  <Text style={[styles.cell, styles.statCol]}>{r.pj}</Text>
                  {!isRoundRobinBo1 ? (
                    <>
                      <Text style={[styles.cell, styles.statCol]}>{r.eg}</Text>
                      <Text style={[styles.cell, styles.statCol]}>{r.ec}</Text>
                    </>
                  ) : null}
                </>
              )}
              <Text style={[styles.cell, styles.tmpCol]} numberOfLines={1}>
                {formatTmpDisplay(r.tmp)}
              </Text>
              </View>
            </TouchableOpacity>
            );
          })}
        </>
      ) : (
        <>
          <View style={styles.header}>
            <Text style={[styles.cell, styles.playerCol]}>Jugador</Text>
            <Text style={[styles.cell, styles.statCol]}>VG</Text>
            <Text style={[styles.cell, styles.statCol]}>VJ</Text>
            <Text style={[styles.cell, styles.statCol]}>CV</Text>
            <Text style={[styles.cell, styles.statCol]}>SC</Text>
          </View>
          {revengeRows.map((r) => (
            <TouchableOpacity
              key={r.participantId}
              style={styles.row}
              activeOpacity={0.7}
              onPress={() =>
                navigation.navigate('PlayerProfileInEvent', {
                  eventId,
                  participantId: r.participantId,
                  from: 'Standings',
                })
              }
            >
              <View style={[styles.playerCell, styles.playerCol]}>
                <PlayerAvatar
                  userId={r.userId}
                  participantId={r.participantId}
                  size="tiny"
                  withColorBorder={false}
                  style={styles.standingsAvatar}
                />
                <View style={styles.playerNameRow}>
                  <View style={styles.playerNameInner}>
                    {r.inProgress ? <PulsingLiveDot /> : null}
                    <Text style={styles.playerName} numberOfLines={2}>
                      {r.name}
                    </Text>
                  </View>
                  <ColorFlag colors={r.colors} />
                </View>
              </View>
              <Text style={[styles.cell, styles.statCol]}>{r.vg}</Text>
              <Text style={[styles.cell, styles.statCol]}>{r.vj}</Text>
              <Text style={[styles.cell, styles.statCol]}>{r.cv}</Text>
              <Text style={[styles.cell, styles.statCol]}>{r.sc}</Text>
            </TouchableOpacity>
          ))}
        </>
      )}

      <View style={styles.legendLiveRow}>
        <View style={styles.legendCupItem}>
          <Text style={styles.legendStaticDot}>●</Text>
          <Text style={styles.legendLiveCaption}>En juego</Text>
        </View>
        {tab === 'official' && cupsActive ? (
          <>
            {legendMain ? (
              <View style={styles.legendCupItem}>
                <View style={[styles.legendSwatch, styles.legendSwatchMain]} />
                <Text style={styles.legendLiveCaption}>{cupPrimaName(venueName)}</Text>
              </View>
            ) : null}
            {legendSecond ? (
              <View style={styles.legendCupItem}>
                <View style={[styles.legendSwatch, styles.legendSwatchConsuelo]} />
                <Text style={styles.legendLiveCaption}>{CUP_CONSUELO_NAME}</Text>
              </View>
            ) : null}
          </>
        ) : null}
      </View>
      {tab === 'official' && zonesTable ? (
        (() => {
          const c = zoneTab ? zonesCompleteness.get(zoneTab) : null;
          if (!c || c.total === 0) return null;
          return (
            <View style={styles.tourneyMeta}>
              <View style={styles.tourneyMetaRow}>
                <Text style={[styles.tourneyMetaLine, styles.tourneyMetaLeft]}>
                  {`Completitud: ${formatPctOneDecimal(c.done / c.total)} (${c.done}/${c.total})`}
                </Text>
              </View>
            </View>
          );
        })()
      ) : null}
      {tab === 'official' && !zonesTable &&
      (eventFooter.torneo ||
        (eventFooter.bo3 && !isRoundRobinBo1 && !(competitionFormat === 'swiss' && swissChampionName))) ? (
        <View style={styles.tourneyMeta}>
          <View style={styles.tourneyMetaRow}>
            {eventFooter.torneo ? (
              <Text style={[styles.tourneyMetaLine, styles.tourneyMetaLeft]}>{eventFooter.torneo}</Text>
            ) : (
              <View style={styles.tourneyMetaLeftSpacer} />
            )}
            {eventFooter.bo3 && !isRoundRobinBo1 && !(competitionFormat === 'swiss' && swissChampionName) ? (
              <Text style={styles.tourneyMetaRight}>
                <Text style={eventFooter.bo3.bold20 ? styles.tourneyMetaBo3Bold : styles.tourneyMetaBo3Norm}>
                  E_2-0: {eventFooter.bo3.pct20}
                </Text>
                <Text style={styles.tourneyMetaBo3Sep}>{'  '}</Text>
                <Text style={eventFooter.bo3.bold21 ? styles.tourneyMetaBo3Bold : styles.tourneyMetaBo3Norm}>
                  E_2-1: {eventFooter.bo3.pct21}
                </Text>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {(() => {
        const footnoteOfficial = '* Se fue antes de completar sus enfrentamientos';
        const segments: string[] =
          tab === 'official'
            ? competitionFormat === 'swiss'
              ? isSwissBo2
                ? 'Pts: Puntos (victoria=3, empate=1, bye=2) · OMW%: Rendimiento medio de los rivales (mín. 33%) · GW%: Porcentaje de partidas individuales ganadas · PF: Partidas individuales finalizadas · TMP: Tiempo Medio por Partida'.split(' · ')
                : 'Pts: Puntos suizos · OMW%: Porcentaje de victorias en enfrentamientos de los rivales (mín. 33% por rival) · GW%: Porcentaje de partidas oficiales ganadas · TMP: Tiempo Medio por Partida'.split(' · ')
              : isRoundRobinBo2
                ? 'Pts: Puntos (victoria=3, empate=1, derrota=0) · EG: Enfrentamientos Ganados · EE: Enfrentamientos Empatados · EP: Enfrentamientos Perdidos · TMP: Tiempo Medio por Partida'.split(
                    ' · '
                  )
                : [
                  ...'PG: Partidas Ganadas · PJ: Partidas Jugadas · EG: Enfrentamientos Ganados (BO3) · EC: Enfrentamientos Completados · TMP: Tiempo Medio por Partida'.split(' · '),
                  'E_2-0: Porcentaje de Enfrentamientos definidos en 2 partidas',
                  'E_2-1: Porcentaje de Enfrentamientos definidos en 3 partidas',
                  // round_robin con top_size=4: sin métricas de BO3 en la fase regular.
                ].filter(
                  (s) =>
                    !isRoundRobinBo1 ||
                    !(s.startsWith('EG:') || s.startsWith('EC:') || s.startsWith('E_2-0:') || s.startsWith('E_2-1:'))
                )
            : 'VG: Venganzas Ganadas · VJ: Venganzas Jugadas Completadas · CV: Copas Venganza ganadas · SC: Súper Copas ganadas'.split(
                ' · '
              );
        return (
          <>
            <View style={styles.legendWrap}>
              {segments.map((segment, i) => (
                <Text key={i} style={styles.legendSegment}>
                  {tab === 'official' && (competitionFormat === 'swiss' || isRoundRobinBo2)
                    ? `· ${segment}`
                    : i > 0
                      ? `· ${segment}`
                      : segment}
                </Text>
              ))}
            </View>
            {tab === 'official' ? <Text style={styles.legendFootnote}>{footnoteOfficial}</Text> : null}
          </>
        );
      })()}
      {tab === 'official' && zonesTable && zonesCfg && zonesTable.zones.length > 0
        ? (() => {
            // Esquema informativo de la competencia (mismo componente del sorteo): visible desde que los grupos están sorteados.
            const N = zonesTable.zoneByParticipant.size;
            const sizes = zonesTable.zones.map((z) => {
              let n = 0;
              for (const zid of zonesTable.zoneByParticipant.values()) if (zid === z.id) n += 1;
              return n;
            });
            const base = buildZoneOption(N, zonesCfg.count, zonesCfg.q, zonesCfg.w, zonesModes.interzonal);
            // consueloSize / consueloCreated ya vienen de buildZoneOption: M = min(N - T, 16), se arma con M >= 4.
            const option = { ...base, zoneSizes: sizes, interzonal: zonesModes.interzonal };
            const names = { prima: cupPrimaName(venueName), consuelo: CUP_CONSUELO_NAME };
            const fmtLabel = (f: string | null) => (f === 'bo1' || f === 'bo2' || f === 'bo3' ? f.toUpperCase() : '—');
            return (
              <>
              <View style={styles.schemaDivider} />
              <Text style={styles.schemaHeading}>Modalidad de clasificación</Text>
              <View style={styles.schemaBlock}>
                <Text style={styles.schemaLine}>{zoneFormatLine(fmtLabel(zonesModes.match), fmtLabel(zonesModes.topcut))}</Text>
                <ZonesSchema option={option} names={names} />
                <Text style={styles.schemaLine}>{zoneQualifiersToCupText(option, names)}</Text>
                {option.consueloCreated ? <Text style={styles.schemaLine}>{zoneConsueloTotalText(option.consueloSize, names)}</Text> : null}
              </View>
              </>
            );
          })()
        : null}
      {tab === 'official' && swissTopcutBracketView ? (
        <SwissTopcutBracketBlock model={swissTopcutBracketView} />
      ) : null}
    </ScrollView>
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    screenRoot: { flex: 1, backgroundColor: c.background },
    swissChampionBanner: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 4,
      alignItems: 'center',
    },
    swissChampionBannerText: { fontSize: 17, fontWeight: '800', color: c.text, textAlign: 'center' },
    confettiOverlay: {
      ...StyleSheet.absoluteFill,
      zIndex: 40,
      elevation: 12,
    },
    podiumSection: { marginBottom: 18 },
    podiumArena: {
      minHeight: 168,
      marginBottom: 4,
      justifyContent: 'flex-end',
    },
    podiumCenterRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'center',
      gap: 10,
      paddingHorizontal: 4,
    },
    podiumCol: {
      flexDirection: 'column',
      justifyContent: 'flex-end',
      alignItems: 'center',
      width: PODIUM_COL_WIDTH,
    },
    podiumAvatarArea: {
      width: '100%',
      justifyContent: 'flex-end',
      alignItems: 'stretch',
      minHeight: 112,
      marginBottom: 2,
    },
    podiumAvatarSpacer: { minHeight: 112 },
    podiumAvatarRow: {
      flexDirection: 'row',
      flexWrap: 'nowrap',
      justifyContent: 'center',
      alignItems: 'flex-end',
      gap: PODIUM_AVATAR_ROW_GAP,
      width: '100%',
    },
    podiumPlayerStack: { flexShrink: 0, alignItems: 'center' },
    podiumAvatarCol: { flexDirection: 'column', alignItems: 'center' },
    podiumCrownMark: { fontSize: 14, lineHeight: 16, marginBottom: 2 },
    podiumStoolMark: { fontSize: 12, lineHeight: 14, marginTop: 2 },
    // Peldaños del podio y su numeral: colores de contenido (oro/plata/bronce), fijos en ambos modos.
    podiumBaseBlock: {
      width: '100%',
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'rgba(0,0,0,0.12)',
      marginTop: 2,
    },
    podiumBaseRank: {
      fontSize: 34,
      fontWeight: '900',
      color: 'rgba(0,0,0,0.45)',
    },
    podiumBaseRankLight: {
      color: '#FFFBEB',
      textShadowColor: 'rgba(0,0,0,0.35)',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 2,
    },
    container: { flex: 1, backgroundColor: c.background },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.background },
    scroll: { padding: 16, paddingBottom: 28 },
    tabsRow: {
      flexDirection: 'row',
      marginBottom: 12,
      marginTop: -4,
      paddingBottom: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    tabBtn: { marginRight: 22, paddingBottom: 4 },
    tabLabel: { fontSize: 15, fontWeight: '600', color: c.textSecondary },
    tabLabelActive: { color: c.text, fontWeight: '800' },
    tabUnderline: { height: 2, backgroundColor: c.accent, borderRadius: 1, marginTop: 6 },
    tabUnderlineHidden: { backgroundColor: 'transparent' },
    header: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.border, paddingBottom: 8, marginBottom: 8 },
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.divider },
    rowLeftEvent: { opacity: 0.5 },
    // Mismo tono que tcMatchRowWin (resaltado de ganador en el cuadro de mata-mata suizo), para
    // que el fondo de "disputó el 4to puesto" se lea con intensidad consistente en toda la app.
    rowFourthPlaceDispute: { backgroundColor: c.status.warning.subtle },
    // Grupos + Copa: clasificados a Copa {sede} (verde suave) y a Consuelo (marrón, bronzeRow).
    // Barra fina a la izquierda con el color pleno de la copa; las filas sin copa la llevan transparente para no desalinear.
    rowCupBar: { borderLeftWidth: 4, borderLeftColor: 'transparent' },
    rowCupMain: { backgroundColor: c.status.success.subtle, borderLeftColor: c.status.success.solid },
    rowCupConsuelo: { backgroundColor: c.bronzeRow, borderLeftColor: c.bronze.solid },
    rowContent: { flexDirection: 'row', alignItems: 'center', flex: 1 },
    // La opacidad de "eliminado" va en el contenido, NUNCA en el contenedor que tiene el fondo
    // amarillo (rowFourthPlaceDispute): opacity ahí compositaría el fondo contra lo que hay
    // detrás de la fila, dando un amarillo más pálido/distinto en vez de la MISMA intensidad
    // atenuada para todos los disputantes.
    rowContentDimmed: { opacity: 0.5 },
    cell: { textAlign: 'center', color: c.text, fontWeight: '700', fontSize: 12 },
    tmpCol: { width: 50, minWidth: 50, fontSize: 10 },
    playerCol: { flex: 1, width: 'auto', minWidth: 108, textAlign: 'left' },
    statCol: { width: 34, minWidth: 34, fontSize: 11 },
    swissPctCol: { width: 44, minWidth: 44, fontSize: 10 },
    playerCell: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 },
    standingsAvatar: { marginRight: 6 },
    giantAvatarPairStandings: { flexDirection: 'row', alignItems: 'center', marginRight: 6 },
    playerNameRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    playerNameInner: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
    playerNameWithByeRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'flex-start',
      flexShrink: 1,
    },
    playerName: { flex: 1, flexShrink: 1, color: c.text, fontSize: 12, fontWeight: '600' },
    playerNameSwiss: { color: c.text, fontSize: 12, fontWeight: '600' },
    byeLMark: {
      fontSize: 9,
      fontWeight: '800',
      color: c.status.error.solid,
      marginLeft: 2,
      marginTop: -2,
    },
    liveDotWrap: { justifyContent: 'center' },
    liveDot: { color: c.accent, fontWeight: '700', fontSize: 12 },
    tourneyMeta: {
      marginTop: 10,
      paddingVertical: 8,
      paddingHorizontal: 10,
      backgroundColor: c.backgroundAlt,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    tourneyMetaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    tourneyMetaLine: { color: c.text, fontSize: 11, fontWeight: '700' },
    tourneyMetaLeft: { flex: 1, flexGrow: 1, minWidth: 120, paddingRight: 6 },
    tourneyMetaLeftSpacer: { flex: 1, minWidth: 0 },
    tourneyMetaRight: { flexShrink: 1, textAlign: 'right', color: c.textBody, fontSize: 11 },
    tourneyMetaBo3Norm: { color: c.textBody, fontWeight: '400' },
    tourneyMetaBo3Bold: { color: c.textBody, fontWeight: '700' },
    tourneyMetaBo3Sep: { color: c.textBody, fontWeight: '400' },
    legendCupItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    legendSwatch: { width: 10, height: 10, borderRadius: 2 },
    legendSwatchMain: { backgroundColor: c.status.success.solid },
    legendSwatchConsuelo: { backgroundColor: c.bronze.solid },
    // Misma fila: [en juego] [Copa {sede}] [Copa Consuelo]; con wrap prolijo en pantallas chicas.
    schemaDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider, marginTop: 16, marginBottom: 12 },
    schemaHeading: { fontSize: 14, fontWeight: '700', color: c.text, textAlign: 'left' },
    schemaBlock: { marginTop: 16, alignItems: 'center', gap: 4 },
    schemaLine: { color: c.textSecondary, fontSize: 12, textAlign: 'center' },
    legendLiveRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginTop: 12 },
    legendStaticDot: { color: c.accent, fontWeight: '700', fontSize: 11 },
    legendLiveCaption: { color: c.textSecondary, fontSize: 11 },
    legendWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'flex-start',
      marginTop: 10,
    },
    legendSegment: { color: c.textSecondary, fontSize: 12, marginBottom: 4, marginRight: 4 },
    legendFootnote: { marginTop: 8, color: c.textSecondary, fontSize: 12 },
    knockoutNotice: { marginTop: 16, color: c.textSecondary, fontSize: 14, textAlign: 'center' },
    podiumDefining: { fontSize: 14, fontWeight: '600', color: c.textSecondary, textAlign: 'center', paddingVertical: 8 },
    podiumTitle: { fontSize: 15, fontWeight: '800', color: c.text, textAlign: 'center', marginBottom: 6 },
    secondChanceWait: { marginTop: 8, paddingHorizontal: 8 },
    secondChanceListTitle: { marginTop: 18, marginBottom: 8, fontSize: 14, fontWeight: '700', color: c.text },
    secondChanceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
    secondChanceName: { flex: 1, minWidth: 0, fontSize: 14, color: c.text, fontWeight: '600' },
    tcSection: { marginTop: 22, marginBottom: 14, width: '100%', alignItems: 'center' },
    tcBracketOuter: { marginTop: 4 },
    tcHdrRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
    tcHdrCol: { fontSize: 13, color: c.textSecondary, fontWeight: '700', textAlign: 'center' },
    tcBodyWrap: { position: 'relative' },
    tcBodyRow: { flexDirection: 'row', alignItems: 'center', height: '100%', zIndex: 1 },
    tcMatchCard: {
      backgroundColor: c.background,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.borderStrong,
      overflow: 'hidden',
      ...Platform.select({
        ios: {
          shadowColor: c.shadow,
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.08,
          shadowRadius: 4,
        },
        android: { elevation: 2 },
        default: {},
      }),
    },
    tcMatchCardFinal: {
      backgroundColor: c.card,
      borderWidth: 2,
      borderColor: c.textMuted,
      ...Platform.select({
        ios: {
          shadowColor: c.shadow,
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.1,
          shadowRadius: 5,
        },
        android: { elevation: 3 },
        default: {},
      }),
    },
    tcMatchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: STC_ROW_H,
      paddingHorizontal: 10,
      paddingVertical: 6,
      gap: 8,
    },
    tcMatchRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    tcMatchRowWin: {
      backgroundColor: c.status.warning.subtle,
      borderLeftWidth: 4,
      borderLeftColor: c.status.warning.solid,
    },
    tcMatchRowLose: { opacity: 0.45 },
    tcMatchName: {
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      fontWeight: '600',
      color: c.text,
    },
    tcMatchNamePh: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      fontWeight: '600',
      color: c.textSecondary,
    },
    tcPhAvatarSm: { width: 32, height: 32, borderRadius: 16, backgroundColor: c.border },
  });
