# Cómo se asignan las posiciones al "dar por concluido" (comportamiento DECIDIDO)

Este documento describe el comportamiento **acordado** (no el vigente). Qué cambia respecto del código actual está en `docs/concluir-posiciones-plan.md`; dudas y riesgos en `docs/concluir-posiciones-informe-critico.md`. Lo que sigue refleja el reglamento de la app (`app/src/screens/rules/`). Excluye 2HG.

Marcas: **[A confirmar]** = el criterio aplicado es una suposición que figura en el informe crítico y todavía no se decidió. Las decisiones de la copa y de Suizo están cerradas. Hoy no queda ningún "a confirmar" abierto en este documento.

## 0. Qué es "posiciones" y cómo se pagan

- Los puntos (Ranking Global y Temporada) salen de `v_event_final_positions` (usuario, evento, `player_count`, `position`) y `workspace_ranking_points`. Puntúan **solo las posiciones 1.ª, 2.ª y 3.ª**. `player_count` incluye a los que se fueron.
- Copa Consuelo: 3 / 1 / 1 puntos fijos (sin depender de `player_count`).
- **Escalón compartido:** denso (dos 2.º → el siguiente es 3.º). Aceptado.

## 1. Cómo se ordena la tabla (regla A, todas las ligas)

Vale para el round robin (con o sin top), los grupos de "Grupos + Copa" y las rondas suizas de "Suizo + top 4":

1. **Número de enfrentamientos ganados** (conteo absoluto, no porcentaje). Decisión posterior a la fase 2: en un todos contra todos todos juegan lo mismo, y dos que ganaron lo mismo deben compartir, no quedar uno arriba por tener un cruce menos.
   - BO1 / BO3: ganado o perdido.
   - BO2: cada enfrentamiento vale 3 (victoria), 1 (empate), 0 (derrota). La métrica es el número de PUNTOS (3 por victoria, 1 por empate), no el conteo de ganados.
2. Después, la **cascada** que ya usa la tabla para ordenar:
   - **Round robin / grupos:** enfrentamientos directos entre los empatados (con la resolución de ciclos) → winrate de partidas individuales (solo BO1/BO3, sin walkovers) → calidad de rivales → hash estable del `participantId` (último recurso, marcado `arbitrary`).
   - **Suizo:** OMW → GW → OGW → hash por `user_id` (sin enfrentamientos directos: decisión de las reglas oficiales de Magic). El bye cuenta como enfrentamiento ganado en BO1/BO3 y vale 2 de 3 en BO2, por lo que en Suizo la métrica (ganados; BO2: puntos) coincide con los puntos suizos. Misma métrica que el todos contra todos: conteo de ganados / puntos, no winrate de enfrentamientos. (Decidido: en Suizo el bye suma puntos porque es una ronda puntuada; en la copa, en cambio, el bye no equivale a partido jugado ni a puntos por enfrentamiento y no suma ni resta.)

## 2. "Me voy" / abandono (regla B)

- En la tabla **de ese evento**, los cruces que le quedaron sin jugar cuentan como **perdidos para él** y **ganados para sus rivales**. Si ganó 1 y se fue, figura con 1 ganado y todos los demás perdidos.
- En **Suizo** no existen cruces futuros: las rondas que le faltan hasta el total cuentan como derrotas suyas, sin victoria para nadie. (Decidido.)
- Esto **no** alimenta estadísticas globales ni historial contra otros jugadores (los walkovers ya están excluidos de las estadísticas, 0153): solo cuenta para las posiciones y los puntos de ese evento.
- Sigue **excluido de la clasificación al mata-mata** (el cupo lo ocupa el siguiente en mérito). Si dos que se fueron se enfrentaban, ese cruce cuenta como perdido para ambos (propuesta aceptada).
- El OMW de quienes le ganaron usa el récord real que tenía al irse, no el inflado por esta regla: las derrotas forzadas por irse no entran en el OMW/GW/OGW ni en la calidad de rivales de nadie. (Decidido; vale para Suizo y para la calidad de rivales del round robin.)

## 3. Principio general del podio (decidido)

- **Podio en vivo (todos contra todos sin top):** con campeón definido pero cruces pendientes, el 2.º y el 3.º se muestran SOLO si son irremediables (iguales en todos los resultados posibles de los cruces que faltan; quien se fue no cuenta); lo demás queda vacío, igual que la llave cuando se gana la final antes que el 3.º/4.º. Al concluir se asignan todos. Implementado en `podiumRoundRobinChampionMode` (`podium.ts`); la métrica es ganados/puntos, también acá (antes el podio de la app usaba winrate y por eso separaba a Prueba 2 y 3).
- **1.º siempre único:** jugando si se puede; al concluir, por la tabla (ganados/puntos → cascada) y, como último recurso, hash.
- **2.º y 3.º se comparten entre quienes tienen el mismo número de enfrentamientos ganados (BO2: de puntos).** La cascada ordena la tabla y define el 1.º, pero **no parte** el 2.º/3.º. Escalón denso (dos 2.º → el siguiente es 3.º).
- **Niveles exactos de la cascada** (verificados en `podium.ts`, `resolveTieGroup` y `rankWithArbitraryInfo`): (0) puntos/victorias → (1) head-to-head: puntos de cada uno contra los otros del grupo empatado, con recursión sobre subgrupos que sigan empatados → (2) solo BO3 y solo si el grupo entero quedó en ciclo: winrate de partidas individuales (sin walkovers), por tiers → (3) calidad de rivales: suma de puntos de los rivales vencidos, excluyendo al propio ciclo; se elige solo al mejor y se recursa sobre el resto → (4) hash estable del `participantId` (marcado `arbitrary`). En BO2 no existe el nivel 2.
- **Umbral:** para entrar al podio hacen falta **≥ 3 enfrentamientos completados** (un walkover cuenta como completado). Debajo de 3 el jugador figura en la tabla pero no es elegible. **No aplica a la copa** (ver sección 6).
- **Serie empezada sin terminar** (BO2/BO3): el enfrentamiento cuenta como **no resuelto** (no suma, no resta, no empata), salvo que ya esté definido matemáticamente. Las partidas jugadas sí cuentan para estadísticas globales e historial.
- **Abandono:** si alguien deja de jugar, el organizador lo marca como "ido" (acción existente: `markAsLeft` en `PlayerProfileInEventScreen`, que fija `left_event_at` y aplica `apply_walkover_for_participant`). Ahí se aplica la regla B.
- **Carga de resultados:** un evento `concluded` no admite más resultados (candado en el servidor, 0183). Corregir exige volver el evento a `playing` a mano, lo que descongela las posiciones.
- **Posiciones persistidas** (0183): al concluir se guardan en `event_concluded_positions` y `v_event_final_positions` las lee de ahí.

## 4. Todos contra todos sin top (regla D)

Se concluye así (botón disponible con el evento `playing` y ≥ 7 días de la fecha):

- **1.º siempre único.** Si hay empate por el 1.º (mismas victorias), se juega el desempate real con partidas (2, 3 o 4 empatados: final, semi + final, o 2 semis + final). El de 4 **no tiene partido por el 3.º**: los dos perdedores de semi comparten el 3.º. Si no se jugó, se simula **por siembra** (`is_simulated`, `conclude_round_robin_by_seed`), como hoy. Con 5+ empatados solo entran los 4 mejores.
- Con el 1.º ya definido, **2.º y 3.º se comparten entre los empatados en ganados (BO2: puntos)**. La cascada ordena la tabla pero **no parte el podio**.

| Caso | Resultado |
|---|---|
| Sin empates | 2.º y 3.º únicos |
| Doble empate en 2.º | los dos cobran 2.º; el siguiente cobra 3.º |
| Triple / cuádruple en 2.º | todos 2.º; el siguiente cobra 3.º |
| Empate en 3.º | todos cobran 3.º |
| Empate en 4.º o último | no puntúa |
| Empate por el 1.º | desempate real o por siembra |

Ejemplo: Ana 4/4, Bruno 2/4, Carla 2/4, Diego 1/4, Elena 1/4 → 1.º Ana; 2.º Bruno y Carla; 3.º Diego y Elena.
Ejemplo con abandono: 6 jugadores; Facu ganó 1 y se fue: figura 1 ganado y 4 perdidos; los 4 cruces cuentan como ganados para sus rivales.

## 5. Todos contra todos + top 4, y Suizo + top 4 (regla E)

Hoy no tienen salida; con esta regla sí (botón de concluir también en estos formatos). El mata-mata se lee **siempre** de `event_tiebreak_bracket_matches` (nunca del `pairing`, porque `swiss_bo2` comparte pairing con una ronda suiza).

| Estado del mata-mata al concluir | Posiciones |
|---|---|
| **Semis sin formar** (incluye un desempate real por el 4.º en curso o menos de 4 activos) | **Trunco: nadie suma**, sin importar cuántas rondas/cruces se jugaron |
| **Semis formadas, sin jugar** | Se rankean los 4 por la tabla del día: el 1.º por la cascada (y hash como último recurso), 2.º y 3.º compartidos entre iguales en ganados/puntos (el 3.º **sí** se asigna) |
| **Semis jugadas** (Final y 3er/4to formados) | ver abajo |

Con las semis jugadas:

- **Final sin jugar** → 1.º al mejor posicionado de los dos finalistas (reglas habituales); el otro, 2.º.
- **3er/4to puesto sin jugar** → el 3.º queda **huérfano**: sin puntos, los dos perdedores de semi no cobran.
- Si uno de los dos se jugó y el otro no, el jugado vale por su resultado real y el otro se resuelve como arriba.

Estados intermedios (decididos):

- **Una semi jugada y la otra no:** 1.º = ganador de la semi jugada; 2.º = mejor posicionado (por la cascada) de la semi **no** jugada; 3.º = perdedor de la semi que sí se jugó; 4.º = el otro de la semi no jugada.
- **Serie a medio jugar:** cuenta como no resuelta (ver sección 3), salvo que ya esté definida matemáticamente.
- **Top 4 ya `completed` con el 3.º pendiente:** queda abierto indefinidamente. A lo sumo, cierre automático que deja vacante el 3.º a los ~25 días de definido el campeón; un organizador lo puede revertir a mano desde Supabase. (Fase 3.)

## 6. Copa (Grupos + Copa o Copa directa) (regla F)

La Copa **no simula** nada: las series sin resolver quedan suspendidas, y concluir **no arma llaves**.

*Implementado en las migraciones 0188 (copas) y 0189 (el Ranking Global lee las mismas posiciones que la Temporada). Desempate dentro de la tabla del día: ganados, luego la siembra de la llave (en Grupos + Copa, el orden de clasificación de las zonas) y por último un hash. Una copa `completed` con el 3.º o la Consuelo pendientes todavía no se puede concluir: hoy solo se concluye desde `playing`.*

| Estado de la copa principal al concluir | Posiciones |
|---|---|
| **Antes de que se formen las semis** | Nadie suma, **tampoco la Copa Consuelo** |
| **1 a 4 jugadores ya en semis** | Se posicionan solo los que llegaron a semis, por sus stats del día: enfrentamientos GANADOS del evento (grupos + lo jugado en la copa; BO2: puntos), no winrate. La fase de grupos es un mini todos contra todos y usa la misma métrica; las posiciones de la llave siguen por bracket, desempates de grupos, calidad de rival. Copa del 1.º al 3.º en ese orden. Los empatados comparten, salvo el 1.º. Con 1 solo jugador en semis, ese es el 1.º. **A diferencia del top 4, el 3.º se asigna por cascada y no queda huérfano.** |
| **Semis ya jugadas, final y/o 3.º sin jugar** | Misma regla que el top 4: la final no jugada se le da al **mejor posicionado** de los dos finalistas (el otro es 2.º); el partido por el 3.º/4.º, si se jugó, vale por su resultado real y, si no se jugó, el 3.º queda **huérfano** (premio por jugar). Si uno de los dos se jugó y el otro no, cada uno se resuelve por separado |
| **Byes y umbral** | El umbral de 3 enfrentamientos **no aplica a la copa**: la posición es el resultado de la llave (finalista, semifinalista, etc.) y es elegible sin importar cuántos cruces se jugaron. Un bye no suma ni resta, no es enfrentamiento ganado ni perdido, y no afecta la elegibilidad: quien está en semis por bye cuenta como "en semis" |
| **Copa Consuelo** | Se trata igual que la copa principal para darla por concluida sin estar completa: sin semis formadas nadie suma; con semis formadas y sin jugar, se posiciona por la tabla del día; con semis jugadas rigen las reglas de final y 3.º de arriba. Los puntos siguen siendo fijos (3 / 1 / 1) |

Ejemplo: Ana y Bruno ganaron sus cuartos; Carla–Diego y Elena–Facu quedan sin jugar. Ana 5/6, Bruno 4/6 → 1.º Ana, 2.º Bruno. Nadie más suma.

## 7. Qué cruces quedan `is_simulated`

| Modo | ¿Se simula algo? |
|---|---|
| Round robin sin top | **Sí**, solo los cruces del desempate por el 1.º no jugados (por siembra). Cuentan para posiciones y puntos, no para estadísticas, analytics ni logros (0174) |
| Round robin + top 4 / Suizo | **No**: las posiciones se **asignan**, no se simulan resultados |
| Copa | **No**: las series quedan suspendidas |

## 8. Dónde mirar

| Tema | Archivo |
|---|---|
| Reglamento en la app | `app/src/screens/rules/` (`roundRobinRulesContent.tsx`, `swissRulesContent.tsx`, `copaRulesContent.tsx`) |
| Botón y rutas de concluir | `app/src/screens/EventDetailScreen.tsx` (`concludeEvent`, `concludeCopa`) |
| Concluir RR sin top | `app/src/lib/concludeRoundRobin.ts`, `roundRobinFirstPlaceTiebreak.ts`, `supabase/migrations/0174_*` |
| Cascada de desempate y podio | `app/src/lib/podium.ts` |
| Puntos y posiciones | `0116`, `0131`, `0141`, `0171`, `0174` |
| Plan de cambios | `docs/concluir-posiciones-plan.md` |
