import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ConfettiCannon from 'react-native-confetti-cannon';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { MainStackParamList } from '../navigation/mainStackParams';
import PlayerAvatar from '../components/PlayerAvatar';
import AchievementMedal from '../components/AchievementMedal';
import { SECRET_ACHIEVEMENT_NAME, formatAchievementPercent } from '../lib/achievements';
import { formatPointsPerEvent } from '../lib/ranking';
import {
  COLOR_HEX,
  RECAP_ACCENTS,
  RECAP_INTRO,
  RECAP_NOTES,
  RECAP_PAGE_COUNT,
  RECAP_PALETTE as P,
  barFraction,
  buildColorRows,
  buildWinrateRows,
  formatDuration,
  formatShortDateBa,
  pickDuels,
  pickTopCombos,
  rankByValue,
  rankLifeRatio,
  rankPerDraft,
  topAchievementPlayers,
  topAchievements,
  topPlaces,
  rankPlayers,
  rankProdec,
  recapSeenKey,
  sortLongest,
  untilLines,
  type RecapColor,
  type Duel,
  type RecapPayload,
} from '../lib/seasonRecap';

type Props = NativeStackScreenProps<MainStackParamList, 'SeasonRecap'>;
type Available = Extract<RecapPayload, { available: true }>;

const AVATAR = 40;
const FLY = 128; // diámetro del avatar del campeón en el centro
const FLY_SMALL = AVATAR / FLY;
const PLAYER_BLUE = '#7aa2ff';
const NEUTRAL_SIDE = '#4a5370';

/* ---------------------------------------------------------------- piezas ---- */

function Cup({ color, small }: { color: string; small?: boolean }) {
  return (
    <Svg width={small ? 9 : 18} height={small ? 10 : 20} viewBox="0 0 18 20">
      <Path d="M4 1h10v6a5 5 0 0 1-10 0V1z" fill={color} />
      <Path d="M4 2H1.5c0 3 1 5 3 5.5M14 2h2.5c0 3-1 5-3 5.5" fill="none" stroke={color} strokeWidth={1.4} />
      <Rect x={8} y={11} width={2} height={4} fill={color} />
      <Rect x={5} y={15} width={8} height={3} rx={1} fill={color} />
    </Svg>
  );
}

function Cups({ main, side }: { main: [number, number, number]; side?: [number, number, number] }) {
  const medal = [P.gold, P.silver, P.bronze];
  const out: React.ReactNode[] = [];
  main.forEach((n, i) => {
    for (let k = 0; k < n; k += 1) out.push(<Cup key={`m${i}-${k}`} color={medal[i]} />);
  });
  const hasSide = !!side && side[0] + side[1] + side[2] > 0;
  if (hasSide && main[0] + main[1] + main[2] > 0) out.push(<View key="gap" style={{ width: 5 }} />);
  if (side) {
    side.forEach((n, i) => {
      for (let k = 0; k < n; k += 1) out.push(<Cup key={`s${i}-${k}`} color={medal[i]} small />);
    });
  }
  return <View style={s.cups}>{out}</View>;
}

/** Barra que se llena (Animated) cuando la página está activa y se vacía al salir. */
function Bar({ fraction, color, active, height = 14, glow }: { fraction: number; color: string; active: boolean; height?: number; glow?: boolean }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (active) {
      Animated.timing(v, { toValue: fraction, duration: 900, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start();
    } else {
      v.stopAnimation();
      v.setValue(0);
    }
  }, [active, fraction, v]);
  const width = v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <View style={[s.bar, { height, borderRadius: height / 2 }]}>
      <Animated.View
        style={{
          height: '100%',
          width,
          borderRadius: height / 2,
          backgroundColor: color,
          ...(glow ? { shadowColor: color, shadowOpacity: 0.9, shadowRadius: 7, shadowOffset: { width: 0, height: 0 } } : null),
        }}
      />
    </View>
  );
}

/** Grupo de la temporada: de ahí sale el Pokémon de cada jugador (workspace_member_avatars, 0177). */
const RecapWorkspaceContext = createContext<string | undefined>(undefined);

/** Avatar del jugador (custom o su Pokémon en el grupo de la temporada): sin participantId y sin outsideEvent (que fuerza la inicial). */
function Avatar({ userId, size = AVATAR }: { userId: string; size?: number }) {
  const workspaceId = useContext(RecapWorkspaceContext);
  return <PlayerAvatar userId={userId} workspaceId={workspaceId} size="medium" diameter={size} withColorBorder={false} />;
}

/** Como Bar, pero partida en tramos iguales, uno por color (idea de las banderas de la tabla de posiciones). */
function SplitBar({ fraction, colors, active }: { fraction: number; colors: RecapColor[]; active: boolean }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (active) Animated.timing(v, { toValue: fraction, duration: 900, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start();
    else {
      v.stopAnimation();
      v.setValue(0);
    }
  }, [active, fraction, v]);
  const width = v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <View style={[s.bar, { height: 14, borderRadius: 7 }]}>
      <Animated.View style={{ height: '100%', width, borderRadius: 7, overflow: 'hidden', flexDirection: 'row' }}>
        {colors.map((c) => (
          <View key={c} style={{ flex: 1, backgroundColor: COLOR_HEX[c] }} />
        ))}
      </Animated.View>
    </View>
  );
}

function PageHead({ kick, title, sub, accent, right }: { kick: string; title: string; sub?: string; accent: string; right?: React.ReactNode }) {
  return (
    <View>
      <Text style={[s.kick, { color: accent }]}>{kick}</Text>
      <View style={s.hrow}>
        <Text style={s.h1}>{title}</Text>
        {right}
      </View>
      {sub ? <Text style={s.sub}>{sub}</Text> : <View style={{ height: 14 }} />}
    </View>
  );
}

function Empty() {
  return <Text style={s.empty}>Todavía no hay datos para esta página.</Text>;
}

/* ------------------------------------------------------------- pantalla ---- */

export default function SeasonRecapScreen({ route }: Props) {
  const { seasonId, preview, workspaceId } = route.params;
  const { user } = useAuth();
  const [payload, setPayload] = useState<RecapPayload | null>(null);
  const [error, setError] = useState(false);
  const [playIntro, setPlayIntro] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    setError(false);
    setPayload(null);
    setPlayIntro(null);
    const { data, error: err } = await supabase.rpc('season_recap', { p_season_id: seasonId, p_preview: !!preview });
    if (err || !data) {
      setError(true);
      return;
    }
    const p = data as RecapPayload;
    // La animación de entrada va solo la primera vez por usuario y temporada. La vista previa siempre la reproduce (no persiste).
    let first = false;
    if (p.available) {
      if (preview) first = true;
      else if (user?.id) {
        try {
          first = !(await AsyncStorage.getItem(recapSeenKey(user.id, seasonId)));
          if (first) await AsyncStorage.setItem(recapSeenKey(user.id, seasonId), '1');
        } catch {
          first = false;
        }
      }
    }
    setPlayIntro(first);
    setPayload(p);
  }, [seasonId, preview, user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <View style={s.centered}>
        <Text style={s.msg}>No se pudo cargar el resumen.</Text>
        <TouchableOpacity style={s.retry} onPress={() => void load()} accessibilityRole="button">
          <Text style={s.retryTxt}>Reintentar</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (!payload || playIntro === null) {
    return (
      <View style={s.centered}>
        <ActivityIndicator color={P.mute} />
      </View>
    );
  }
  if (!payload.available) {
    return (
      <View style={s.centered}>
        <Text style={s.msgTitle}>{payload.season_name}</Text>
        <Text style={s.msg}>
          {payload.closed_at
            ? `El resumen ya no está disponible (estuvo disponible hasta el ${payload.closes_at ? formatShortDateBa(payload.closes_at) : '—'}).`
            : 'El resumen aparece cuando la temporada cierra.'}
        </Text>
      </View>
    );
  }
  return (
    <RecapWorkspaceContext.Provider value={workspaceId}>
      <RecapBody data={payload} intro={playIntro} />
    </RecapWorkspaceContext.Provider>
  );
}

/* ----------------------------------------------------------------- cuerpo ---- */

function RecapBody({ data, intro }: { data: Available; intro: boolean }) {
  const { width, height } = useWindowDimensions();
  const workspaceId = useContext(RecapWorkspaceContext);
  const nameMap = useMemo(() => new Map(data.users.map((u) => [u.user_id, u.name])), [data.users]);
  const nameOf = useCallback((id: string) => nameMap.get(id) ?? 'Jugador', [nameMap]);

  const ranking = useMemo(() => rankPlayers(data.ranking, nameOf), [data.ranking, nameOf]);
  const inscriptions = useMemo(() => rankByValue(data.inscriptions, (r) => r.events, nameOf), [data.inscriptions, nameOf]);
  const perDraft = useMemo(() => rankPerDraft(data.per_draft, nameOf), [data.per_draft, nameOf]);
  const winrate = useMemo(() => buildWinrateRows(data.winrate, nameOf), [data.winrate, nameOf]);
  const colorRows = useMemo(() => buildColorRows(data.colors, data.participations, nameOf), [data.colors, data.participations, nameOf]);
  const combos = useMemo(() => pickTopCombos(data.combos, data.total_decks), [data.combos, data.total_decks]);
  const lopsided = useMemo(() => pickDuels(data.pairs, 'lopsided', data.min_pair_games), [data.pairs, data.min_pair_games]);
  const close = useMemo(() => pickDuels(data.pairs, 'close', data.min_pair_games), [data.pairs, data.min_pair_games]);
  const lives = useMemo(() => rankLifeRatio(data.lives, nameOf), [data.lives, nameOf]);
  const longest = useMemo(() => sortLongest(data.longest), [data.longest]);
  const prodec = useMemo(() => rankProdec(data.prodec, nameOf), [data.prodec, nameOf]);
  const achPlayers = useMemo(() => topAchievementPlayers(data.achievement_players, nameOf), [data.achievement_players, nameOf]);
  const totalPlayers = data.participations.length;
  const achTop = useMemo(() => topAchievements(data.achievements, totalPlayers), [data.achievements, totalPlayers]);
  const cubes = useMemo(() => topPlaces(data.cubes, data.total_inscription_events), [data.cubes, data.total_inscription_events]);
  const venues = useMemo(() => topPlaces(data.venues, data.total_inscription_events), [data.venues, data.total_inscription_events]);

  const [page, setPage] = useState(0);
  // Las páginas se montan a medida que se llega (la actual y la siguiente): evita pedir todos los avatares de una.
  const [seen, setSeen] = useState(0);
  const [introRunning, setIntroRunning] = useState(intro && ranking.length > 0);
  const [champVisible, setChampVisible] = useState(!(intro && ranking.length > 0));
  const [flyDone, setFlyDone] = useState(false);
  const [confetti, setConfetti] = useState<{ x: number; y: number } | null>(null);

  // Animaciones de la intro. Con intro, el velo y las filas arrancan ocultando la tabla desde el primer frame.
  const veil = useRef(new Animated.Value(intro && ranking.length > 0 ? 1 : 0)).current;
  const rowOpacity = useRef<Animated.Value[]>([]);
  while (rowOpacity.current.length < ranking.length) {
    rowOpacity.current.push(new Animated.Value(intro && ranking.length > 0 ? 0 : 1));
  }
  const scale = useRef(new Animated.Value(0)).current;
  const rot = useRef(new Animated.Value(0)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;

  const rootRef = useRef<React.ElementRef<typeof View>>(null);
  const champRef = useRef<React.ElementRef<typeof View>>(null);
  const finishRef = useRef<(() => void) | null>(null);
  const seqRef = useRef<Animated.CompositeAnimation | null>(null);
  const [flyPos, setFlyPos] = useState({ left: 0, top: 0 });

  useEffect(() => {
    if (!(intro && ranking.length > 0)) return undefined;
    let cancelled = false;
    let finished = false;
    let confettiAt = { x: width / 2, y: height / 2 };

    const finish = () => {
      if (finished) return;
      finished = true;
      seqRef.current?.stop();
      setFlyDone(true);
      setChampVisible(true);
      setIntroRunning(false);
      setConfetti(confettiAt);
      Animated.timing(veil, { toValue: 0, duration: 300, useNativeDriver: true }).start();
      rowOpacity.current.forEach((o, i) => {
        Animated.timing(o, {
          toValue: 1,
          duration: RECAP_INTRO.fade,
          delay: RECAP_INTRO.rowDelay + i * RECAP_INTRO.rowStep,
          useNativeDriver: true,
        }).start();
      });
    };
    finishRef.current = finish;

    const timer = setTimeout(() => {
      if (cancelled) return;
      const root = rootRef.current;
      const champ = champRef.current;
      if (!root || !champ) {
        finish();
        return;
      }
      root.measureInWindow((rx, ry, rw, rh) => {
        champ.measureInWindow((cx, cy, cw, ch) => {
          if (cancelled || finished) return;
          const centerX = cx + cw / 2;
          const centerY = cy + ch / 2;
          confettiAt = { x: centerX, y: centerY };
          setFlyPos({ left: centerX - rx - FLY / 2, top: centerY - ry - FLY / 2 });
          tx.setValue(rx + rw / 2 - centerX);
          ty.setValue(ry + rh / 2 - centerY);
          const lin = Easing.linear;
          const seq = Animated.sequence([
            Animated.timing(scale, { toValue: 1, duration: 403, easing: Easing.out(Easing.back(1.7)), useNativeDriver: true }),
            Animated.timing(rot, { toValue: -9, duration: 124, easing: lin, useNativeDriver: true }),
            Animated.timing(rot, { toValue: 9, duration: 124, easing: lin, useNativeDriver: true }),
            Animated.timing(rot, { toValue: -9, duration: 124, easing: lin, useNativeDriver: true }),
            Animated.timing(rot, { toValue: 0, duration: 31, easing: lin, useNativeDriver: true }),
            Animated.timing(rot, { toValue: RECAP_INTRO.spinDeg, duration: 1593, easing: Easing.bezier(0.5, 0, 0.2, 1), useNativeDriver: true }),
            Animated.parallel([
              Animated.timing(scale, { toValue: FLY_SMALL, duration: 700, easing: Easing.bezier(0.45, 0, 0.55, 1), useNativeDriver: true }),
              Animated.timing(tx, { toValue: 0, duration: 700, easing: Easing.bezier(0.45, 0, 0.55, 1), useNativeDriver: true }),
              Animated.timing(ty, { toValue: 0, duration: 700, easing: Easing.bezier(0.45, 0, 0.55, 1), useNativeDriver: true }),
            ]),
          ]);
          seqRef.current = seq;
          seq.start(({ finished: done }) => {
            if (done) finish();
          });
        });
      });
    }, 600); // margen para que el avatar del campeón (montado, todavía en escala 0) termine de cargar

    return () => {
      cancelled = true;
      clearTimeout(timer);
      seqRef.current?.stop();
      finishRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    if (i !== page && i >= 0 && i < RECAP_PAGE_COUNT) {
      setPage(i);
      setSeen((m) => Math.max(m, i));
    }
  };

  const [untilA, untilB] = untilLines(data.closes_at, new Date());
  const maxEvents = Math.max(1, data.total_events);

  const podiumRows = (
    rows: { user_id: string; points: number; first: number; second: number; third: number; c_first?: number; c_second?: number; c_third?: number }[],
    withSide: boolean,
    a: string,
    animated: boolean
  ) =>
    rows.map((r, i) => (
      <Animated.View key={r.user_id} style={[s.row, animated ? { opacity: rowOpacity.current[i] ?? 1 } : null]}>
        <Text style={s.pos}>{i + 1}</Text>
        <View ref={animated && i === 0 ? champRef : undefined} collapsable={false} style={animated && i === 0 && !champVisible ? { opacity: 0 } : null}>
          <Avatar userId={r.user_id} />
        </View>
        <Text style={[s.nm, i === 0 ? { color: a } : null]} numberOfLines={1}>{nameOf(r.user_id)}</Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Cups
            main={[r.first, r.second, r.third]}
            side={withSide ? [r.c_first ?? 0, r.c_second ?? 0, r.c_third ?? 0] : undefined}
          />
        </View>
        <View style={s.ptsBox}>
          <Text style={s.pts}>{r.points}</Text>
          <Text style={s.ptsSmall}>ptos</Text>
        </View>
      </Animated.View>
    ));

  const valueRows = (
    rows: { user_id: string; fraction: number; value: string; note?: string }[],
    a: string,
    active: boolean
  ) =>
    rows.map((r, i) => (
      <View key={r.user_id} style={s.row}>
        <Text style={s.pos}>{i + 1}</Text>
        <Avatar userId={r.user_id} />
        <Text style={s.nm} numberOfLines={1}>
          {nameOf(r.user_id)}
          {i === 0 ? ' 👑' : ''}
        </Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Bar fraction={r.fraction} color={a} active={active} glow={i === 0} />
          {r.note ? <Text style={s.note}>{r.note}</Text> : null}
        </View>
        <Text style={s.val}>{r.value}</Text>
      </View>
    ));

  const placeRows = (rows: { id: string; name: string; events: number; pct: number }[]) =>
    rows.length ? (
      rows.map((r, i) => (
        <View key={r.id} style={s.compactRow}>
          <Text style={s.pos}>{i + 1}</Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.placeName} numberOfLines={1}>{r.name}</Text>
            <Text style={s.note}>{Math.round(r.pct * 100)}% de los eventos</Text>
          </View>
          <Text style={s.val}>{r.events}</Text>
        </View>
      ))
    ) : (
      <Empty />
    );

  const duelCards = (duels: Duel[], a: string, active: boolean) =>
    duels.map((d, i) => (
      <View key={`${d.first}-${d.second}`} style={s.card}>
        <Text style={[s.rank, { color: a }]}>Nº {i + 1}</Text>
        <View style={s.vs}>
          <View style={s.vsP}>
            <Avatar userId={d.first} size={34} />
            <Text style={s.vsName} numberOfLines={1}>{nameOf(d.first)}</Text>
          </View>
          <Text style={s.vsMid}>vs</Text>
          <View style={s.vsP}>
            <Text style={s.vsName} numberOfLines={1}>{nameOf(d.second)}</Text>
            <Avatar userId={d.second} size={34} />
          </View>
        </View>
        <DuelSplit pct={d.firstPct} active={active} accent={a} />
        <View style={s.splitL}>
          <Text style={s.splitB}>{Math.round(d.firstPct * 100)}%</Text>
          <Text style={s.splitMid}>{d.total} partidas</Text>
          <Text style={s.splitB}>{100 - Math.round(d.firstPct * 100)}%</Text>
        </View>
      </View>
    ));

  // Cada página recibe su color y si es la que está a la vista (para llenar las barras).
  const pages: ((a: string, active: boolean) => React.ReactNode)[] = [
    // 01 · Los mejores
    (a) => (
      <>
        <PageHead
          kick="01 · Temporada"
          title="Los mejores"
          sub="Copas y puntos de la temporada."
          accent={a}
          right={
            <View style={s.legend2}>
              <View style={s.legend2Row}><Cup color={P.gold} /><Text style={s.legend2Txt}>Principal</Text></View>
              <View style={s.legend2Row}><View style={{ width: 14, alignItems: 'center' }}><Cup color={P.gold} small /></View><Text style={s.legend2Txt}>Consuelo</Text></View>
            </View>
          }
        />
        {ranking.length ? podiumRows(ranking, true, a, true) : <Empty />}
      </>
    ),
    // 02 · Mejor rédito por draft
    (a, active) => (
      <>
        <PageHead kick="02 · Rendimiento" title="Mejor rédito por draft" accent={a} />
        {perDraft.length ? (
          valueRows(
            perDraft.map((r) => ({
              user_id: r.user_id,
              fraction: barFraction(r.ratio, perDraft[0].ratio),
              value: formatPointsPerEvent(r.points, r.drafts),
              note: `${r.points} pts en ${r.drafts} ${r.drafts === 1 ? 'draft' : 'drafts'}`,
            })),
            a,
            active
          )
        ) : (
          <Empty />
        )}
      </>
    ),
    // 03 · Drafts jugados
    (a, active) => (
      <>
        <PageHead kick="03 · Presencia" title="Más drafts jugados" sub={`Participaciones en eventos de draft (${data.total_inscription_events} eventos en total)`} accent={a} />
        {inscriptions.length ? (
          valueRows(
            inscriptions.map((r) => ({ user_id: r.user_id, fraction: barFraction(r.events, data.total_inscription_events), value: String(r.events) })),
            a,
            active
          )
        ) : (
          <Empty />
        )}
      </>
    ),
    // 04 · Winrate
    (a, active) => (
      <>
        <PageHead kick="04 · Efectividad" title="Winrate" accent={a} />
        <View style={s.legend}>
          <View style={s.legendItem}><View style={[s.legendSw, { backgroundColor: PLAYER_BLUE }]} /><Text style={s.legendTxt}>Enfrentamientos</Text></View>
          <View style={s.legendItem}><View style={[s.legendSw, { backgroundColor: P.winrateGames }]} /><Text style={s.legendTxt}>Partidas</Text></View>
        </View>
        {winrate.length ? winrate.map((r, i) => (
          <View key={r.user_id} style={s.row}>
            <Text style={s.pos}>{i + 1}</Text>
            <Avatar userId={r.user_id} />
            <Text style={s.nm} numberOfLines={1}>{nameOf(r.user_id)}</Text>
            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
              <View style={s.l}><View style={{ flex: 1 }}><Bar fraction={r.pairingsPct} color={PLAYER_BLUE} active={active} height={9} /></View><Text style={s.lb}>{Math.round(r.pairingsPct * 100)}%</Text></View>
              <View style={s.l}><View style={{ flex: 1 }}><Bar fraction={r.gamesPct} color={P.winrateGames} active={active} height={9} /></View><Text style={s.lb}>{Math.round(r.gamesPct * 100)}%</Text></View>
              <Text style={s.note}>
                {r.pairingsTotal} enf. · {r.gamesTotal} part. · {r.events} {r.events === 1 ? 'participación' : 'participaciones'}
              </Text>
            </View>
          </View>
        )) : <Empty />}
      </>
    ),
    // 05 · Su color de siempre
    (a, active) => (
      <>
        <PageHead kick="05 · Identidad" title="Su color de siempre" accent={a} />
        {colorRows.length ? colorRows.map((r, i) => (
          <View key={r.user_id} style={s.row}>
            <Text style={s.pos}>{i + 1}</Text>
            <Avatar userId={r.user_id} />
            <Text style={s.nm} numberOfLines={1}>{nameOf(r.user_id)}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <SplitBar fraction={barFraction(r.events, maxEvents)} colors={r.colors} active={active} />
              <Text style={s.note}>{r.events} de {r.totalEvents} eventos · {Math.round(r.pct * 100)}%</Text>
            </View>
            <Text style={s.val}>{r.events}</Text>
          </View>
        )) : <Empty />}
      </>
    ),
    // 06 · Combinaciones
    (a, active) => (
      <>
        <PageHead kick="06 · Identidad" title="Combinación de colores más usada" accent={a} />
        {combos.length ? combos.map((r, i) => (
          <View key={r.combo} style={s.row}>
            <Text style={s.pos}>{i + 1}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <SplitBar fraction={barFraction(r.decks, combos[0].decks)} colors={r.colors} active={active} />
              <Text style={s.note}>
                {r.decks} {r.decks === 1 ? 'vez' : 'veces'} en {r.events} {r.events === 1 ? 'evento' : 'eventos'} · {Math.round(r.pct * 100)}%
              </Text>
            </View>
            <Text style={s.val}>{r.decks}</Text>
          </View>
        )) : <Empty />}
      </>
    ),
    // 07 · Más abultados
    (a, active) => (
      <>
        <PageHead kick="07 · Rivalidades" title="Más abultados" sub="Los historiales más dispares. Mínimo 8 partidas entre los dos." accent={a} />
        {lopsided.length ? duelCards(lopsided, a, active) : <Empty />}
      </>
    ),
    // 08 · Más reñidos
    (a, active) => (
      <>
        <PageHead kick="08 · Rivalidades" title="Más reñidos" sub="Los historiales más parejos. Mínimo 8 partidas entre los dos." accent={a} />
        {close.length ? duelCards(close, a, active) : <Empty />}
      </>
    ),
    // 09 · Recolección vital
    (a, active) => (
      <>
        <PageHead kick="09 · Vida" title="Recolección vital" accent={a} />
        {lives.length ? (
          valueRows(
            lives.map((r) => ({
              user_id: r.user_id,
              fraction: barFraction(r.ratio, lives[0].ratio),
              value: formatPointsPerEvent(r.lives, r.games),
              note: `${r.lives} vidas ganadas en ${r.games} ${r.games === 1 ? 'partida oficial' : 'partidas oficiales'}`,
            })),
            a,
            active
          )
        ) : (
          <Empty />
        )}
      </>
    ),
    // 10 · Partidas más largas (las tarjetas se reparten el alto disponible; entran las 5 con el pie a la vista)
    (a) => (
      <>
        <PageHead kick="10 · Tiempo invertido" title="¿Quién la tuvo más larga?" accent={a} />
        {longest.length ? (
          <View style={s.longList}>
            {longest.map((r, i) => (
              <View key={r.match_id} style={s.longCard}>
                <Text style={[s.rank, { color: a }]}>Nº {i + 1}</Text>
                <Text style={s.longTime}>{formatDuration(r.seconds)}</Text>
                <View style={s.longVs}>
                  <View style={s.longSide}>
                    <Avatar userId={r.a} size={24} />
                    <Text style={s.longName} numberOfLines={1}>{nameOf(r.a)}</Text>
                  </View>
                  <Text style={s.vsMid}>vs</Text>
                  <View style={[s.longSide, s.longSideB]}>
                    <Text style={s.longName} numberOfLines={1}>{nameOf(r.b)}</Text>
                    <Avatar userId={r.b} size={24} />
                  </View>
                </View>
                <View style={s.longChips}>
                  <View style={s.longChip}><Text style={s.longChipTxt} numberOfLines={1}>{r.phase}</Text></View>
                  <View style={[s.longChip, s.longChipEvent]}><Text style={s.longChipTxt} numberOfLines={1}>{r.event_name}</Text></View>
                </View>
              </View>
            ))}
          </View>
        ) : <Empty />}
      </>
    ),
    // 11 · Prodec
    (a) => (
      <>
        <PageHead kick="11 · Prodec" title="Los videntes" accent={a} />
        {prodec.length ? podiumRows(prodec, false, a, false) : <Empty />}
      </>
    ),
    // 12 · Logros
    (a, active) => (
      <>
        <PageHead kick="12 · Logros" title="Caza de logros" accent={a} />
        <Text style={s.section}>Más logros desbloqueados</Text>
        {achPlayers.length ? (
          valueRows(
            achPlayers.map((r) => ({ user_id: r.user_id, fraction: barFraction(r.count, achPlayers[0].count), value: String(r.count) })),
            a,
            active
          )
        ) : (
          <Empty />
        )}
        <Text style={[s.section, { marginTop: 18 }]}>Logros más desbloqueados</Text>
        {achTop.length ? achTop.map((r) => (
          <View key={r.id} style={s.compactRow}>
            <AchievementMedal code={r.code ?? ''} unlocked={r.code != null} size={32} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.placeName} numberOfLines={1}>{r.name ?? SECRET_ACHIEVEMENT_NAME}</Text>
              <Text style={s.note}>{r.holders} de {totalPlayers} jugadores desbloquearon este logro</Text>
            </View>
            <Text style={s.val}>{formatAchievementPercent(r.pct * 100)}</Text>
          </View>
        )) : <Empty />}
      </>
    ),
    // 13 · Cubos y sedes
    (a) => (
      <>
        <PageHead kick="13 · ¿Dónde y con cuál?" title="Los cubos y sedes más frecuentados" sub={`${data.total_inscription_events} eventos en total`} accent={a} />
        <Text style={s.section}>Cubos</Text>
        {placeRows(cubes)}
        <Text style={[s.section, { marginTop: 18 }]}>Sedes (eventos albergados)</Text>
        {placeRows(venues)}
      </>
    ),
  ];

  return (
    <View ref={rootRef} collapsable={false} style={s.root}>
      <View pointerEvents="none" style={s.glow} />
      <View style={s.top}>
        <View style={{ flex: 1 }}>
          <Text style={s.season}>Resumen de temporada</Text>
          <Text style={s.seasonName}>{data.season_name}</Text>
        </View>
        <Text style={s.until}>{untilA}{'\n'}{untilB}</Text>
      </View>
      <View style={s.dots}>
        {pages.map((_, i) => (
          <View key={i} style={[s.dot, i === page ? { width: 18, backgroundColor: P.text } : null]} />
        ))}
      </View>
      <ScrollView
        horizontal
        pagingEnabled
        scrollEnabled={!introRunning}
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {pages.map((render, i) => (
          <ScrollView key={i} style={{ width }} contentContainerStyle={s.pageContent} showsVerticalScrollIndicator={false} nestedScrollEnabled>
            {i <= seen + 1 ? (
              <>
                {render(RECAP_ACCENTS[i], page === i)}
                <Text style={s.footnote}>{RECAP_NOTES[i]}</Text>
              </>
            ) : null}
          </ScrollView>
        ))}
      </ScrollView>

      {/* Velo oscuro: desde el primer frame de la primera vez, la tabla nunca se ve antes de la animación. */}
      {intro ? <Animated.View pointerEvents="none" style={[s.veil, { opacity: veil }]} /> : null}
      {intro && ranking.length > 0 && !flyDone ? (
        <Animated.View
          pointerEvents="none"
          style={[
            s.fly,
            {
              left: flyPos.left,
              top: flyPos.top,
              transform: [
                { translateX: tx },
                { translateY: ty },
                { rotate: rot.interpolate({ inputRange: [-9, 720], outputRange: ['-9deg', '720deg'] }) },
                { scale },
              ],
            },
          ]}
        >
          <PlayerAvatar userId={ranking[0].user_id} workspaceId={workspaceId} size="xlarge" diameter={FLY} withColorBorder={false} />
        </Animated.View>
      ) : null}
      {introRunning ? (
        <>
          <Pressable style={s.skipLayer} onPress={() => finishRef.current?.()} accessibilityLabel="Saltar animación" />
          <Text pointerEvents="none" style={s.hint}>Tocá para saltar</Text>
        </>
      ) : null}
      {confetti ? (
        <View pointerEvents="none" style={s.confetti}>
          <ConfettiCannon count={120} origin={{ x: confetti.x, y: confetti.y }} fadeOut explosionSpeed={350} fallSpeed={2600} />
        </View>
      ) : null}
    </View>
  );
}

function DuelSplit({ pct, active, accent }: { pct: number; active: boolean; accent: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (active) Animated.timing(v, { toValue: pct, duration: 900, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start();
    else {
      v.stopAnimation();
      v.setValue(0);
    }
  }, [active, pct, v]);
  const width = v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <View style={[s.bar, { height: 14, borderRadius: 7, backgroundColor: NEUTRAL_SIDE }]}>
      <Animated.View style={{ height: '100%', width, borderRadius: 7, backgroundColor: accent }} />
    </View>
  );
}

/* ----------------------------------------------------------------- estilos ---- */

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: P.bg },
  glow: { position: 'absolute', top: -330, alignSelf: 'center', width: 640, height: 460, borderRadius: 320, backgroundColor: P.glow, opacity: 0.55 },
  centered: { flex: 1, backgroundColor: P.bg, alignItems: 'center', justifyContent: 'center', padding: 24 },
  msgTitle: { color: P.text, fontSize: 20, fontWeight: '800', marginBottom: 8, textAlign: 'center' },
  msg: { color: P.mute, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  retry: { marginTop: 14, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, backgroundColor: P.bg2 },
  retryTxt: { color: P.text, fontWeight: '700' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, paddingHorizontal: 18, paddingTop: 4, paddingBottom: 6 },
  season: { fontSize: 11, letterSpacing: 1.8, textTransform: 'uppercase', color: P.mute, fontWeight: '700' },
  seasonName: { color: P.text, fontWeight: '800', fontSize: 15, marginTop: 2 },
  until: { fontSize: 11, color: P.mute, textAlign: 'right', lineHeight: 15 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 4, paddingTop: 4, paddingBottom: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.2)' },
  pageContent: { flexGrow: 1, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 16 },
  kick: { fontSize: 12, fontWeight: '800', letterSpacing: 2.2, textTransform: 'uppercase' },
  hrow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 },
  h1: { flex: 1, marginTop: 6, marginBottom: 4, fontSize: 30, lineHeight: 33, fontWeight: '900', color: P.text, letterSpacing: -0.6 },
  sub: { fontSize: 13, color: P.mute, marginBottom: 16, lineHeight: 18 },
  empty: { color: P.mute, fontSize: 14, marginTop: 20 },
  legend2: { gap: 3, paddingBottom: 6 },
  legend2Row: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legend2Txt: { fontSize: 11, color: P.mute },
  legend: { flexDirection: 'row', gap: 14, marginTop: -6, marginBottom: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendSw: { width: 10, height: 10, borderRadius: 3 },
  legendTxt: { fontSize: 11, color: P.mute },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: P.line },
  pos: { width: 18, textAlign: 'center', fontSize: 13, fontWeight: '800', color: P.mute },
  nm: { width: 78, fontSize: 15, fontWeight: '700', color: P.text },
  cups: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2 },
  ptsBox: { minWidth: 48, alignItems: 'flex-end' },
  pts: { fontSize: 17, fontWeight: '900', color: P.text, fontVariant: ['tabular-nums'] },
  ptsSmall: { fontSize: 10, fontWeight: '700', color: P.mute, letterSpacing: 0.8 },
  bar: { backgroundColor: 'rgba(255,255,255,0.07)', overflow: 'hidden' },
  val: { minWidth: 34, textAlign: 'right', fontSize: 15, fontWeight: '900', color: P.text, fontVariant: ['tabular-nums'] },
  l: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lb: { minWidth: 34, textAlign: 'right', fontSize: 11, fontWeight: '700', color: P.text, fontVariant: ['tabular-nums'] },
  note: { fontSize: 11, color: P.mute, marginTop: 2 },
  card: { borderWidth: 1, borderColor: P.line, backgroundColor: 'rgba(255,255,255,0.04)', borderRadius: 16, padding: 14, marginBottom: 12 },
  rank: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5, textTransform: 'uppercase' },
  vs: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8, marginBottom: 10 },
  vsP: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  vsName: { fontSize: 17, fontWeight: '800', color: P.text, flexShrink: 1 },
  vsMid: { color: P.mute, fontSize: 12 },
  splitL: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  splitB: { color: P.text, fontSize: 14, fontWeight: '700' },
  splitMid: { color: P.mute, fontSize: 12 },
  footnote: { marginTop: 'auto', paddingTop: 10, fontSize: 10, lineHeight: 14, color: '#6b7389' },
  section: { fontSize: 11, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase', color: P.mute, marginBottom: 2 },
  compactRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: P.line },
  placeName: { fontSize: 14, fontWeight: '700', color: P.text },
  longList: { flexGrow: 1, gap: 8 },
  longCard: { flexGrow: 1, justifyContent: 'center', gap: 3, borderWidth: 1, borderColor: P.line, backgroundColor: 'rgba(255,255,255,0.04)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  longTime: { fontSize: 28, lineHeight: 32, fontWeight: '900', color: P.text, letterSpacing: -0.6, fontVariant: ['tabular-nums'], textAlign: 'center' },
  longVs: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  longSide: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 7 },
  longSideB: { justifyContent: 'flex-end' },
  longName: { fontSize: 14, fontWeight: '800', color: P.text, flexShrink: 1 },
  longChips: { flexDirection: 'row', gap: 6, marginTop: 2 },
  longChip: { borderWidth: 1, borderColor: P.line, backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  longChipEvent: { flexShrink: 1 },
  longChipTxt: { fontSize: 10, lineHeight: 14, color: P.mute, fontWeight: '700' },
  veil: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,7,12,0.62)', zIndex: 50 },
  fly: { position: 'absolute', width: FLY, height: FLY, zIndex: 60, shadowColor: P.gold, shadowOpacity: 0.7, shadowRadius: 20, shadowOffset: { width: 0, height: 0 } },
  skipLayer: { ...StyleSheet.absoluteFill, zIndex: 65 },
  hint: { position: 'absolute', left: 0, right: 0, bottom: 24, textAlign: 'center', fontSize: 12, color: P.mute, zIndex: 66 },
  confetti: { ...StyleSheet.absoluteFill, zIndex: 70 },
});
