import React from 'react';
import { Text, Pressable } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import WorkspacesListScreen from '../screens/WorkspacesListScreen';
import MyProfileScreen from '../screens/MyProfileScreen';
import MemberProfileScreen from '../screens/MemberProfileScreen';
import CreateWorkspaceScreen from '../screens/CreateWorkspaceScreen';
import WorkspaceDetailScreen from '../screens/WorkspaceDetailScreen';
import PokemonHistoryScreen from '../screens/PokemonHistoryScreen';
import WorkspaceDiaryScreen from '../screens/WorkspaceDiaryScreen';
import WorkspaceRankingScreen from '../screens/WorkspaceRankingScreen';
import WorkspaceSeasonScreen from '../screens/WorkspaceSeasonScreen';
import WorkspaceSeasonHistoryScreen from '../screens/WorkspaceSeasonHistoryScreen';
import SeasonForceCloseScreen from '../screens/SeasonForceCloseScreen';
import PlayerPointsDetailScreen from '../screens/PlayerPointsDetailScreen';
import SearchWorkspacesScreen from '../screens/SearchWorkspacesScreen';
import MyJoinRequestsScreen from '../screens/MyJoinRequestsScreen';
import IncomingJoinRequestsScreen from '../screens/IncomingJoinRequestsScreen';
import GenerateInviteScreen from '../screens/GenerateInviteScreen';
import JoinByCodeScreen from '../screens/JoinByCodeScreen';
import CubesListScreen from '../screens/CubesListScreen';
import CreateCubeScreen from '../screens/CreateCubeScreen';
import CubeDetailScreen from '../screens/CubeDetailScreen';
import EditCubeScreen from '../screens/EditCubeScreen';
import VenuesListScreen from '../screens/VenuesListScreen';
import CreateVenueScreen from '../screens/CreateVenueScreen';
import EditVenueScreen from '../screens/EditVenueScreen';
import EventsListScreen from '../screens/EventsListScreen';
import CreateEventScreen from '../screens/CreateEventScreen';
import CompetitionRulesScreen from '../screens/CompetitionRulesScreen';
import EventDetailScreen from '../screens/EventDetailScreen';
import EventDiaryScreen from '../screens/EventDiaryScreen';
import ProDeCScreen from '../screens/ProDeCScreen';
import EditEventScreen from '../screens/EditEventScreen';
import EventCheckInScreen from '../screens/EventCheckInScreen';
import ZonesDrawScreen from '../screens/ZonesDrawScreen';
import PlayerProfileInEventScreen from '../screens/PlayerProfileInEventScreen';
import PairingsListScreen from '../screens/PairingsListScreen';
import PairingDetailScreen from '../screens/PairingDetailScreen';
import CubeRouletteScreen from '../screens/CubeRouletteScreen';
import CubeAvailabilityScreen from '../screens/CubeAvailabilityScreen';
import LifeTrackerScreen from '../screens/LifeTrackerScreen';
import LifeChartScreen from '../screens/LifeChartScreen';
import MatchResultScreen from '../screens/MatchResultScreen';
import StandingsScreen from '../screens/StandingsScreen';
import PlaygroundScreen from '../screens/PlaygroundScreen';
import ContextFreeMatchesScreen from '../screens/ContextFreeMatchesScreen';
import ContextFreeEncounterScreen from '../screens/ContextFreeEncounterScreen';
import ContextFreeColorPickScreen from '../screens/ContextFreeColorPickScreen';
import ContextFreeLifeTrackerScreen from '../screens/ContextFreeLifeTrackerScreen';
import ContextFreeMatchResultScreen from '../screens/ContextFreeMatchResultScreen';
import DraftTimerConfigScreen from '../screens/DraftTimerConfigScreen';
import EventSeatingScreen from '../screens/EventSeatingScreen';
import DraftTimerAdvancedScreen from '../screens/DraftTimerAdvancedScreen';
import DraftTimerSimScreen from '../screens/DraftTimerSimScreen';
import DraftTimerPreviewScreen from '../screens/DraftTimerPreviewScreen';
import DraftTimerScreen from '../screens/DraftTimerScreen';
import SettingsScreen from '../screens/SettingsScreen';
import AchievementsScreen from '../screens/AchievementsScreen';
import AchievementDetailScreen from '../screens/AchievementDetailScreen';
import SeasonRecapScreen from '../screens/SeasonRecapScreen';
import { DARK_LOCKED_OPTIONS, LIGHT_LOCKED_OPTIONS, darkLockedLayout, lightLockedLayout, useTheme } from '../theme';
import type { MainStackParamList } from './mainStackParams';

export type { MainStackParamList } from './mainStackParams';

const Stack = createNativeStackNavigator<MainStackParamList>();

export default function MainStackNavigator() {
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
        <Stack.Screen
          name="WorkspacesList"
          component={WorkspacesListScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="MyProfile"
          component={MyProfileScreen}
          options={{ title: 'Mi perfil', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{ title: 'Configuración', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="MemberProfile"
          component={MemberProfileScreen}
          options={{ title: 'Perfil del miembro', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="CreateWorkspace"
          component={CreateWorkspaceScreen}
          options={({ navigation }) => ({
            title: 'Nuevo grupo de Draft',
            headerBackVisible: false,
            headerLeft: () => (
              <Pressable
                onPress={() => navigation.goBack()}
                hitSlop={12}
                style={stylesHeaderButton}
              >
                <Text style={stylesCancel}>Cancelar</Text>
              </Pressable>
            ),
          })}
        />
        <Stack.Screen
          name="WorkspaceDetail"
          component={WorkspaceDetailScreen}
          options={{
            title: 'Detalle del grupo',
            headerBackTitle: 'Atrás',
          }}
        />
        <Stack.Screen
          name="PokemonHistory"
          component={PokemonHistoryScreen}
          options={{ title: 'Pokemones', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="WorkspaceDiary"
          component={WorkspaceDiaryScreen}
          options={{ title: 'Bugs y sugerencias', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="WorkspaceRanking"
          component={WorkspaceRankingScreen}
          options={{ title: 'Ranking Global', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="WorkspaceSeason"
          component={WorkspaceSeasonScreen}
          options={{ title: 'Temporada', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="SeasonRecap"
          component={SeasonRecapScreen}
          options={{ ...DARK_LOCKED_OPTIONS, title: '', headerBackTitle: 'Atrás' }}
          layout={darkLockedLayout}
        />
        <Stack.Screen
          name="WorkspaceSeasonHistory"
          component={WorkspaceSeasonHistoryScreen}
          options={{ title: 'Historial de temporadas', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="Achievements"
          component={AchievementsScreen}
          options={{ title: 'Logros', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="AchievementDetail"
          component={AchievementDetailScreen}
          options={{ title: 'Logro', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="SeasonForceClose"
          component={SeasonForceCloseScreen}
          options={{ title: 'Cerrar temporada', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="PlayerPointsDetail"
          component={PlayerPointsDetailScreen}
          options={({ route }) => ({
            title: route.params.playerName ? `Puntos — ${route.params.playerName}` : 'Detalle de puntos',
            headerBackTitle: 'Atrás',
          })}
        />
        <Stack.Screen
          name="SearchWorkspaces"
          component={SearchWorkspacesScreen}
          options={{
            title: 'Buscar grupos de Draft',
            headerBackTitle: 'Atrás',
          }}
        />
        <Stack.Screen
          name="MyJoinRequests"
          component={MyJoinRequestsScreen}
          options={{
            title: 'Mis solicitudes',
            headerBackTitle: 'Atrás',
          }}
        />
        <Stack.Screen
          name="IncomingJoinRequests"
          component={IncomingJoinRequestsScreen}
          options={{
            title: 'Solicitudes pendientes',
            headerBackTitle: 'Atrás',
          }}
        />
        <Stack.Screen
          name="GenerateInvite"
          component={GenerateInviteScreen}
          options={{
            title: 'Invitación',
            headerBackTitle: 'Atrás',
          }}
        />
        <Stack.Screen
          name="JoinByCode"
          component={JoinByCodeScreen}
          options={{
            title: 'Unirme con código',
            headerBackTitle: 'Atrás',
          }}
        />
        <Stack.Screen name="CubesList" component={CubesListScreen} options={{ title: 'Cubos', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="CubeAvailability" component={CubeAvailabilityScreen} options={{ title: 'Habilitar cubos', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="CreateCube" component={CreateCubeScreen} options={{ title: 'Nuevo cubo', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="CubeDetail" component={CubeDetailScreen} options={{ title: 'Cubo', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="EditCube" component={EditCubeScreen} options={{ title: 'Editar cubo', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="VenuesList" component={VenuesListScreen} options={{ title: 'Sedes', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="CreateVenue" component={CreateVenueScreen} options={{ title: 'Nueva sede', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="EditVenue" component={EditVenueScreen} options={{ title: 'Editar sede', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="EventsList" component={EventsListScreen} options={{ title: 'Eventos', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="CreateEvent" component={CreateEventScreen} options={{ title: 'Nuevo evento', headerBackTitle: 'Atrás' }} />
        <Stack.Screen
          name="CompetitionRules"
          component={CompetitionRulesScreen}
          options={{ title: 'Reglamento', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen name="EventDetail" component={EventDetailScreen} options={{ title: 'Evento', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="EventDiary" component={EventDiaryScreen} options={{ title: 'Bitácora', headerBackTitle: 'Atrás' }} />
        {/* ProDeC: siempre en su estilo claro, sin importar el modo global (ver theme/lightLock). */}
        <Stack.Screen
          name="ProDeC"
          component={ProDeCScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'ProDeC', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        <Stack.Screen name="EditEvent" component={EditEventScreen} options={{ title: 'Editar evento', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="EventCheckIn" component={EventCheckInScreen} options={{ title: 'Mi mazo', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="ZonesDraw" component={ZonesDrawScreen} options={{ title: 'Sortear grupos', headerBackTitle: 'Atrás' }} />
        <Stack.Screen
          name="PlayerProfileInEvent"
          component={PlayerProfileInEventScreen}
          options={{ title: 'Perfil del Jugador', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen name="PairingsList" component={PairingsListScreen} options={{ title: 'Enfrentamientos', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="PairingDetail" component={PairingDetailScreen} options={{ title: 'Enfrentamiento', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="CubeRoulette" component={CubeRouletteScreen} options={{ title: 'Ruleta de cubos', headerBackTitle: 'Atrás' }} />
        {/* LifeTracker: siempre en su estilo claro, sin importar el modo global (ver theme/lightLock). */}
        <Stack.Screen
          name="LifeTracker"
          component={LifeTrackerScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'Life Tracker', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        {/* LifeChart: siempre en su estilo claro, sin importar el modo global (ver theme/lightLock). */}
        <Stack.Screen
          name="LifeChart"
          component={LifeChartScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'Evolución de vida', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        <Stack.Screen name="MatchResult" component={MatchResultScreen} options={{ title: 'Resultado', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="Standings" component={StandingsScreen} options={{ title: 'Tabla de posiciones', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="Playground" component={PlaygroundScreen} options={{ title: 'Partidas sin contexto', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="ContextFreeMatches" component={ContextFreeMatchesScreen} options={{ title: 'Enfrentamientos', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="ContextFreeEncounter" component={ContextFreeEncounterScreen} options={{ title: 'Encuentro', headerBackTitle: 'Atrás' }} />
        <Stack.Screen name="ContextFreeColorPick" component={ContextFreeColorPickScreen} options={{ title: 'Elegir colores', headerBackTitle: 'Atrás' }} />
        {/* ContextFreeLifeTracker: siempre en su estilo claro, sin importar el modo global (ver theme/lightLock). */}
        <Stack.Screen
          name="ContextFreeLifeTracker"
          component={ContextFreeLifeTrackerScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, headerShown: false }}
          layout={lightLockedLayout}
        />
        <Stack.Screen name="ContextFreeMatchResult" component={ContextFreeMatchResultScreen} options={{ title: 'Resultado', headerBackTitle: 'Atrás' }} />
        {/* Cronómetro (Config/Advanced/Sim/Preview): siempre en su estilo claro, sin importar el modo global (ver theme/lightLock). */}
        <Stack.Screen
          name="EventSeating"
          component={EventSeatingScreen}
          options={{ title: 'Lugares en la mesa', headerBackTitle: 'Atrás' }}
        />
        <Stack.Screen
          name="DraftTimerConfig"
          component={DraftTimerConfigScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'Configuración rondas cronometradas', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        <Stack.Screen
          name="DraftTimerAdvanced"
          component={DraftTimerAdvancedScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'Cronómetro — avanzado', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        <Stack.Screen
          name="DraftTimerSim"
          component={DraftTimerSimScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'Simulación de tiempos', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        <Stack.Screen
          name="DraftTimerPreview"
          component={DraftTimerPreviewScreen}
          options={{ ...LIGHT_LOCKED_OPTIONS, title: 'Vista previa', headerBackTitle: 'Atrás' }}
          layout={lightLockedLayout}
        />
        <Stack.Screen name="DraftTimer" component={DraftTimerScreen} options={{ title: 'Cronómetro de draft', headerBackTitle: 'Atrás', headerBackVisible: false }} />
    </Stack.Navigator>
  );
}

const stylesHeaderButton = { paddingVertical: 4, paddingHorizontal: 4 };

const stylesCancel = {
  color: '#3B82F6',
  fontSize: 17,
  fontWeight: '400' as const,
};
