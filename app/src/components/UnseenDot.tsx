import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { RECAP_DOT_COLOR } from '../lib/seasonColors';
import { useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

type Props = {
  style?: StyleProp<ViewStyle>;
  /** 'recap': wrap de temporada sin ver (violeta). Por defecto, el rojo de "algo sin ver". */
  tone?: 'default' | 'recap';
};

/** Punto de "no visto". No captura toques. Se posiciona desde afuera con `style`. */
export default function UnseenDot({ style, tone = 'default' }: Props) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      pointerEvents="none"
      style={[styles.dot, tone === 'recap' && { backgroundColor: RECAP_DOT_COLOR }, style]}
      accessibilityLabel={tone === 'recap' ? 'Hay un resumen de temporada sin ver' : 'Hay algo sin ver'}
    />
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    dot: {
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: c.status.error.solid,
      borderWidth: 2,
      borderColor: c.background,
    },
  });
