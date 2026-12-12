export type MainStackParamList = {
  WorkspacesList: undefined;
  MyProfile: { from?: 'WorkspacesList' | 'WorkspaceDetail' | 'Playground'; workspaceId?: string };
  Settings: { workspaceId: string };
  MemberProfile: { userId: string; workspaceId: string; from?: 'Playground' };
  PokemonHistory: { userId: string; workspaceId: string };
  CreateWorkspace: undefined;
  WorkspaceDetail: { workspaceId: string };
  WorkspaceDiary: { workspaceId: string };
  WorkspaceRanking: { workspaceId: string };
  WorkspaceSeason: { workspaceId: string; seasonId: string };
  WorkspaceSeasonHistory: { workspaceId: string };
  Achievements: { workspaceId: string; seasonId: string };
  /**
   * `userId` = de quién es el logro que se mira (puede no ser el usuario actual: se llega desde un
   * mensaje de bitácora de otra persona). `from`/`eventId` solo definen el "atrás" jerárquico.
   */
  AchievementDetail: {
    achievementId: string;
    seasonId: string;
    userId: string;
    workspaceId: string;
    from?: 'Achievements' | 'EventDiary';
    eventId?: string;
  };
  /** `preview`: solo lo respeta el servidor para la organización (temporada en curso). */
  SeasonRecap: { workspaceId: string; seasonId: string; preview?: boolean };
  SeasonForceClose: { workspaceId: string; seasonId: string };
  PlayerPointsDetail: { userId: string; workspaceId: string; playerName?: string; seasonId?: string };
  SearchWorkspaces: undefined;
  MyJoinRequests: undefined;
  IncomingJoinRequests: { workspaceId: string };
  GenerateInvite: { workspaceId: string };
  JoinByCode: undefined;
  CubesList: { workspaceId: string };
  /** Sin eventId: modo global (cubes.is_enabled, solo organizador del workspace). Con eventId: modo evento (event_cube_overrides, quien gestiona el evento). */
  CubeAvailability: { workspaceId: string; eventId?: string };
  CreateCube: { workspaceId: string };
  CubeDetail: { cubeId: string };
  EditCube: { cubeId: string };
  VenuesList: { workspaceId: string };
  CreateVenue: { workspaceId: string };
  EditVenue: { venueId: string };
  EventsList: { workspaceId: string };
  CreateEvent: { workspaceId: string; from?: 'WorkspaceDetail' };
  CompetitionRules: undefined;
  /**
   * workspaceId es opcional: solo sirve como fallback para poder navegar a EventsList si el
   * evento no llega a cargar (borrado, error de red, etc.) — cuando se conoce en el caller, hay
   * que pasarlo. event?.workspace_id (una vez cargado) sigue siendo la fuente de verdad normal.
   */
  /** `refresh`: cualquier valor nuevo fuerza recargar todo el detalle (p. ej. al volver del sorteo de grupos). */
  EventDetail: { eventId: string; workspaceId?: string; refresh?: number };
  EventSeating: { eventId: string };
  EventDiary: { eventId: string };
  ProDeC: { eventId: string };
  EditEvent: { eventId: string };
  EventCheckIn: {
    eventId: string;
    returnTo?: 'PairingsList' | 'EventDetail' | 'PairingDetail' | 'PlayerProfileInEvent';
    /** Requerido si returnTo es PairingDetail. */
    pairingId?: string;
    /** Requerido si returnTo es PlayerProfileInEvent. */
    participantId?: string;
    /** Pantalla lógica de vuelta al cerrar perfil (se reenvía al volver desde Mi mazo). */
    profileReturnFrom?: 'Standings' | 'EventDetail';
  };
  PlayerProfileInEvent: {
    eventId: string;
    participantId: string;
    /** Origen de navegación para el botón Atrás del header. */
    from?: 'Standings' | 'EventDetail';
  };
  /** `initialCup`: sub-tab de Oficiales en la Copa ('prima' | 'second'). */
  PairingsList: { eventId: string; initialTab?: 'official' | 'revenge'; initialCup?: 'groups' | 'prima' | 'second' };
  PairingDetail: {
    pairingId: string;
    fromTab?: 'official' | 'revenge';
    /** Pestaña de Oficiales de la que se abrió (Fase de grupos / Copa {sede} / Consuelo): el Atrás vuelve a ella. */
    fromCup?: 'groups' | 'prima' | 'second';
    /** Origen perfil: el atrás del header vuelve a PlayerProfileInEvent. */
    fromPlayerProfile?: { eventId: string; participantId: string; from?: 'Standings' | 'EventDetail' };
    /**
     * Cruce de fase mata-mata a mostrar (event_tiebreak_bracket_matches.id). En swiss BO2
     * (match_format='bo2') el pairing puede estar compartido con la ronda suiza, así que la sección mata-mata
     * lee la identidad real del cruce desde este bracket match, no desde el pairing.
     */
    bracketMatchId?: string;
    /** Origen cuadro de la Copa (StandingsScreen): el atrás del header vuelve a él, no a Enfrentamientos. */
    fromStandings?: boolean;
  };
  /** Simulador del sorteo de zonas de un evento Grupos + Copa (draw_zones). */
  ZonesDraw: { eventId: string };
  CubeRoulette: { eventId: string };
  /** `fromTab` conserva la pestaña de PairingsList al volver desde LifeTracker a PairingDetail. */
  /** `fromStandings`: viene del cuadro de la Copa; se arrastra para que Atrás de PairingDetail vuelva a Standings. */
  LifeTracker: { matchId: string; fromTab?: 'official' | 'revenge'; fromCup?: 'groups' | 'prima' | 'second'; fromStandings?: boolean };
  LifeChart: { matchId: string };
  MatchResult: {
    matchId: string;
    fromStandings?: boolean;
    fromTab?: 'official' | 'revenge';
    fromCup?: 'groups' | 'prima' | 'second';
  };
  /** `cup`: copa a mostrar en Cruces de copa ('prima' | 'second'); `showPodiumIntro` dispara el confeti. */
  Standings: { eventId: string; showPodiumIntro?: boolean; cup?: 'prima' | 'second'; view?: 'cups' };
  Playground: { workspaceId: string };
  ContextFreeMatches: { workspaceId: string };
  ContextFreeEncounter: { workspaceId: string; userAId: string; userBId: string };
  ContextFreeColorPick: { workspaceId: string; userAId: string; userBId: string; encounterType: 'bo1' | 'bo3' };
  ContextFreeLifeTracker: { matchId: string; encounterId: string; workspaceId: string };
  DraftTimerConfig: {
    mode: 'create' | 'edit' | 'event';
    eventId?: string;
    numPlayers?: number;
    readOnly?: boolean;
  };
  DraftTimerAdvanced: {
    eventId: string;
    numPlayers: number;
    timerPacks: number[];
    readOnly?: boolean;
    savedInSim?: boolean;
  };
  DraftTimerSim: {
    timerPacks: number[];
    numPlayers: number;
    alpha: number;
    beta: number;
    gamma: number;
    delta: number;
    rho: number;
    tMin: number;
    tMax: number;
    eventId?: string;
    readOnly?: boolean;
  };
  DraftTimerPreview: {
    timerPacks: number[];
    numPlayers: number;
    alpha: number;
    beta: number;
    gamma: number;
    delta: number;
    rho: number;
    tMin: number;
    tMax: number;
  };
  DraftTimer: {
    eventId: string;
  };
  ContextFreeMatchResult: {
    winnerId: string;
    encounterType: 'bo1' | 'bo3';
    winsA: number;
    winsB: number;
    userAId: string;
    userBId: string;
    workspaceId: string;
    encounterId: string;
  };
};
