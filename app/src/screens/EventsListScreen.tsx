import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SectionList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Animated,
  Image,
  Alert,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFonts } from 'expo-font';
import { BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque/700Bold';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import type { MainStackParamList } from '../navigation/mainStackParams';
import type { EventType, EventStatus } from '../lib/database.types';
import { avatarPublicUrl, defaultAvatarPublicUrl } from '../lib/avatarUrl';
import { fetchGroupAvatarUrls } from '../lib/workspaceAvatars';
import { getEventStatusLabel } from '../lib/labels';
import { groupEventsBySeason, type CalendarEntry } from '../lib/seasonDisplay';
import { seasonAccentColor } from '../lib/seasonColors';
import { formatEventMode } from '../lib/eventMode';
import { hierarchicalHeaderBack } from '../navigation/hierarchicalBack';
import SeasonMedallion from '../components/SeasonMedallion';
import FestiveBadge from '../components/FestiveBadge';
import { isNavidraftFestiveEvent } from '../lib/navidraft';
import { useTheme, useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';

type Props = NativeStackScreenProps<MainStackParamList, 'EventsList'>;

type EventRow = {
  id: string;
  name: string;
  scheduled_for: string;
  draft_started_at: string | null;
  status: EventStatus;
  event_type: EventType;
  competition_format: string | null;
  match_format: string | null;
  top_size: number | null;
  topcut_format: string | null;
  cube_id: string | null;
  venue_id: string | null;
  champion_user_id: string | null;
  has_shiny_participant: boolean;
  is_official: boolean;
};

/** Precarga imágenes remotas sin esperar más de `timeoutMs` ni rechazar nunca. */
async function prefetchImages(uris: (string | null | undefined)[], timeoutMs: number): Promise<void> {
  const list = Array.from(new Set(uris.filter((u): u is string => !!u)));
  if (list.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([Promise.all(list.map((u) => Image.prefetch(u).catch(() => false))), timeout]);
  if (timer) clearTimeout(timer);
}

function relationOne<T>(rel: T | T[] | null | undefined): T | null {
  if (rel == null) return null;
  return Array.isArray(rel) ? rel[0] ?? null : rel;
}

export default function EventsListScreen({ navigation, route }: Props) {
  const { colors, mode } = useTheme();
  // Si la fuente tarda o falla, los títulos quedan en la del sistema: no se bloquea la pantalla.
  const [titleFontLoaded] = useFonts({ BricolageGrotesque_700Bold });
  const styles = useThemedStyles(createStyles);
  const { workspaceId } = route.params;
  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: hierarchicalHeaderBack(navigation, 'WorkspaceDetail', { workspaceId }),
    });
  }, [navigation, workspaceId]);
  const [items, setItems] = useState<EventRow[]>([]);
  const [calendar, setCalendar] = useState<CalendarEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cubeMap, setCubeMap] = useState<Record<string, string>>({});
  const [venueMap, setVenueMap] = useState<Record<string, string>>({});
  const [participantCounts, setParticipantCounts] = useState<Record<string, number>>({});
  const [championAvatars, setChampionAvatars] = useState<Record<string, string | null>>({});
  const [championNames, setChampionNames] = useState<Record<string, string>>({});
  const [championMemberBAvatars, setChampionMemberBAvatars] = useState<Record<string, string | null>>({});
  const firstLoadRef = useRef(true);
  const pulse = useRef(new Animated.Value(1)).current;

  const startPulse = useCallback(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.4, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    ).start();
  }, [pulse]);

  const load = useCallback(async () => {
    const [eventsRes, cubesRes, venuesRes, calendarRes] = await Promise.all([
      supabase
        .from('draft_events')
        .select('id, name, scheduled_for, draft_started_at, status, event_type, competition_format, match_format, top_size, topcut_format, cube_id, venue_id, champion_user_id, has_shiny_participant, is_official')
        .eq('workspace_id', workspaceId)
        .is('deleted_at', null)
        .order('scheduled_for', { ascending: false }),
      supabase.from('cubes').select('id, name').eq('workspace_id', workspaceId),
      supabase.from('venues').select('id, name').eq('workspace_id', workspaceId),
      supabase.from('season_calendar').select('starts_at, name, kind'),
    ]);
    setCalendar((calendarRes.data ?? []) as CalendarEntry[]);

    if (eventsRes.error) {
      Alert.alert('Error', 'No se pudieron cargar los eventos.');
      setItems([]);
      return;
    }

    const events = (eventsRes.data ?? []) as EventRow[];
    setItems(events);
    setCubeMap(
      Object.fromEntries(((cubesRes.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]))
    );
    setVenueMap(
      Object.fromEntries(((venuesRes.data ?? []) as { id: string; name: string }[]).map((v) => [v.id, v.name]))
    );

    const countEntries = await Promise.all(
      events.map(async (e) => {
        const { count } = await supabase
          .from('event_participants')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', e.id)
          .eq('role', 'player');
        return [e.id, count ?? 0] as const;
      })
    );
    setParticipantCounts(Object.fromEntries(countEntries));

    const championEvents = events.filter((e) => e.champion_user_id);
    if (championEvents.length > 0) {
      const eventIds = championEvents.map((e) => e.id);
      const userIds = Array.from(new Set(championEvents.map((e) => e.champion_user_id!)));

      const [partsRes, usersRes, groupUris] = await Promise.all([
        supabase
          .from('event_participants')
          .select('event_id, user_id, is_shiny, rotated_avatar_id, member_b_user_id, member_b_rotated_avatar_id, member_b_is_shiny, giant_name, default_avatars!event_participants_rotated_avatar_id_fkey (storage_path, storage_path_shiny)')
          .in('event_id', eventIds)
          .in('user_id', userIds)
          .eq('role', 'player'),
        supabase
          .from('users')
          .select('id, display_name, username, custom_avatar_path')
          .in('id', userIds),
        // Respaldo cuando el campeón no tiene Pokémon rotado ni foto: su Pokémon en este grupo (0177).
        fetchGroupAvatarUrls(workspaceId, userIds),
      ]);

      type PartRow = {
        event_id: string;
        user_id: string;
        is_shiny?: boolean;
        member_b_user_id?: string | null;
        member_b_rotated_avatar_id?: string | null;
        member_b_is_shiny?: boolean | null;
        giant_name?: string | null;
        default_avatars?: {
          storage_path: string;
          storage_path_shiny?: string | null;
        } | {
          storage_path: string;
          storage_path_shiny?: string | null;
        }[] | null;
      };
      const partByEventUser = new Map<string, PartRow>();
      for (const row of (partsRes.data ?? []) as PartRow[]) {
        partByEventUser.set(`${row.event_id}:${row.user_id}`, row);
      }

      const userById: Record<
        string,
        {
          display_name?: string | null;
          username?: string | null;
          custom_avatar_path?: string | null;
        }
      > = {};
      for (const row of (usersRes.data ?? []) as Array<{
        id: string;
        display_name?: string | null;
        username?: string | null;
        custom_avatar_path?: string | null;
      }>) {
        userById[row.id] = row;
      }

      const avatarMap: Record<string, string | null> = {};
      const nameMap: Record<string, string> = {};
      for (const e of championEvents) {
        const uid = e.champion_user_id!;
        const part = partByEventUser.get(`${e.id}:${uid}`);
        const user = userById[uid];
        nameMap[e.id] =
          (e.event_type === 'two_headed_giant' && part?.giant_name?.trim())
            ? part.giant_name.trim()
            : (user?.display_name?.trim() || user?.username?.trim() || 'Campeón');

        const rotDa = relationOne(part?.default_avatars);
        let uri: string | null = null;
        if (part?.is_shiny && rotDa?.storage_path_shiny) {
          uri = defaultAvatarPublicUrl(rotDa.storage_path_shiny);
        } else if (rotDa?.storage_path) {
          uri = defaultAvatarPublicUrl(rotDa.storage_path);
        } else {
          uri = avatarPublicUrl(user?.custom_avatar_path ?? null) ?? groupUris[uid] ?? null;
        }
        avatarMap[e.id] = uri;
      }

      type MbDefaultAvatarRow = { id: string; storage_path: string; storage_path_shiny?: string | null };
      const memberBUidByEventId: Record<string, string> = {};
      const allMemberBUids: string[] = [];
      const mbRotatedAvatarIds: string[] = [];
      for (const e of championEvents) {
        if (e.event_type === 'two_headed_giant') {
          const part = partByEventUser.get(`${e.id}:${e.champion_user_id!}`);
          const mbUid = part?.member_b_user_id;
          const mbRavId = part?.member_b_rotated_avatar_id;
          if (mbUid) {
            memberBUidByEventId[e.id] = mbUid;
            allMemberBUids.push(mbUid);
          }
          if (mbRavId) mbRotatedAvatarIds.push(mbRavId);
        }
      }
      const memberBAvatarMap: Record<string, string | null> = {};
      if (allMemberBUids.length > 0) {
        const mbDefaultAvatarsById: Record<string, MbDefaultAvatarRow> = {};
        if (mbRotatedAvatarIds.length > 0) {
          const mbDaRes = await supabase
            .from('default_avatars')
            .select('id, storage_path, storage_path_shiny')
            .in('id', mbRotatedAvatarIds);
          for (const row of (mbDaRes.data ?? []) as MbDefaultAvatarRow[]) {
            mbDefaultAvatarsById[row.id] = row;
          }
        }
        const [mbUsersRes, mbGroupUris] = await Promise.all([
          supabase.from('users').select('id, custom_avatar_path').in('id', allMemberBUids),
          fetchGroupAvatarUrls(workspaceId, allMemberBUids),
        ]);
        const mbUserById: Record<string, { custom_avatar_path?: string | null }> = {};
        for (const row of (mbUsersRes.data ?? []) as Array<{ id: string; custom_avatar_path?: string | null }>) {
          mbUserById[row.id] = row;
        }
        for (const [eid, mbUid] of Object.entries(memberBUidByEventId)) {
          const champUid = championEvents.find((e) => e.id === eid)?.champion_user_id;
          const part = champUid ? partByEventUser.get(`${eid}:${champUid}`) : undefined;
          const mbRavId = part?.member_b_rotated_avatar_id;
          const mbIsShiny = part?.member_b_is_shiny;
          const mbDa = mbRavId ? mbDefaultAvatarsById[mbRavId] : null;
          const mbUser = mbUserById[mbUid];
          let mbUri: string | null = null;
          if (mbIsShiny && mbDa?.storage_path_shiny) {
            mbUri = defaultAvatarPublicUrl(mbDa.storage_path_shiny);
          } else if (mbDa?.storage_path) {
            mbUri = defaultAvatarPublicUrl(mbDa.storage_path);
          } else {
            mbUri = avatarPublicUrl(mbUser?.custom_avatar_path ?? null) ?? mbGroupUris[mbUid] ?? null;
          }
          memberBAvatarMap[eid] = mbUri;
        }
      }
      // Las imágenes del campeón se bajan ANTES de pintarlas: sin esto el círculo aparece vacío (solo la C) hasta que termina la descarga.
      await prefetchImages([...Object.values(avatarMap), ...Object.values(memberBAvatarMap)], 2500);
      setChampionAvatars(avatarMap);
      setChampionNames(nameMap);
      setChampionMemberBAvatars(memberBAvatarMap);
    } else {
      setChampionAvatars({});
      setChampionNames({});
      setChampionMemberBAvatars({});
    }
  }, [workspaceId]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      startPulse();
      void (async () => {
        const first = firstLoadRef.current;
        if (first) {
          setLoading(true);
          firstLoadRef.current = false;
        }
        await load();
        if (!cancelled && first) setLoading(false);
      })();
      return () => {
        cancelled = true;
      };
    }, [load, startPulse])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const isToday = (iso: string) => {
    const d = new Date(iso);
    const n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  };

  const countdown = (iso: string) => {
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return null;
    const mins = Math.floor(ms / 60000);
    const days = Math.floor(mins / 1440);
    const hours = Math.floor((mins % 1440) / 60);
    const minutes = mins % 60;
    return `${days}d ${hours}h ${minutes}m`;
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  // Sin calendario (falló la consulta) se muestra la lista corrida: no se puede saber la temporada de cada evento.
  const sections =
    calendar.length > 0
      ? groupEventsBySeason(items, calendar)
      : items.length > 0
        ? [{ key: 'all', title: '', kind: null, period: null, data: items }]
        : [];

  return (
    <View style={styles.container}>
      <SectionList
        sections={sections}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) =>
          section.title ? (
            <View style={section.key !== sections[0]?.key && styles.seasonGap}>
              <View style={[styles.seasonBar, styles.seasonHeader, { borderLeftColor: seasonAccentColor(section.kind, mode) }]}>
                <View style={styles.seasonTitleRow}>
                  <Text style={[styles.seasonTitle, { color: seasonAccentColor(section.kind, mode) }]} accessibilityRole="header">
                    {section.title}
                  </Text>
                  {/* La línea remata en el círculo: mismo color y sin espacio entre ambos. 73 = 45% de opacidad. */}
                  <View style={styles.seasonRuleWrap}>
                    <View style={[styles.seasonRule, { backgroundColor: `${seasonAccentColor(section.kind, mode)}73` }]} />
                    <SeasonMedallion kind={section.kind} borderColor={`${seasonAccentColor(section.kind, mode)}73`} />
                  </View>
                </View>
                <Text style={styles.seasonMeta}>
                  {section.period ? `${section.period} · ` : ''}
                  {section.data.length} {section.data.length === 1 ? 'evento' : 'eventos'}
                </Text>
              </View>
            </View>
          ) : null
        }
        keyExtractor={(it) => it.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={items.length === 0 ? styles.emptyWrap : styles.listWrap}
        ListEmptyComponent={<Text style={styles.empty}>No hay eventos todavía.</Text>}
        renderItem={({ item, index, section }) => {
          const when = new Date(item.scheduled_for);
          const cdown = countdown(item.scheduled_for);
          const champUri = item.champion_user_id ? championAvatars[item.id] : null;
          const champName = item.champion_user_id ? championNames[item.id] : null;
          const champMemberBUri = item.event_type === 'two_headed_giant' ? (championMemberBAvatars[item.id] ?? null) : null;
          // Gorro de Papá Noel sobre el campeón: evento en la ventana Navidraft (decoración: también sandbox).
          const festive = isNavidraftFestiveEvent({ draftStartedAt: item.draft_started_at, scheduledFor: item.scheduled_for });
          const showShinyCup =
            (item.status === 'completed' || item.status === 'concluded') && item.has_shiny_participant && !!champUri;
          // La barra de la estación se arma por filas: cada una dibuja su tramo, incluido el espacio hasta la siguiente.
          const barStyle = section.title
            ? [
                styles.seasonBar,
                { borderLeftColor: seasonAccentColor(section.kind, mode) },
                index < section.data.length - 1 && styles.seasonBarSpacing,
              ]
            : styles.seasonBarSpacing;
          return (
            <View style={barStyle}>
              <TouchableOpacity style={styles.card} onPress={() => navigation.navigate('EventDetail', { eventId: item.id, workspaceId })}>
                <View style={styles.row}>
                  <View style={styles.body}>
                    <Text style={[styles.name, titleFontLoaded && styles.nameFont]}>{item.name}</Text>
                    <Text style={styles.meta}>
                      {when.toLocaleString('es-AR', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Text>
                    <Text style={styles.meta}>Estado: {getEventStatusLabel(item.status)}</Text>
                    <Text style={styles.meta}>
                      Formato de competición:{' '}
                      {formatEventMode(item.event_type, item.competition_format, item.top_size, item.match_format, item.topcut_format) || '—'}
                    </Text>
                    <Text style={styles.meta}>Cubo: {item.cube_id ? cubeMap[item.cube_id] ?? '—' : 'Sin definir'}</Text>
                    <Text style={styles.meta}>Sede: {item.venue_id ? venueMap[item.venue_id] ?? '—' : 'Sin definir'}</Text>
                    <Text style={styles.meta}>Participantes: {(participantCounts[item.id] ?? 0) * (item.event_type === 'two_headed_giant' ? 2 : 1)}</Text>
                    {isToday(item.scheduled_for) ? (
                      <Animated.View style={[styles.todayBadge, { opacity: pulse }]}>
                        <Text style={styles.todayBadgeTxt}>ES HOY!</Text>
                      </Animated.View>
                    ) : cdown ? (
                      <Text style={styles.countdown}>Faltan {cdown}</Text>
                    ) : null}
                  </View>
                  {item.champion_user_id ? (
                    <View style={styles.champCol}>
                      {champUri ? (
                        champMemberBUri ? (
                          <View style={styles.champAvatarWrap2HG}>
                            {showShinyCup ? (
                              <View style={styles.shinyCupMark} accessibilityLabel="Copa Shiny">
                                <Text style={styles.shinyCupMarkTxt}>✨</Text>
                              </View>
                            ) : null}
                            <View>
                              {festive ? <FestiveBadge diameter={30} /> : null}
                              <Image
                                source={{ uri: champUri }}
                                style={[styles.champAvatarSmall, showShinyCup && styles.champAvatarShinyRing]}
                              />
                              <View style={styles.champBadgeSmall}>
                                <Text style={styles.champBadgeSmallText}>C</Text>
                              </View>
                            </View>
                            <View style={{ marginLeft: 2 }}>
                              {festive ? <FestiveBadge diameter={30} /> : null}
                              <Image source={{ uri: champMemberBUri }} style={styles.champAvatarSmall} />
                              <View style={styles.champBadgeSmall}>
                                <Text style={styles.champBadgeSmallText}>C</Text>
                              </View>
                            </View>
                          </View>
                        ) : (
                          <View style={styles.champAvatarWrap}>
                            <Image
                              source={{ uri: champUri }}
                              style={[styles.champAvatar, showShinyCup && styles.champAvatarShinyRing]}
                            />
                            {festive ? <FestiveBadge diameter={34} offsetTop={2} /> : null}
                            {showShinyCup ? (
                              <View style={[styles.shinyCupMark, festive && styles.shinyCupMarkSide]} accessibilityLabel="Copa Shiny">
                                <Text style={styles.shinyCupMarkTxt}>✨</Text>
                              </View>
                            ) : null}
                            <View style={styles.champBadge}>
                              <Text style={styles.champBadgeText}>C</Text>
                            </View>
                          </View>
                        )
                      ) : null}
                      {champName ? (
                        <Text style={styles.champName} numberOfLines={1}>
                          {champName}
                        </Text>
                      ) : null}
                    </View>
                  ) : item.status === 'concluded' ? (
                    // Concluido sin campeón (trunco): círculo vacío del tamaño del avatar y, abajo, "concluido" en lugar del nombre.
                    <View style={styles.champCol} accessibilityLabel="Concluido sin campeón">
                      <View style={styles.champAvatarWrap}>
                        <View style={styles.champAvatarEmpty} />
                      </View>
                      <Text style={styles.champName} numberOfLines={1}>
                        concluido
                      </Text>
                    </View>
                  ) : null}
                </View>
              </TouchableOpacity>
            </View>
          );
        }}
      />
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.background },
    listWrap: { padding: 16, paddingBottom: 32 },
    emptyWrap: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
    empty: { color: c.textSecondary, fontSize: 15 },
    seasonBar: { borderLeftWidth: 3, paddingLeft: 10 },
    seasonBarSpacing: { paddingBottom: 10 },
    seasonHeader: { paddingBottom: 10 },
    seasonGap: { marginTop: 22 },
    seasonTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    seasonTitle: {
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1.2,
      textTransform: 'uppercase',
    },
    seasonRuleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center' },
    seasonRule: { flex: 1, height: 1.5 },
    seasonMeta: { fontSize: 11, color: c.textMuted, marginTop: 3 },
    card: {
      backgroundColor: c.card,
      borderColor: c.divider,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start' },
    body: { flex: 1, minWidth: 0 },
    name: { fontSize: 16, fontWeight: '700', color: c.text, marginBottom: 4 },
    // Con fuente propia el peso va en la familia; un fontWeight extra la reemplaza por la del sistema en Android.
    nameFont: { fontFamily: 'BricolageGrotesque_700Bold', fontWeight: 'normal', fontSize: 17 },
    meta: { fontSize: 12, color: c.textSecondary, marginBottom: 2 },
    todayBadge: {
      alignSelf: 'flex-start',
      marginTop: 8,
      backgroundColor: c.status.warning.solid,
      borderRadius: 6,
      paddingVertical: 3,
      paddingHorizontal: 8,
    },
    todayBadgeTxt: { color: c.status.warning.onSolid, fontWeight: '700', fontSize: 11 },
    countdown: { marginTop: 8, fontSize: 12, fontWeight: '600', color: c.accent },
    champCol: {
      marginLeft: 8,
      alignItems: 'center',
      maxWidth: 76,
    },
    champAvatarWrap: {
      width: 38,
      height: 38,
      alignItems: 'center',
      justifyContent: 'center',
    },
    champAvatarWrap2HG: {
      width: 64,
      height: 38,
      flexDirection: 'row',
      alignItems: 'center',
    },
    champAvatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      borderWidth: 2,
      borderColor: c.accent,
    },
    champAvatarEmpty: {
      width: 34,
      height: 34,
      borderRadius: 17,
      borderWidth: 2,
      borderColor: c.border,
    },
    champAvatarSmall: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 2,
      borderColor: c.accent,
    },
    champAvatarShinyRing: {
      borderColor: '#FBBF24',
      borderWidth: 2.5,
    },
    shinyCupMark: {
      position: 'absolute',
      top: -10,
      alignSelf: 'center',
      left: 0,
      right: 0,
      alignItems: 'center',
    },
    // Con el gorro navideño puesto, el ✨ de la Copa Shiny se corre a la derecha para no taparse con él.
    shinyCupMarkSide: { left: undefined, right: -8, alignSelf: 'flex-end', width: 16 },
    shinyCupMarkTxt: {
      fontSize: 14,
      lineHeight: 16,
      textShadowColor: 'rgba(251, 191, 36, 0.8)',
      textShadowOffset: { width: 0, height: 0 },
      textShadowRadius: 4,
    },
    // Insignia dorada de campeón (y aro/brillo shiny): color de contenido fijo (medalla), igual en
    // ambos modos; solo el aro que la separa del avatar toma el fondo de la pantalla.
    champBadge: {
      position: 'absolute',
      right: 0,
      bottom: 0,
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: '#FBBF24',
      borderWidth: 1,
      borderColor: c.background,
      justifyContent: 'center',
      alignItems: 'center',
    },
    champBadgeSmall: {
      position: 'absolute',
      right: 0,
      bottom: 0,
      width: 15,
      height: 15,
      borderRadius: 7,
      backgroundColor: '#FBBF24',
      borderWidth: 1,
      borderColor: c.background,
      justifyContent: 'center',
      alignItems: 'center',
    },
    champBadgeSmallText: {
      color: c.onAccent,
      fontSize: 8,
      fontWeight: '800',
      lineHeight: 10,
    },
    champBadgeText: {
      color: c.onAccent,
      fontSize: 10,
      fontWeight: '800',
      lineHeight: 12,
    },
    champName: {
      fontSize: 11,
      color: c.textSecondary,
      marginTop: 2,
      textAlign: 'center',
      maxWidth: 76,
    },
  });
