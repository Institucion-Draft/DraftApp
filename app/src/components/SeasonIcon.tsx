import React from 'react';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';
import type { SeasonKind } from '../lib/seasonColors';

const ANGLES = [0, 60, 120, 180, 240, 300];

/** Símbolo de la estación (flor, sol, hoja que cae, copo; sin estación, un punto con aro), dibujado en una grilla de 24x24. */
export default function SeasonIcon({ kind, color, size = 16 }: { kind: SeasonKind | null; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {kind === null ? (
        <G stroke={color} strokeWidth={2} fill="none">
          <Circle cx={12} cy={12} r={8} />
          <Circle cx={12} cy={12} r={3} fill={color} />
        </G>
      ) : kind === 'spring' ? (
        <G>
          {[0, 72, 144, 216, 288].map((a) => (
            <Circle key={a} cx={12} cy={6.5} r={4.6} fill={color} transform={`rotate(${a} 12 12)`} />
          ))}
          <Circle cx={12} cy={12} r={2.6} fill="#f6c945" />
        </G>
      ) : kind === 'summer' ? (
        <G stroke={color} strokeWidth={2.2} strokeLinecap="round">
          <Circle cx={12} cy={12} r={5} fill={color} />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <Line key={a} x1={12} y1={1.5} x2={12} y2={4} transform={`rotate(${a} 12 12)`} />
          ))}
        </G>
      ) : kind === 'autumn' ? (
        <G>
          <Path d="M20 4C10 3 4 8 5 16c8 2 15-2 15-12z" fill={color} />
          <Path d="M3 21c3-5 6-8 12-12" stroke={color} strokeWidth={1.8} fill="none" strokeLinecap="round" />
          <Path d="M13 19.5q3 2 6 0M16.5 15.5q2 1.500 4.500 0" stroke={color} strokeWidth={1.4} fill="none" strokeLinecap="round" />
        </G>
      ) : (
        <G stroke={color} strokeWidth={1.8} strokeLinecap="round" fill="none">
          {ANGLES.map((a) => (
            <Path key={a} d="M12 12V2M9.500 3.500L12 6l2.500-2.500" transform={`rotate(${a} 12 12)`} />
          ))}
        </G>
      )}
    </Svg>
  );
}
