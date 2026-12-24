import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * Gorro de Papá Noel (Navidraft) dibujado en SVG, sin assets. Se apoya por ENCIMA del borde superior del avatar, centrado y apenas
 * ladeado, como un gorro puesto en la cabeza. Es contenido (colores fijos, iguales en claro y oscuro) y no recibe toques.
 *
 * Se monta como hijo de un contenedor con `position: relative` que mide lo mismo que el avatar (o lo contiene); se dibuja
 * hacia arriba, fuera del contenedor (los contenedores de avatar no recortan). `diameter` es el lado visible del avatar y
 * `offsetTop` la distancia entre el borde superior del contenedor y el del avatar (0 si coinciden).
 */

const HAT_RED = '#D42426';
const HAT_RED_DARK = '#9B1C1C';
const HAT_WHITE = '#FFFFFF';
const HAT_WHITE_EDGE = '#CBD5E1';

/** Proporciones del gorro respecto del diámetro del avatar. */
const HAT_WIDTH_RATIO = 0.62;
const HAT_ASPECT = 0.8; // alto / ancho (viewBox 100 x 80)
/** Cuánto del alto queda por encima del borde del avatar (el resto "calza" sobre la cabeza). */
const HAT_RISE_RATIO = 0.6;
const HAT_TILT_DEG = -7;

export function festiveHatMetrics(diameter: number): { width: number; height: number; top: number } {
  const width = Math.max(10, diameter * HAT_WIDTH_RATIO);
  const height = width * HAT_ASPECT;
  return { width, height, top: -height * HAT_RISE_RATIO };
}

export default function FestiveBadge({ diameter, offsetTop = 0 }: { diameter: number; offsetTop?: number }) {
  const m = festiveHatMetrics(diameter);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.layer, { top: offsetTop + m.top, height: m.height }]}
    >
      <Svg width={m.width} height={m.height} viewBox="0 0 100 80" style={{ transform: [{ rotate: `${HAT_TILT_DEG}deg` }] }}>
        {/* Cuerpo del gorro */}
        <Path
          d="M12 62 C 14 30, 38 8, 68 12 C 80 14, 86 32, 90 62 Z"
          fill={HAT_RED}
          stroke={HAT_RED_DARK}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {/* Pompón */}
        <Circle cx={70} cy={12} r={9.5} fill={HAT_WHITE} stroke={HAT_WHITE_EDGE} strokeWidth={1.5} />
        {/* Ribete */}
        <Rect x={5} y={56} width={90} height={20} rx={10} fill={HAT_WHITE} stroke={HAT_WHITE_EDGE} strokeWidth={1.5} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  // Capa que ocupa todo el ancho del contenedor y centra el gorro. Por encima del recorte del avatar y por debajo de las estrellas shiny (999).
  layer: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 5,
    elevation: 5,
  },
});
