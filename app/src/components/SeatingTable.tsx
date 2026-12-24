import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import PlayerAvatar, { RouletteAvatar } from './PlayerAvatar';
import { mateDirection, packDirection, seatSlots, tableLayout, type PackDirection, type SeatSlot } from '../lib/eventSeating';
import {
  circuitArrows,
  mateOrbitStops,
  mateCebadorSeat,
  mateReceivers,
  mateSchedule,
  nudgeAwayFrom,
  scatterEmojis,
  scatterSpin,
  seatingTheme,
  tableBodySize,
  type MateMove,
  type MateStop,
  type SeatingGlyph,
  type SeatingSpriteName,
} from '../lib/seatingLayout';
import { useTheme } from '../theme';

/** Sprites de la mesa navideña (PNG RGBA 128x128). Se dibujan a SPRITE_PX, centrados en la caja de un emoji desperdigado. */
const SEATING_SPRITES: Record<SeatingSpriteName, ImageSourcePropType> = {
  mantecol: require('../../assets/table/mantecol.png'),
  sidra: require('../../assets/table/sidra.png'),
};
/** Tamaño de cada sprite en pantalla (px): el mantecol ~3,9x y la sidra 4,5x lo que mide un emoji desperdigado (28). */
const SPRITE_PX: Record<SeatingSpriteName, number> = { mantecol: 109, sidra: 126 };
/** Caja de un emoji desperdigado (px): los sprites se centran sobre ella para conservar posiciones y paradas. */
const EMOJI_BOX_PX = 28;
const COPA_FONT_PX = 22;
const COPA_BOX_PX = 26;
/** Vaivén de la botella de sidra: ida (o vuelta) en SIDRA_SWAY_MS hasta SIDRA_TILT_DEG; arranca y termina vertical. */
const SIDRA_SWAY_MS = 1100;
const SIDRA_TILT_DEG = 42;
/** Distancia del centro de la botella al pico, como fracción de su alto (el sprite deja un poco de aire arriba). */
const SIDRA_NECK_REACH = 0.46;

export type SeatOccupant = { userId: string; participantId: string; member: 'a' | 'b'; name: string };

type Props = {
  /** Id del evento: de él salen, de forma determinística, los emojis desperdigados antes del sorteo. */
  eventId: string;
  n: number;
  /** Lugar (1..n) -> quien lo ocupa. Vacío antes del sorteo. */
  occupants: Map<number, SeatOccupant>;
  /** Sentido del primer sobre; null antes del sorteo (se ven los emojis desperdigados, sin flechas). */
  direction: PackDirection | null;
  /** Opacidad de los avatares durante la ruleta. */
  blink?: Animated.Value;
  /** Opacidad de cada lugar (índice = lugar - 1), avatar y nombre juntos: fade out / fade in del final de la ruleta. */
  seatFade?: Animated.Value[];
  /** Ruleta en curso: los avatares son livianos y salen sincrónicamente del caché, así cambian junto con el nombre. */
  lite?: boolean;
  /** Los vórtices giran mientras sea true (la pantalla lo pone en false al perder el foco). */
  active?: boolean;
  /**
   * false durante el sorteo: no se dibujan el marcador de orden de giro (🃏🧉🚬 con sus vórtices) ni el vórtice exterior
   * (flechas del circuito). Al pasar a true entran con el fundido corto de FadeIn. Por defecto true.
   */
  revealMarkers?: boolean;
  /**
   * Arranque del "mate de ronda" del sorteo: la pantalla lo pone (con un `id` nuevo por sorteo) cuando empieza el primer
   * flash, con la duración total en ms hasta que entran las posiciones finales; null el resto del tiempo. El mate se mueve
   * por tiempo, no por flashes.
   */
  mateRun?: { id: number; totalMs: number } | null;
  /**
   * Mesa navideña (Navidraft): mantecol en vez de medialunas, botella de sidra que gira en vez del mate que orbita y una 🍷 sobre la mesa debajo de cada
   * jugador. Las posiciones no cambian. Lo decide la pantalla con lib/navidraft (ventana sobre scheduled_for / draft_started_at).
   */
  festive?: boolean;
};

/** Una vuelta completa de cada vórtice. */
const SPIN_MS = 4000;

// Colores de CONTENIDO (no de UI) para que la mesa se distinga del fondo en ambos temas. Los lugares son siempre gris claro.
const SEAT_BG = '#E5E7EB';
const SEAT_BORDER = '#9CA3AF';
// Insignia del número: fondo oscuro con texto claro y contorno blanco; se lee igual sobre el cuadrado gris en ambos temas.
const BADGE_BG = '#1F2937';
const BADGE_BORDER = '#FFFFFF';
const BADGE_TXT = '#FFFFFF';
export const TABLE = {
  light: { bg: '#C3CEDB', border: '#64748B', packs: '#4F46E5', mate: '#B45309' },
  dark: { bg: '#475569', border: '#CBD5E1', packs: '#A5B4FC', mate: '#FBBF24' },
} as const;

/** Una sola flecha circular. 'ccw' es la misma flecha espejada: el sentido se lee por la punta, no sólo por el color. */
function VortexArrow({ size, color, direction }: { size: number; color: string; direction: PackDirection }) {
  const c = size / 2;
  const r = size / 2 - 3;
  const pt = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return { x: c + r * Math.sin(a), y: c - r * Math.cos(a) };
  };
  const start = pt(25);
  const end = pt(325);
  // Punta de flecha en `end`, apuntando en el sentido del reloj (tangente = (cos, sin) del ángulo).
  const a = (325 * Math.PI) / 180;
  const tan = { x: Math.cos(a), y: Math.sin(a) };
  const nor = { x: -tan.y, y: tan.x };
  const back = (k: number, s: number) => `${(end.x - tan.x * k + nor.x * s).toFixed(2)} ${(end.y - tan.y * k + nor.y * s).toFixed(2)}`;
  const arc = `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 1 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  const head = `M ${end.x.toFixed(2)} ${end.y.toFixed(2)} L ${back(7, 4.5)} L ${back(7, -4.5)} Z`;
  return (
    <Svg width={size} height={size} style={{ transform: [{ scaleX: direction === 'ccw' ? -1 : 1 }] }}>
      <Path d={arc} stroke={color} strokeWidth={2.5} fill="none" strokeLinecap="round" />
      <Path d={head} fill={color} />
    </Svg>
  );
}

/**
 * Vórtice: la flecha circular gira sin parar sobre sí misma en su sentido ('cw' = como el reloj, 'ccw' = al revés), con
 * Animated y driver nativo; el emoji queda derecho en el centro. Si `active` es false se detiene (pantalla sin foco).
 * La punta de la flecha y el color siguen indicando el sentido aunque esté quieto.
 */
export function Vortex({ emoji, color, direction, size, active }: { emoji: string; color: string; direction: PackDirection; size: number; active: boolean }) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) return undefined;
    spin.setValue(0);
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: SPIN_MS, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => {
      loop.stop();
    };
  }, [active, spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: direction === 'cw' ? ['0deg', '360deg'] : ['0deg', '-360deg'] });
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
        <VortexArrow size={size} color={color} direction={direction} />
      </Animated.View>
      <Text style={{ fontSize: size * 0.42 }}>{emoji}</Text>
    </View>
  );
}

/** Flechas curvas fijas que envuelven la mesa y los lugares formando un óvalo, con la punta en el sentido de los sobres. */
function CircuitOverlay({ width, height, direction, color }: { width: number; height: number; direction: PackDirection; color: string }) {
  if (width <= 0 || height <= 0) return null;
  const arrows = circuitArrows(width, height, direction, { count: 4 });
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      {arrows.map((a, i) => (
        <React.Fragment key={i}>
          <Path
            d={`M ${a.points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')}`}
            stroke={color}
            strokeWidth={3.5}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d={`M ${a.head.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')} Z`} fill={color} />
        </React.Fragment>
      ))}
    </Svg>
  );
}

/** Aparece con un fundido corto al montarse (los vórtices y las flechas entran sin "pop" al empezar el sorteo). */
function FadeIn({ children, style }: { children: React.ReactNode; style?: React.ComponentProps<typeof Animated.View>['style'] }) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 250, useNativeDriver: true }).start();
  }, [opacity]);
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

/**
 * El 🧉 desperdigado durante el sorteo ("mate de ronda"): parte de la parada del cebador (stops[0]) y, cuando arranca
 * `run`, corre un cronograma por tiempo: cada deslizamiento (corto, `slideMs`) empieza en su `at` y no se solapa con el
 * anterior. Se frena al terminar el sorteo, al desmontarse o si arranca otro sorteo. Posiciones en px dentro de la mesa.
 */
function OrbitingMate({
  stops,
  run,
  rotate,
  glyph,
}: {
  stops: MateStop[];
  run: { moves: MateMove[]; slideMs: number } | null;
  rotate: number;
  glyph: SeatingGlyph;
}) {
  const pos = useRef(new Animated.ValueXY(stops[0] ?? { x: 0, y: 0 })).current;
  // Con sprite (la botella de sidra) además gira sobre sí misma, sin parar, mientras recorre la mesa.
  const spin = useRef(new Animated.Value(0)).current;
  const spins = glyph.kind === 'sprite';
  useEffect(() => {
    if (!spins) return undefined;
    spin.setValue(0);
    // Vaivén de volcado: arranca parada, se inclina hasta SIDRA_TILT_DEG y vuelve (no da la vuelta).
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(spin, { toValue: 1, duration: SIDRA_SWAY_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(spin, { toValue: 0, duration: SIDRA_SWAY_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [spins, spin]);
  useEffect(() => {
    if (!run) return undefined;
    let cursor = 0;
    const slides: Animated.CompositeAnimation[] = [];
    for (const m of run.moves) {
      const target = stops[m.seat + 1];
      if (!target) continue;
      slides.push(
        Animated.timing(pos, {
          toValue: target,
          duration: run.slideMs,
          delay: Math.max(0, Math.round(m.at - cursor)),
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        })
      );
      cursor = m.at + run.slideMs;
    }
    if (slides.length === 0) return undefined;
    const seq = Animated.sequence(slides);
    seq.start();
    return () => seq.stop();
  }, [run, stops, pos]);
  if (glyph.kind === 'sprite') {
    const turn = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${SIDRA_TILT_DEG}deg`] });
    const px = SPRITE_PX[glyph.name];
    const off = (px - EMOJI_BOX_PX) / 2;
    return (
      <Animated.Image
        source={SEATING_SPRITES[glyph.name]}
        resizeMode="contain"
        style={[
          styles.scatterSprite,
          { width: px, height: px, left: -off, top: -off, transform: [{ translateX: pos.x }, { translateY: pos.y }, { rotate: turn }] },
        ]}
      />
    );
  }
  return (
    <Animated.Text
      style={[styles.scatter, { left: 0, top: 0, transform: [{ translateX: pos.x }, { translateY: pos.y }, { rotate: `${rotate}deg` }] }]}
    >
      {glyph.text}
    </Animated.Text>
  );
}

/** Corrimiento (margen negativo) que centra un sprite grande sobre la caja del emoji al que reemplaza. */
const spriteShift = (name: SeatingSpriteName) => {
  const off = -(SPRITE_PX[name] - EMOJI_BOX_PX) / 2;
  return { marginLeft: off, marginTop: off };
};

const PAD_H = 40;
const PAD_V = 36;

/**
 * Mesa rectangular esquemática y vertical: cabeceras arriba y abajo, lados largos a izquierda y derecha, numerada en
 * sentido horario desde la cabecera de arriba. Sin scroll horizontal (el ancho es acotado); el alto crece con los
 * lugares de cada lado (lo absorbe el scroll vertical de la pantalla).
 */
export default function SeatingTable({ eventId, n, occupants, direction, blink, seatFade, lite = false, active = true, revealMarkers = true, mateRun = null, festive = false }: Props) {
  const { colors, mode } = useTheme();
  const pal = TABLE[mode === 'dark' ? 'dark' : 'light'];
  const { width: winW } = useWindowDimensions();
  const [outerSize, setOuterSize] = useState({ w: 0, h: 0 });

  const layout = tableLayout(n);
  const slots = seatSlots(n);
  const usable = Math.min(winW - 32, 420);
  const base = Math.max(38, Math.min(60, Math.floor(usable / 6.5)));
  const sq = layout.perSide > 8 ? Math.min(base, 44) : base;
  const cellW = sq + 10;
  const cellH = sq + 19; // cuadrado + nombre
  const sideColsW = layout.perSide > 0 ? 2 * cellW + 4 : 0;
  const body = tableBodySize(n, usable - 2 * PAD_H - sideColsW, cellH);
  const scatter = React.useMemo(() => scatterEmojis(eventId), [eventId]);
  const theme = React.useMemo(() => seatingTheme(festive), [festive]);
  // Sorteo en curso (hay sentido de giro pero los marcadores finales todavía no entran): las medialunas y las cartas
  // quedan quietas donde están y el 🧉 desperdigado recorre la mesa, una parada cerca de cada jugador.
  const drawing = !!direction && !revealMarkers;
  const mateScatter = scatter.find((s) => s.role === 'drink');
  const innerW = body.width - 4; // interior de la mesa (borde de 2 px): las posiciones % del scatter se miden contra él
  const innerH = body.height - 4;
  // Paradas del 🧉: [0] su lugar de partida (la parada del cebador, también antes del sorteo, así no se desliza al empezar) y
  // [1..n] la parada de cada lugar (cerca de ese lugar, sin pisar otros emojis). Con ellas se arma el "mate de ronda"
  // (ver mateSchedule).
  const orbitStops = React.useMemo<MateStop[]>(() => {
    if (!mateScatter) return [];
    const obstacles = scatter.filter((s) => s !== mateScatter).map((s) => ({ x: s.left * innerW, y: s.top * innerH }));
    const orbit = mateOrbitStops({ n, width: innerW, height: innerH, cellH, sq, obstacles });
    const home = orbit[mateCebadorSeat(eventId, n)] ?? { x: mateScatter.left * innerW, y: mateScatter.top * innerH };
    return [home, ...orbit];
  }, [scatter, mateScatter, eventId, n, innerW, innerH, cellH, sq]);
  // Copas (Navidraft): una 🍷 sobre la mesa por lugar (x/y = esquina de su caja), debajo de la parada de ese lugar, sin salirse de la mesa.
  // Se calculan para TODOS los lugares (así los mantecoles las esquivan igual antes y después del sorteo); se dibujan solo las ocupadas.
  const allCopas = React.useMemo(() => {
    const out = new Map<number, { x: number; y: number }>();
    if (!theme.seatExtra || orbitStops.length === 0) return out;
    for (let seat = 1; seat <= n; seat += 1) {
      const stop = orbitStops[seat];
      if (!stop) continue;
      const cx = stop.x + EMOJI_BOX_PX / 2;
      const cy = stop.y + EMOJI_BOX_PX / 2 + SPRITE_PX.sidra / 2;
      out.set(seat, {
        x: Math.min(Math.max(0, cx - COPA_BOX_PX / 2), Math.max(0, innerW - COPA_BOX_PX)),
        y: Math.min(Math.max(0, cy - COPA_BOX_PX / 2), Math.max(0, innerH - COPA_BOX_PX)),
      });
    }
    return out;
  }, [theme.seatExtra, orbitStops, n, innerW, innerH]);
  const copaPlaces = React.useMemo(
    () => Array.from(occupants.keys()).flatMap((seat) => (allCopas.has(seat) ? [{ seat, ...allCopas.get(seat)! }] : [])),
    [allCopas, occupants]
  );
  // Paradas de la botella: sirviendo. Queda a la IZQUIERDA de cada copa y el pico (arriba de la botella, inclinada SIDRA_TILT_DEG
  // hacia la derecha) apunta a la copa. La botella no se recorta: puede salirse de la mesa.
  const mateStops = React.useMemo<MateStop[]>(() => {
    if (!theme.seatExtra || allCopas.size === 0) return orbitStops;
    const L = SPRITE_PX.sidra * SIDRA_NECK_REACH;
    const tipX = Math.sin((SIDRA_TILT_DEG * Math.PI) / 180) * L;
    const tipY = Math.cos((SIDRA_TILT_DEG * Math.PI) / 180) * L;
    const serving = orbitStops.slice(1).map((orbit, i) => {
      const c = allCopas.get(i + 1);
      if (!c) return orbit;
      const bcx = c.x + COPA_BOX_PX / 2 - tipX - 2;
      const bcy = c.y + COPA_BOX_PX / 2 + tipY - 6;
      return { x: bcx - EMOJI_BOX_PX / 2, y: bcy - EMOJI_BOX_PX / 2 };
    });
    const home = serving[mateCebadorSeat(eventId, n)] ?? orbitStops[0];
    return [home, ...serving];
  }, [theme.seatExtra, allCopas, orbitStops, eventId, n]);
  // Posición (px) y giro de cada sprite desperdigado: los mantecoles se corren de las copas y giran en cualquier ángulo.
  const spriteSpots = React.useMemo(() => {
    const copaCenters = Array.from(allCopas.values()).map((c) => ({ x: c.x + COPA_BOX_PX / 2, y: c.y + COPA_BOX_PX / 2 }));
    // Las cartas 🃏 (emojis en su celda) también son obstáculos: el mantecol no las pisa.
    const cardCenters = scatter
      .filter((s) => theme[s.role].kind === 'emoji' && s.role === 'cards')
      .map((s) => ({ x: s.left * innerW + EMOJI_BOX_PX / 2, y: s.top * innerH + EMOJI_BOX_PX / 2 }));
    const obstacles = [...copaCenters, ...cardCenters];
    return scatter.map((s, i) => {
      const glyph = theme[s.role];
      if (glyph.kind !== 'sprite' || glyph.name !== 'mantecol') return null;
      const c = nudgeAwayFrom(
        { x: s.left * innerW + EMOJI_BOX_PX / 2, y: s.top * innerH + EMOJI_BOX_PX / 2 },
        obstacles,
        SPRITE_PX.mantecol * 0.3 + COPA_BOX_PX / 2,
        { width: innerW, height: innerH }
      );
      return { left: c.x - EMOJI_BOX_PX / 2, top: c.y - EMOJI_BOX_PX / 2, rotate: scatterSpin(eventId, i) };
    });
  }, [scatter, theme, allCopas, innerW, innerH, eventId]);
  // Primer receptor: al azar, distinto en cada sorteo y estable mientras éste dura (se vuelve a sortear fuera del sorteo).
  const [firstPick, setFirstPick] = useState(() => Math.random());
  useEffect(() => {
    if (!drawing) setFirstPick(Math.random());
  }, [drawing]);
  // Cronograma del mate: se arma cuando la pantalla arranca el sorteo (mateRun) y no depende de los flashes.
  const mateRunId = mateRun?.id ?? null;
  const mateRunMs = mateRun?.totalMs ?? 0;
  const mateTimeline = React.useMemo(() => {
    if (mateRunId == null) return null;
    const cebador = mateCebadorSeat(eventId, n);
    const receivers = mateReceivers({ n, direction: mateDirection(direction ?? 'cw', 1), cebador, firstPick });
    const sch = festive
      ? mateSchedule({ totalMs: mateRunMs, receivers, cebador, cycles: 2, brewShare: 0.6, slideShare: 0.8 })
      : mateSchedule({ totalMs: mateRunMs, receivers, cebador });
    return { moves: sch.moves, slideMs: sch.slideMs };
  }, [mateRunId, mateRunMs, n, eventId, direction, firstPick, festive]);

  const slotOf = (zone: SeatSlot['zone'], row = 0) => slots.find((s) => s.zone === zone && s.row === row);

  const renderSeat = (slot: SeatSlot | undefined) => {
    if (!slot) return null;
    const occ = occupants.get(slot.seat);
    const fade = seatFade?.[slot.seat - 1];
    return (
      <View key={slot.seat} style={[styles.cell, { width: cellW }]}>
        <View style={[styles.seat, { width: sq, height: sq }]}>
          <Animated.View style={fade ? { opacity: fade } : undefined}>
            {occ ? (
              <Animated.View style={blink ? { opacity: blink } : undefined}>
                {lite ? (
                  <RouletteAvatar
                    participantId={occ.participantId}
                    isMemberB={occ.member === 'b'}
                    diameter={sq - 14}
                    letter={occ.name.trim().slice(0, 1).toUpperCase() || '?'}
                  />
                ) : (
                  <PlayerAvatar
                    userId={occ.userId}
                    participantId={occ.participantId}
                    isMemberB={occ.member === 'b'}
                    size="small"
                    diameter={sq - 14}
                    withColorBorder={false}
                  />
                )}
              </Animated.View>
            ) : null}
          </Animated.View>
          {/* Insignia con el número: SIEMPRE después del avatar (por encima), fuera del Animated.View que parpadea en la
              ruleta, en la esquina superior izquierda (la esquina de las estrellas shiny es la superior derecha). */}
          <View style={styles.badge} pointerEvents="none">
            <Text style={styles.badgeTxt}>{slot.seat}</Text>
          </View>
        </View>
        <Animated.Text style={[styles.name, { color: colors.text }, fade ? { opacity: fade } : null]} numberOfLines={1}>
          {occ ? occ.name : ' '}
        </Animated.Text>
      </View>
    );
  };

  const sideRows = Array.from({ length: layout.perSide }, (_, i) => i);
  const col = (zone: 'left' | 'right') => (
    <View style={{ width: cellW, height: body.height, justifyContent: 'space-evenly' }}>
      {sideRows.map((r) => renderSeat(slotOf(zone, r)))}
    </View>
  );

  const first = direction;
  const vortexSize = 46;
  return (
    <View
      style={styles.outer}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setOuterSize((prev) => (Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1 ? prev : { w: width, h: height }));
      }}
    >
      {first && revealMarkers ? (
        <FadeIn style={StyleSheet.absoluteFill}>
          <CircuitOverlay width={outerSize.w} height={outerSize.h} direction={first} color={pal.packs} />
        </FadeIn>
      ) : null}
      <View style={styles.layout}>
        {layout.top ? <View style={styles.headerRow}>{renderSeat(slotOf('top'))}</View> : null}
        <View style={styles.middle}>
          {layout.perSide > 0 ? col('left') : null}
          <View style={[styles.body, { width: body.width, height: body.height, backgroundColor: pal.bg, borderColor: pal.border }]}>
            {theme.seatExtra && !(first && revealMarkers)
              ? copaPlaces.map((c) => (
                  <Animated.Text
                    key={`copa-${c.seat}`}
                    pointerEvents="none"
                    style={[styles.copa, { left: c.x, top: c.y }, seatFade?.[c.seat - 1] ? { opacity: seatFade[c.seat - 1] } : null]}
                  >
                    {theme.seatExtra}
                  </Animated.Text>
                ))
              : null}
            {first && revealMarkers ? (
              <>
              {theme.seatExtra ? (
                <FadeIn style={StyleSheet.absoluteFill}>
                  <Image
                    source={SEATING_SPRITES.sidra}
                    resizeMode="contain"
                    style={[styles.scatterSprite, { width: SPRITE_PX.sidra, height: SPRITE_PX.sidra, left: innerW * 0.28 - SPRITE_PX.sidra / 2, bottom: 2 }]}
                  />
                  <Image
                    source={SEATING_SPRITES.mantecol}
                    resizeMode="contain"
                    style={[styles.scatterSprite, { width: SPRITE_PX.mantecol, height: SPRITE_PX.mantecol, left: innerW * 0.72 - SPRITE_PX.mantecol / 2, bottom: 2, transform: [{ rotate: '-14deg' }] }]}
                  />
                </FadeIn>
              ) : null}
              <FadeIn style={styles.vortexRow}>
                <Vortex emoji="🃏" color={pal.packs} direction={packDirection(first, 1)} size={vortexSize} active={active} />
                <Vortex emoji="🧉" color={pal.mate} direction={mateDirection(first, 1)} size={vortexSize} active={active} />
                <Vortex emoji="🚬" color={pal.mate} direction={mateDirection(first, 1)} size={vortexSize} active={active} />
              </FadeIn>
              </>
            ) : (
              <>
                {scatter.map((s, i) => {
                  if (drawing && s === mateScatter) return null;
                  const glyph = theme[s.role];
                  const place =
                    // El mate fuera del sorteo ya está en la parada del cebador (en px); el resto, en su celda (%).
                    s === mateScatter && mateStops.length > 0
                      ? { left: mateStops[0].x, top: mateStops[0].y }
                      : { left: `${s.left * 100}%` as const, top: `${s.top * 100}%` as const };
                  const spot = spriteSpots[i];
                  const placed = spot ? { left: spot.left, top: spot.top } : place;
                  const tilt = {
                    transform: [{ rotate: `${spot ? spot.rotate : glyph.kind === 'sprite' && glyph.name === 'sidra' ? 0 : s.rotate}deg` }],
                  };
                  return glyph.kind === 'sprite' ? (
                    <Image
                      key={i}
                      source={SEATING_SPRITES[glyph.name]}
                      resizeMode="contain"
                      style={[styles.scatterSprite, { width: SPRITE_PX[glyph.name], height: SPRITE_PX[glyph.name] }, placed, spriteShift(glyph.name), tilt]}
                    />
                  ) : (
                    <Text key={i} style={[styles.scatter, place, tilt]}>
                      {glyph.text}
                    </Text>
                  );
                })}
                {drawing && mateScatter && mateStops.length > 0 ? (
                  <OrbitingMate stops={mateStops} run={mateTimeline} rotate={mateScatter.rotate} glyph={theme.drink} />
                ) : null}
              </>
            )}
          </View>
          {layout.perSide > 0 ? col('right') : null}
        </View>
        {layout.bottom ? <View style={styles.headerRow}>{renderSeat(slotOf('bottom'))}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Anillo exterior para las flechas curvas del circuito (fuera de la mesa y de los avatares sentados).
  outer: { alignSelf: 'center', paddingVertical: PAD_V, paddingHorizontal: PAD_H, position: 'relative' },
  layout: { alignItems: 'center' },
  headerRow: { alignItems: 'center' },
  middle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  body: {
    marginHorizontal: 2,
    borderWidth: 2,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    // Sin recorte: la sidra se ve completa aunque se salga de la mesa; la mesa va por encima de los lugares vecinos.
    zIndex: 2,
    elevation: 2,
  },
  vortexRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 4 },
  scatter: { position: 'absolute', fontSize: 22, lineHeight: 26 },
  scatterSprite: { position: 'absolute' },
  copa: { position: 'absolute', width: COPA_BOX_PX, textAlign: 'center', fontSize: COPA_FONT_PX, lineHeight: COPA_BOX_PX },
  cell: { alignItems: 'center' },
  seat: {
    backgroundColor: SEAT_BG,
    borderWidth: 1.5,
    borderColor: SEAT_BORDER,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -6,
    left: -6,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: BADGE_BG,
    borderWidth: 1.5,
    borderColor: BADGE_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    elevation: 10,
  },
  badgeTxt: { fontSize: 10, lineHeight: 12, fontWeight: '800', color: BADGE_TXT },
  name: { fontSize: 10, marginTop: 2, maxWidth: '100%', textAlign: 'center' },
});
