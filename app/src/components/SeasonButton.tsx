import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SEASON_BUTTON_COLORS, seasonAccentColor, type SeasonKind } from '../lib/seasonColors';
import { useTheme, useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';
import type { SeasonDotTone } from '../lib/seasonRecap';
import SeasonMedallion from './SeasonMedallion';
import UnseenDot from './UnseenDot';

type Props = {
  kind: SeasonKind;
  title: string;
  subtitle: string;
  /** La temporada en curso va más presente: filete más ancho, marco más grueso y un leve relleno. */
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
  /** Puntito: 'recap' = wrap sin ver (violeta), 'achievement' = logros sin ver (rojo). */
  dot?: SeasonDotTone;
};

/** Botón de temporada del Ranking: marco y filete con los colores de su estación. */
export default function SeasonButton({ kind, title, subtitle, active, onPress, disabled, dot }: Props) {
  const { colors, mode } = useTheme();
  const styles = useThemedStyles(createStyles);
  const c = SEASON_BUTTON_COLORS[kind][mode];
  return (
    <TouchableOpacity
      style={[
        styles.btn,
        active ? styles.active : styles.previous,
        { borderColor: c.frame, borderLeftColor: c.stripe },
        disabled && styles.disabled,
      ]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
    >
      {/* 1A = 10% del color de la estación sobre el fondo. */}
      {active ? <View style={[StyleSheet.absoluteFill, { backgroundColor: `${seasonAccentColor(kind, mode)}1A`, borderRadius: 6 }]} /> : null}
      <Text style={[styles.title, { color: c.ink }]}>{title}</Text>
      <Text style={[styles.sub, { color: active ? c.ink : colors.textSecondary }]}>{subtitle}</Text>
      <SeasonMedallion kind={kind} borderColor={c.frame} style={styles.corner} />
      {dot ? <UnseenDot tone={dot === 'recap' ? 'recap' : 'default'} style={styles.dotPos} /> : null}
    </TouchableOpacity>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    btn: {
      backgroundColor: c.background,
      borderRadius: 10,
      paddingVertical: 14,
      paddingHorizontal: 30,
      alignItems: 'center',
    },
    active: { borderWidth: 2, borderLeftWidth: 12 },
    previous: { borderWidth: 1.5, borderLeftWidth: 6 },
    disabled: { opacity: 0.5 },
    title: { fontSize: 16, fontWeight: '800', textAlign: 'center' },
    sub: { fontSize: 12, marginTop: 3, textAlign: 'center' },
    corner: { position: 'absolute', right: -5, bottom: -5 },
    dotPos: { position: 'absolute', top: -6, right: -6 },
  });
