import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MainStackParamList } from '../navigation/mainStackParams';
import RoundRobinRulesContent from './rules/roundRobinRulesContent';
import SwissRulesContent from './rules/swissRulesContent';
import CopaRulesContent from './rules/copaRulesContent';
import { BasicConceptsContent, PointsAndRankingContent } from './rules/commonRulesContent';
import { useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

type Props = NativeStackScreenProps<MainStackParamList, 'CompetitionRules'>;
/** Nivel 1: lo común a todos los formatos de competición, o el reglamento de cada formato. */
type TopLevel = 'common' | 'formats';
type FormatTab = 'round_robin' | 'swiss' | 'copa' | 'two_headed_giant';
type CommonTab = 'concepts' | 'points';

const TOP_LEVELS: { value: TopLevel; label: string }[] = [
  { value: 'common', label: 'Común a todos los formatos' },
  { value: 'formats', label: 'Formato de competición' },
];

/** Nombres EXACTOS de las opciones del selector "Formato de competición" de la pantalla de crear evento (CreateEventScreen). */
const FORMAT_TABS: { value: FormatTab; label: string }[] = [
  { value: 'round_robin', label: 'Todos contra todos' },
  { value: 'swiss', label: 'Suizo + Top 4' },
  { value: 'copa', label: 'Copa' },
  { value: 'two_headed_giant', label: 'Gigante de dos cabezas' },
];

const COMMON_TABS: { value: CommonTab; label: string }[] = [
  { value: 'concepts', label: 'Conceptos básicos' },
  { value: 'points', label: 'Puntos y ranking' },
];

function Segmented<T extends string>({
  options,
  value,
  onChange,
  level = 'sub',
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  /** 'top': pestañas grandes con subrayado (primer nivel). 'sub': botones chicos en caja (segundo nivel). */
  level?: 'top' | 'sub';
}) {
  const styles = useThemedStyles(createStyles);
  if (level === 'top') {
    return (
      <View style={styles.topTabs}>
        {options.map((opt) => {
          const selected = value === opt.value;
          return (
            <TouchableOpacity
              key={opt.value}
              style={[styles.topTab, selected && styles.topTabSelected]}
              onPress={() => onChange(opt.value)}
            >
              <Text style={[styles.topTabTxt, selected && styles.topTabTxtSelected]}>{opt.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    );
  }
  return (
    <View style={styles.segmented}>
      {options.map((opt) => {
        const selected = value === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            style={[styles.segment, selected && styles.segmentSelected]}
            onPress={() => onChange(opt.value)}
          >
            <Text style={[styles.segmentTxt, selected && styles.segmentTxtSelected]}>{opt.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default function CompetitionRulesScreen(_props: Props) {
  const styles = useThemedStyles(createStyles);
  const [top, setTop] = useState<TopLevel>('common');
  const [commonTab, setCommonTab] = useState<CommonTab>('concepts');
  const [formatTab, setFormatTab] = useState<FormatTab>('round_robin');

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scroll}>
      <Segmented level="top" options={TOP_LEVELS} value={top} onChange={setTop} />

      {top === 'common' ? (
        <>
          <Segmented options={COMMON_TABS} value={commonTab} onChange={setCommonTab} />
          {commonTab === 'concepts' ? <BasicConceptsContent /> : <PointsAndRankingContent />}
        </>
      ) : (
        <>
          <Segmented options={FORMAT_TABS} value={formatTab} onChange={setFormatTab} />
          {formatTab === 'round_robin' ? (
            <RoundRobinRulesContent />
          ) : formatTab === 'swiss' ? (
            <SwissRulesContent />
          ) : formatTab === 'copa' ? (
            <CopaRulesContent />
          ) : (
            <View style={styles.placeholderWrap}>
              <Text style={styles.placeholderTxt}>Próximamente</Text>
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    scroll: { padding: 24, paddingBottom: 40 },
    topTabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.divider, marginBottom: 16 },
    topTab: { flex: 1, paddingVertical: 14, alignItems: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent', marginBottom: -1 },
    topTabSelected: { borderBottomColor: c.accent },
    topTabTxt: { fontSize: 16, fontWeight: '800', color: c.textMuted, textAlign: 'center' },
    topTabTxtSelected: { color: c.accent },
    segmented: {
      flexDirection: 'row',
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 8,
      overflow: 'hidden',
      marginBottom: 12,
    },
    segment: { flex: 1, paddingVertical: 12, paddingHorizontal: 4, alignItems: 'center', backgroundColor: c.card },
    segmentSelected: { backgroundColor: c.accent },
    segmentTxt: { fontSize: 12, color: c.text, fontWeight: '500', textAlign: 'center' },
    segmentTxtSelected: { color: c.onAccent },
    placeholderWrap: { alignItems: 'center', paddingVertical: 40 },
    placeholderTxt: { fontSize: 15, color: c.textMuted, fontWeight: '500' },
  });
