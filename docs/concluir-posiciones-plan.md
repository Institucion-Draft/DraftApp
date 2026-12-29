# Plan de implementación: concluir y posiciones (paso 3)

Cruce entre las reglas acordadas (`docs/concluir-posiciones.md`) y el comportamiento **actual** (la descripción vigente es la versión previa de `concluir-posiciones.md`, que no estaba commiteada y se reescribió). Nada de esto está implementado. Excluye 2HG. Antes de implementar hay que resolver las 11 decisiones de `concluir-posiciones-informe-critico.md` §6 (las que bloquean están marcadas).

## 1. Qué ya está bien (no se toca)

| Pieza | Por qué |
|---|---|
| Desempate real por el 1.º en RR sin top (`conclude_round_robin_by_seed`, 0174, `is_simulated`) | Regla D: se mantiene tal cual |
| Con 4 empatados en el 1.º: 2 semis + final, dos perdedores comparten 3.º | Ya implementado (`rr_seed_dispute_tier`) |
| 2.º y 3.º compartidos por ganados en RR sin top (`v_rr_no_top_regular_rank`, `dense_rank`) | Regla D ya se cumple en lo esencial (ver cambio de BO2 abajo) |
| Cascada de `resolveTieGroup` (directos, ciclos, winrate de partidas, calidad de rival, hash) | Regla A, segunda parte |
| Los walkovers por "Me voy" ya se insertan como victoria del rival (`apply_walkover_for_participant_impl`) y están fuera de estadísticas (0153) | Regla B ya existe como dato; falta mostrarla en la tabla |
| Final/3.º reales de top 4 / Suizo pagan 1.º/2.º/3.º (`bracket_rows` de `v_event_final_positions`) | Cuando el mata-mata se jugó completo no cambia nada |
| Copas: no simulan, `concludeCopa` no arma llaves | Regla F |
| Consuelo = 3/1/1 fijos | Se mantiene |

## 2. Qué cambia (por regla)

### 2.1 Regla A — orden por enfrentamientos GANADOS (BO2: puntos). *Cambio posterior: ya no es winrate.* Aplica igual al Suizo en la fase 3 (ganados/puntos, no winrate)
| Hoy | Cambio |
|---|---|
| `computeFirstPlaceStanding` y `computeFinalStandingsWithTiebreakSplit` ordenan por **victorias absolutas** (BO1/BO3) o puntos (BO2) | **Sin cambio de métrica** (decisión final: ganados/puntos). Se agrega solo el umbral de elegibilidad (`excluded`) |
| `v_rr_no_top_regular_rank` usaba winrate (BO1/BO3) y puntos crudos (BO2) | 0185: ganados (BO1/BO3) y puntos (BO2), más el umbral min(3, cruces) |
| Zonas (`zone_standings`, 0137): puntos | Sin cambio de métrica (puntos/ganados); falta el umbral y "ido" |
| Suizo: `swiss_points` | **Sin cambio de orden** si el bye cuenta como ganado (equivalente). Solo cambia el denominador con quien se fue |
| `evaluatePendingRelease` (liberación temprana top 4) enumera con puntos absolutos | Revisar; con B los totales se igualan, así que el resultado es equivalente. Re-correr sus tests |

### 2.2 Regla B — quien se va figura en la tabla con derrotas
| Hoy | Cambio |
|---|---|
| Quien tiene `left_event_at` se **filtra** de las tablas y de `v_rr_no_top_regular_rank` | Incluirlo en la tabla del evento con sus cruces sin jugar como derrotas (ya hay walkover ganado por el rival) |
| Cruce entre dos que se fueron queda sin ganador | Contar como derrota para ambos (a confirmar) |
| Suizo: no hay cruces futuros | Las rondas restantes hasta el total cuentan como derrotas suyas |
| OMW / calidad de rival usan lo que figure en la tabla | Usar el récord real al irse (a confirmar) |
| Sigue fuera del cuadro del mata-mata | Sin cambio (a confirmar si puede cobrar) |

### 2.3 Regla C — escalón compartido sin hash
| Hoy | Cambio |
|---|---|
| El último recurso de `resolveTieGroup` es hash y marca `arbitrary`; las vistas SQL ya usan `dense_rank` solo en RR sin top | Exponer un "grupo de empate total" (los que llegan al hash) y que el podio los **comparta**. El 1.º se rompe con hash |
| Dos nociones de empate (C vs D) | Documentar/decidir (informe §1.1) |

### 2.4 Regla D — RR sin top
Prácticamente nada: el flujo de `concludeEvent`/`concludeRoundRobin` ya es el acordado. Solo cambia el orden base (2.1), la inclusión de quienes se fueron (2.2) y la normalización de BO2.

### 2.5 Regla E — RR + top 4 y Suizo + top 4: **hoy no hay salida**
| Hoy | Cambio |
|---|---|
| Sin botón de concluir; código muerto en `concludeEvent` (líneas ~939-1117) | Botón nuevo (visible para `canManageEvent`, `playing`, ≥ 7 días, o `completed` con 3.º pendiente si se decide) y **borrar el código muerto** |
| Sin bracket → podio vacío | Mantener, pero concluir **sella** el trunco (0 puntos) en lugar de dejarlo indefinido |
| Semis formadas sin jugar → 0 puntos | Rankear los 4 por la cascada del día, 1.º/2.º/3.º (3.º sí; empatados comparten salvo el 1.º) |
| Semis jugadas, final sin jugar → 0 puntos | 1.º = mejor posicionado de los dos finalistas |
| 3er puesto sin jugar → el 3.º se paga cuando se juegue | Al concluir queda **huérfano** (a decidir qué pasa con `completed`) |

### 2.6 Regla F — Copas
| Hoy | Cambio |
|---|---|
| `concludeCopa`: UPDATE del cliente, 0 puntos hasta que haya final/3.º con ganador | Posicionar a los que están en semis por enfrentamientos ganados del evento (BO2: puntos) + cascada; copa 1.º–3.º; 1 solo en semis ⇒ 1.º |
| La Consuelo suma lo resuelto en cualquier estado | Antes de formar semis de la copa principal: **tampoco suma**; si hay semis formadas, misma lógica que la principal (sin jugar → tabla del día; jugadas → final al mejor posicionado, 3.º huérfano si no se jugó) |
| Final sin ganador → `champion_user_id = null` | Con 1 jugador en semis, ese es el campeón |

### 2.7 Persistencia de posiciones
`v_event_final_positions` hoy es una vista **viva** (recalcula con cada resultado). Para las reglas nuevas se propone **persistir** las posiciones al concluir (informe §4.1).

## 3. Migraciones, funciones SQL y cliente

| # | Cambio | Archivo(s) |
|---|---|---|
| M1 | Tabla `event_concluded_positions(event_id, participant_id, user_id, position, tier, reason, is_arbitrary)` + RLS | nueva migración 0183 |
| M2 | `v_event_final_positions`: para eventos `concluded` leer de `event_concluded_positions`; para `completed`/`playing` seguir con la lógica vigente | 0183 (actualiza 0174/0171) |
| M3 | RPC `conclude_event_positions(p_event_id, p_positions jsonb, p_reason ...)`: `for update` de `draft_events`, valida `status`/rol, valida consistencia (permutación de participantes, 1.º único, respeta series cerradas), inserta, marca `concluded` y `champion_user_id`; idempotente | 0183 |
| M4 | `conclude_round_robin_by_seed` (0174): escribir las posiciones en la nueva tabla y fijar `champion_decided_by='conclude'`/`'tiebreak'` | 0183 |
| M5 | `v_rr_no_top_regular_rank` (y `_live`): ganados/puntos + umbral (HECHO en 0185) | 0184 (si se decide) |
| M6 | `zone_standings` y `zones_build_cups`: ya ordenan por puntos/ganados (sin cambio de métrica); falta umbral y "ido" si hace falta | 0184 |
| M7 | Bloqueo en el servidor: `update_pairing_official_result` y `knockout_advance` rechazan eventos `concluded` | 0184 |
| C1 | `lib/concludePositions.ts` (nuevo): dado el estado del evento (bracket, tabla, formato) calcula las posiciones según E/F/D con la cascada de `podium.ts` | nuevo |
| C2 | `concludeEvent` / `concludeCopa` → un único camino que llama a M3; borrar código muerto | `EventDetailScreen.tsx` |
| C3 | Botón concluir para RR + top 4, Suizo, y `completed` (si se decide) | `EventDetailScreen.tsx`, `concludeAvailability.ts` |
| C4 | `StandingsScreen`: ordenar por ganados/puntos, mostrar a quienes se fueron con sus derrotas, mostrar "comparte" | `StandingsScreen.tsx`, `podium.ts` |
| C5 | Confirmación previa: mostrar qué se va a repartir (quién cobra, qué queda vacante) | `EventDetailScreen.tsx` |
| C6 | Reglamento (ya hecho en este paso) | `app/src/screens/rules/*` |
| T | Tests: unitarios de la cascada/escalones (Vitest/Jest del proyecto), escenarios SQL manuales (`supabase/manual_ops/escenario_concluir_*`) y checklist de verificación | `app/src/lib/__tests__`, `supabase/tests/manual` |

## 3b. Decisiones tomadas (resumen)

Empate/podio: 2.º y 3.º por ganados (BO2: puntos), 1.º único (cascada + hash); umbral de 3 enfrentamientos completados (walkover cuenta); "ido" lo marca el organizador (ya existe); semi jugada + no jugada: 1.º ganador de la jugada, 2.º mejor de la no jugada, 3.º perdedor de la jugada, 4.º el otro; serie a medio jugar = no resuelta; `completed` con 3.º pendiente abierto, cierre automático a ~25 días reversible a mano; byes no suman ni restan; posiciones persistidas, atomicidad y candado en el servidor. El resto de las propuestas del informe (§6) se toman como decididas. **Copa (cerrado):** el umbral de 3 no aplica (la posición es el resultado de la llave); un bye no suma ni resta ni afecta la elegibilidad; con semis jugadas y final/3.º sin jugar rige lo del top 4 (final al mejor posicionado, 3.º huérfano si no se jugó, real si se jugó); la Consuelo se concluye con la misma lógica que la principal. No queda nada pendiente que bloquee la fase 4. **Suizo (cerrado, fase 2):** las rondas que le faltan a quien se va cuentan como derrotas suyas, y el OMW/GW/OGW y la calidad de rivales de quienes lo enfrentaron usan su récord real al irse, sin las derrotas forzadas.

## 4. Plan por fases (paradas para que pruebes)

| Fase | Contenido | Se frena para… |
|---|---|---|
| **0 — Decisiones** | Resolver las 11 preguntas del informe | tu OK |
| **1 — Base (HECHA, a probar)** | Migración 0183: `event_concluded_positions`, `draft_events.positions_frozen_at`, vista envuelta, trigger de congelado, candado de resultados, RPC `conclude_event`; el cliente concluye Copa y RR con campeón por esa RPC. Test `supabase/tests/concluir-fase1.test.mjs`, verificación `supabase/manual_ops/escenario_concluir_fase1/`. Original: M1–M3: tabla de posiciones persistidas + RPC de concluir + bloqueo de carga (M7). Sin cambiar reglas de orden. RR sin top y Copa migran al RPC (mismo comportamiento) | probar RR sin top y Copa como hoy |
| **2 — Orden y "Me voy" (HECHA para todos contra todos, a probar; métrica = ganados/puntos, NO winrate)** | Migración 0185 (vistas `v_rr_no_top_regular_rank` y `_live` por ganados (BO2: puntos), mínimo min(3, cruces) completados, `conclude_event` con trunco), `rrStandingInputs.ts`, `podium.ts` (`winrate`/`excluded`), `StandingsScreen` ("(ido)"). Test `concluir-fase2.test.mjs`, escenario `manual_ops/escenario_concluir_fase2/`. Corrección posterior: el podio de la app (`computePodium`) también ordena por ganados/puntos y en vivo muestra solo lo irremediable (`podiumRoundRobinChampionMode`); test `supabase/tests/podio-rr.test.mjs`. PENDIENTE de esta fase: Suizo (OMW real, rondas faltantes) y zonas, botón de trunco en la app. Original: Regla A (winrate) y B (quien se fue figura): cliente (`podium.ts`, `StandingsScreen`) y vistas (M5–M6) | revisar tablas con eventos reales (RR, zonas, Suizo) |
| **3 — Top 4 y Suizo (HECHA, a probar)** | Migración 0186: `_topcut_positions` (trunco / tabla del día / una semi jugada / semis jugadas con final y 3º sin jugar, 3º huérfano), `_snapshot_event_positions` y `conclude_event` para RR + top 4 y Suizo + top 4 (desde `playing` o `completed`), `conclude_stale_topcut_events(días=25)` (a correr a mano o con cron; NO está programado), Suizo con récord real sin walkovers en `swiss_game_winrate` / `swiss_match_winrate` / `recalc_swiss_tiebreakers`. Cliente: botón "Dar por concluido" en EventDetailScreen y podio congelado en StandingsScreen (`podiumFromPositions`). Las rondas que le faltan a quien se fue son derrotas suyas sin guardar nada (0 puntos). Test `concluir-fase3.test.mjs`, escenario `manual_ops/escenario_concluir_fase3/`. Original:  Top 4 y Suizo** | Regla E: botón, cálculo (C1) y RPC. Trunco / semis sin jugar / semis jugadas | escenarios de top 4 y Suizo |
| **4 — Copa (HECHA, a probar)** | Migración 0188: `_copa_positions` (sin semis = trunca, también la Consuelo; semis sin jugar = tabla del día con 1º único y empatados compartidos; una semi jugada; semis jugadas con final/3º sin jugar, 3º huérfano), `_copa_metric` (ganados de la fase de grupos + cruces de llave ganados; BO2 puntos; byes no cuentan), `_snapshot_event_positions` y `conclude_event` para la copa (principal 1..3, Consuelo 1001..1003, puntos fijos 3/1/1). Migración 0189: el Ranking Global (`v_workspace_points`, `v_workspace_points_breakdown`, `v_workspace_placements`) pasa a leer `v_event_final_positions`; antes tenía copia propia de la lógica y NO veía lo congelado al concluir (afectaba también a las fases 1 a 3). Test `concluir-fase4.test.mjs`, escenario `manual_ops/escenario_concluir_fase4/`. Original: Regla F: posiciones por semis (sin umbral de 3; byes neutros), final/3.º sin jugar como el top 4, Consuelo con la misma lógica | escenarios de copa (con grupos y sin grupos, byes) |
| **5 — Umbral y limpieza (HECHA, a probar)** | HECHO: borrado el código muerto de `concludeEvent` (EventDetailScreen: el cálculo local de podio y el `patchEvent` a `concluded`; `concludeCopa` colapsó en `concludeViaRpc`), sin cambio de comportamiento. La etiqueta "definido por sorteo estable" (informe 3.7) NO se agrega: en la UI no existía. HECHO también: migración 0190 (CHECK admite `'conclude'`; `conclude_event` escribe `'conclude'` cuando el campeón se decide al concluir y respeta un `'tiebreak'`/`'polemica'` ya decidido; `conclude_round_robin_by_seed` pasa de `'tiebreak'` a `'conclude'`; trunco no toca el campo). Umbral de elegibilidad: ya resuelto (mínimo 3 cruces, 0185). | prueba final |

Cada fase incluye tests y escenarios (estilo `supabase/manual_ops/escenario_*`), y se corre `tsc` y los tests existentes antes de pasar a la siguiente. Nada se commitea ni se pushea: te paso los comandos git al terminar cada fase.
