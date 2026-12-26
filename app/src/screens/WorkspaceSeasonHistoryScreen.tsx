import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { MainStackParamList } from '../navigation/mainStackParams';
import SeasonStatusBadge from '../components/SeasonStatusBadge';
import UnseenDot from '../components/UnseenDot';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchSeasonStatus,
  fetchUnseenRecapSeasonIds,
  fetchWorkspaceSeasons,
  phaseSubtitle,
  syncWorkspaceSeasons,
  type SeasonRow,
} from '../lib/seasons';
import type { SeasonStatus } from '../lib/seasonDisplay';
import { useTheme, useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

type Props = NativeStackScreenProps<MainStackParamList, 'WorkspaceSeasonHistory'>;

export default function WorkspaceSeasonHistoryScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { workspaceId } = route.params;
  const { user } = useAuth();
  const [recapUnseen, setRecapUnseen] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [seasons, setSeasons] = useState<SeasonRow[]>([]);
  const [statuses, setStatuses] = useState<Record<string, SeasonStatus | null>>({});

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      setLoading(true);
      (async () => {
        // Cierra las que ya se puedan cerrar antes de listar, así el estado mostrado es el vigente.
        await syncWorkspaceSeasons(workspaceId);
        const all = await fetchWorkspaceSeasons(workspaceId);
        if (cancelled) return;
        const past = all.filter((s) => s.phase === 'finishing' || s.phase === 'closed').reverse();
        const entries = await Promise.all(past.map(async (s) => [s.season_id, await fetchSeasonStatus(s)] as const));
        if (cancelled) return;
        const unseen = user?.id ? await fetchUnseenRecapSeasonIds(past, user.id) : new Set<string>();
        if (cancelled) return;
        setRecapUnseen(unseen);
        setStatuses(Object.fromEntries(entries));
        setSeasons(past);
        setLoading(false);
      })();
      return () => {
        cancelled = true;
      };
    }, [workspaceId, user?.id])
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scroll}>
      {seasons.length === 0 ? (
        <Text style={styles.empty}>Todavía no hay temporadas terminadas.</Text>
      ) : (
        seasons.map((s) => (
          <TouchableOpacity
            key={s.season_id}
            style={styles.row}
            activeOpacity={0.7}
            onPress={() => navigation.navigate('WorkspaceSeason', { workspaceId, seasonId: s.season_id })}
            accessibilityRole="button"
          >
            <View style={styles.rowMain}>
              <View style={styles.nameRow}>
                <Text style={styles.name}>{s.name}</Text>
                {recapUnseen.has(s.season_id) ? <UnseenDot tone="recap" /> : null}
              </View>
              <Text style={styles.sub}>{phaseSubtitle(s)}</Text>
            </View>
            {statuses[s.season_id] ? <SeasonStatusBadge status={statuses[s.season_id]!} /> : null}
          </TouchableOpacity>
        ))
      )}
    </ScrollView>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    scroll: { padding: 16, paddingBottom: 40 },
    centered: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background },
    empty: { fontSize: 14, color: c.textMuted, fontStyle: 'italic', paddingVertical: 24, textAlign: 'center' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.divider,
      gap: 10,
    },
    rowMain: { flex: 1 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    name: { fontSize: 16, fontWeight: '700', color: c.text },
    sub: { fontSize: 12, color: c.textSecondary, marginTop: 2 },
  });
