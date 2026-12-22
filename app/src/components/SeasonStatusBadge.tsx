import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SeasonStatus } from '../lib/seasonDisplay';
import { useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

/** Etiqueta "Finalizada" / "Pendiente" de una temporada terminada. */
export default function SeasonStatusBadge({ status }: { status: SeasonStatus }) {
  const styles = useThemedStyles(createStyles);
  const pending = status === 'pending';
  return (
    <View style={[styles.badge, pending ? styles.badgePending : styles.badgeFinished]}>
      <Text style={[styles.txt, pending ? styles.txtPending : styles.txtFinished]}>
        {pending ? 'Pendiente' : 'Finalizada'}
      </Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    badge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
    badgePending: { backgroundColor: c.status.warning.subtle },
    badgeFinished: { backgroundColor: c.backgroundAlt },
    txt: { fontSize: 11, fontWeight: '700' },
    txtPending: { color: c.status.warning.text },
    txtFinished: { color: c.textBody },
  });
