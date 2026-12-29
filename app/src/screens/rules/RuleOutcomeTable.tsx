import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useThemedStyles } from '../../theme';
import type { ThemeColors } from '../../theme';

export type RuleOutcomeRow = {
  /** Etiqueta de la posición: "1°", "2°", "3°", "Sin puntos"… */
  pos: string;
  name: string;
  note?: string;
  /** Fila "sin puntos" (se atenúa). */
  muted?: boolean;
};

/** Resultado de repartir las posiciones al dar por concluido: quién cobra qué y por qué. */
export default function RuleOutcomeTable({ rows }: { rows: RuleOutcomeRow[] }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <Text style={[styles.cell, styles.posCol, styles.headerTxt]}>Puesto</Text>
        <Text style={[styles.cell, styles.nameCol, styles.headerTxt]}>Jugador</Text>
        <Text style={[styles.cell, styles.noteCol, styles.headerTxt]}>Motivo</Text>
      </View>
      {rows.map((r, i) => (
        <View key={`${r.pos}-${r.name}-${i}`} style={[styles.row, i > 0 && styles.rowBorder]}>
          <Text style={[styles.cell, styles.posCol, styles.posTxt, r.muted && styles.muted]}>{r.pos}</Text>
          <Text style={[styles.cell, styles.nameCol, r.muted && styles.muted]}>{r.name}</Text>
          <Text style={[styles.cell, styles.noteCol, styles.noteTxt]}>{r.note ?? ''}</Text>
        </View>
      ))}
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    wrap: { borderWidth: 1, borderColor: c.divider, borderRadius: 12, overflow: 'hidden' },
    header: { flexDirection: 'row', backgroundColor: c.card },
    row: { flexDirection: 'row' },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    cell: { fontSize: 13, color: c.text, paddingVertical: 8, paddingHorizontal: 10 },
    headerTxt: { fontWeight: '700' },
    posCol: { width: 78 },
    nameCol: { width: 78 },
    noteCol: { flex: 1 },
    posTxt: { fontWeight: '700' },
    noteTxt: { color: c.textBody, fontSize: 12 },
    muted: { color: c.textMuted },
  });
