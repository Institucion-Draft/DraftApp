# Auditoría del reglamento de la app (informe, sin cambios aplicados)

Fecha: 2026-12-29. Rama revisada: `main` (último commit `de0b465`, "Overhaul de dar por concluido…"). **No se modificó ningún archivo salvo este informe.** Gigante de dos cabezas queda fuera.

## 0. Alcance, método y cómo leer este informe

**Reglamento auditado** (todo lo que el usuario ve en "📖 Ver reglamento completo"):

| Archivo | Modalidad |
|---|---|
| `app/src/screens/rules/roundRobinRulesContent.tsx` | Todos contra todos (Liga) y Liga + Top 4 |
| `app/src/screens/rules/swissRulesContent.tsx` | Rondas suizas (siempre con Top 4) |
| `app/src/screens/rules/copaRulesContent.tsx` | Copas (Copa directa y Grupos + Copa) |
| `app/src/screens/rules/mockData.ts`, `RuleOutcomeTable.tsx`, `RuleStandingsTable.tsx` | Ejemplos y tablas |
| `app/src/screens/CompetitionRulesScreen.tsx` | Contenedor (pestañas; la de Gigante dice "Próximamente") |

Textos de ayuda que también explican reglas y que **no** son el reglamento: tooltips de `CreateEventScreen.tsx` (formato de mata-mata, número de rondas), cartel de confirmación de "Dar por concluido" en `EventDetailScreen.tsx:2151-2203`, y los docs `docs/concluir-posiciones*.md` (que dicen reflejar el reglamento).

**Código contra el que se contrastó:**
- Cliente: `app/src/lib/podium.ts`, `rrStandingInputs.ts`, `roundRobinFirstPlaceTiebreak.ts`, `roundRobinTop4Bracket.ts`, `swissTop4Bracket.ts`, `concludeRoundRobin.ts`, `concludeAvailability.ts`, `roundRobinGameWinrate.ts`, `roundRobinRelease.ts`, `tiebreakLeaders.ts`, `matchTypeRules.ts`; pantallas `EventDetailScreen.tsx`, `PlayerProfileInEventScreen.tsx`, `PairingDetailScreen.tsx`, `StandingsScreen.tsx`, `CreateEventScreen.tsx`.
- SQL (migraciones): 0032/0094/0096/0097/0098/0099/0100/0186 (Suizo), 0138 (`apply_walkover_for_participant`), 0170 (campeón y liberación con pendientes), 0171/0172/0189 (Temporada y Ranking Global), 0174/0183/0185/0186/0188/0190 (dar por concluido), 0115/0141 (puntos), 0129-0141 (Copas).

**Límites de la auditoría (qué NO se verificó):**
- No se corrió nada contra la base real. Si en producción hay cosas hechas a mano (p. ej. un cron), el repo no lo muestra.
- **Segunda pasada (sección 11):** ya se leyeron `knockout_advance` (0135), `knockout_materialize` (0134), `evaluate_tiebreak_group_after_match` (0139) y `update_pairing_official_result` (0096), y el podio en vivo de `computePodium` para todos los modos. Sigue sin leerse el cuerpo completo de `v_event_final_positions_computed` (solo la parte de Liga sin top, 0185) y no se corrió nada.
- El podio en vivo se contrastó **leyendo** `podium.ts`; no se ejecutó la app (los hallazgos marcados "por lectura" en 11.3 conviene probarlos).

**Leyenda de estado** de cada afirmación: ✅ coincide con el código · ⚠️ coincide a medias / hay un matiz que el texto no dice · ❌ el código hace otra cosa · ❓ no se pudo verificar.
**Severidad:** 🔴 alta (el jugador toma decisiones con información falsa o se pagan puntos distinto de lo escrito) · 🟠 media · 🟡 baja (redacción, ejemplos).

---

## 1. Resumen ejecutivo

Lo más importante, en orden:

1. 🔴 **Copas — desempate al concluir:** el reglamento dice que, si empatan, rigen "los criterios de desempate de la tabla de grupos y la calidad de rivales". El SQL (`_copa_rank`, 0188) desempata por **la siembra de la llave** y, al final, por un hash. No usa enfrentamiento directo ni calidad de rivales. (I-1)
2. 🔴 **"Me voy" — "ya no se puede modificar":** el reglamento dice que se puede usar solo hasta que arranque un desempate o una semifinal. El código lo permite siempre (salvo con una partida en curso) y, con el mata-mata empezado, resuelve por walkover la llave de esa persona. El propio reglamento de Suizo describe ese comportamiento, así que **RR y Suizo se contradicen**. Además el botón no se llama "Me voy". (I-2, C-3)
3. 🔴 **Copas no tienen reglamento de juego:** solo existe "cuando el evento se da por concluido". Falta todo lo que el jugador necesita para jugar una Copa (ver sección 6.1, con la mecánica real ya relevada del código).
4. 🟠 **Umbral de 3 enfrentamientos para entrar al podio:** el reglamento lo presenta como regla general (RR y Suizo). Solo se aplica en Liga sin top, y ahí es `min(3, tus cruces)`, no "3". En Top 4 y Suizo **no se aplica** (0186 no lo implementa). (I-8)
5. 🟠 **Suizo — bye:** el reglamento dice que se prioriza a quien "todavía no tuvo uno". Eso solo se cumple en BO2. En BO1/BO3 el código solo evita dar el bye dos veces **en la misma ronda**, así que alguien puede tener un segundo bye. (I-7)
6. 🟠 **"25 días y el 3° queda vacante, un organizador puede revertirlo":** existe la función `conclude_stale_topcut_events` pero **nada la agenda en el repo** (no está concedida a usuarios, solo a `service_role`) y revertir es "a mano desde Supabase". Hoy lo que hay de verdad es el botón "Dar por concluido" que el organizador puede apretar con el 3° pendiente. (I-6)
7. 🟠 **Desempate "al azar":** RR dice "al azar"; Suizo dice "determinístico, no aleatorio". Ambos son un orden fijo (hash del id del participante en RR, `user_id` en Suizo). RR está mal. (I-4, C-4)
8. 🟠 **Calidad de rivales con 3+ empatados:** el texto implica que se ordena a todos por calidad de rivales. El código elige **solo al mejor** y vuelve a aplicar el enfrentamiento directo al resto. (I-5)
9. 🟡 **Ejemplos con aritmética imposible:** varias tablas de `mockData.ts` no pueden salir de un torneo real (ganados ≠ perdidos, byes con jugadores pares, etc.). Ver sección 7.
10. **Faltantes comunes:** nunca se explica cómo se reparten los puntos (5-3-2 / 7-4-3 / 9-6-4 / 12-8-5 según jugadores), qué son BO1/BO2/BO3, el significado de PG/PJ/PE/PP/EG/EC, las condiciones de "Dar por concluido" (7 días, quién, irreversible, bloqueo de resultados), el número de rondas suizas, ni el formato del mata-mata. Ver sección 6.

---

## 2. Pasajes incorrectos (afirman algo que no es así)

Cada ítem: **dónde está** · **qué dice** · **qué hace el código** · severidad.

### I-1 🔴 Copas: criterio de desempate para posicionar a los que están en semifinales
- **Reglamento:** `copaRulesContent.tsx:35-37` — "…la cantidad de enfrentamientos ganados en el evento… y, si empatan, los criterios de desempate de la tabla de grupos y la calidad de rivales."
- **Código:** `_copa_rank` (`0188_concluir_copa.sql`): `order by pts desc, seed asc nulls last, md5(pid)`. Es decir: ganados del día → **siembra de la llave** (en Grupos + Copa, el orden de clasificación de las zonas) → hash. No hay enfrentamiento directo, ni calidad de rivales, ni winrate de partidas. El doc `concluir-posiciones.md §6` sí lo describe bien ("la siembra de la llave… y por último un hash"); el reglamento quedó desactualizado respecto del doc.
- **Agravante:** en Copa directa (sin grupos) no existe "tabla de grupos", así que la frase no tiene referente.
- Misma divergencia en "finalista mejor posicionado" cuando la Final no se jugó (`copaRulesContent.tsx:44-45`: "rige lo mismo que en el Top 4"): en Top 4 es la siembra; en Copa es `_copa_rank` (ganados del día, luego siembra). Ver D-9.

### I-2 🔴 "Me voy": cuándo se puede usar
- **Reglamento:** `roundRobinRulesContent.tsx:319-322` — "Se puede usar hasta que arranque cualquier desempate o partido de la fase mata-mata. Una vez que eso ocurre, ya no se puede modificar."
- **Código:** `PlayerProfileInEventScreen.tsx:1083-1330`. El único bloqueo es "tenés una partida en curso". Si el grupo de desempate de 1° o el bracket de Top 4 ya arrancó, **no se bloquea**: se llama a `apply_walkover_for_tiebreak_leg` / se resuelve la llave por walkover (comentarios "Fase 3/Fase 4" del propio archivo). Solo si **ninguna** pierna arrancó se recalcula el grupo/bracket desde cero. El organizador además puede **revertir** (`revertLeft`), salvo en Copa directa.
- **Nombre del botón:** la app muestra **"Me estoy yendo"** (propio jugador) o **"Marcar como ido/a"** (organizador) (`PlayerProfileInEventScreen.tsx:2344,2361`). No existe un botón "Me voy" (solo queda en un comentario de `ZonesDrawScreen.tsx:71`). Los títulos de sección `7. El botón "Me voy"` (RR) y `5. El botón "Me voy"` (Suizo) apuntan a un botón que no existe con ese nombre.

### I-3 🟠 Winrate de partidas individuales "solo BO3"
- **Reglamento:** `roundRobinRulesContent.tsx:147-150` — "Este criterio solo existe en formato BO3."
- **Código:** `fetchRoundRobinGameWinrateMap` (`roundRobinGameWinrate.ts:21`) devuelve `undefined` **solo en BO2**; en BO1 y BO3 arma el mapa y `resolveTieGroup` lo usa. `StandingsScreen.tsx:1660-1666` igual. En BO1 es raro que importe (cada cruce es una partida), pero puede desempatar cuando alguien ganó por walkover (que se excluye del winrate de partidas).
- El doc `concluir-posiciones.md` se contradice: §1 dice "solo BO1/BO3, sin walkovers" y §3 dice "solo BO3".

### I-4 🟠 "Desempate al azar"
- **Reglamento:** `roundRobinRulesContent.tsx:164-167` ("se aplica un criterio de desempate al azar") y `:336` ("como último recurso, el desempate al azar").
- **Código:** `stableHash(participantId)` (`podium.ts:891`, usado en `resolveTieGroup:1049-1051`). Es determinístico: mismo resultado siempre entre los mismos empatados. No es azar.
- Suizo lo explica bien (`swissRulesContent.tsx:133-136`: "determinístico, no aleatorio… por ID de usuario"). Matiz: en Suizo es orden ascendente de `user_id` (`swissTop4Bracket.ts:73`), no un hash; en RR/Copa sí es un hash (de `participant_id`, y en Copa `md5`). La palabra "sorteo" que usa el doc interno tampoco es exacta.

### I-5 🟠 Calidad de rivales con 3 o más empatados
- **Reglamento:** `roundRobinRulesContent.tsx:155-161`, "Gana el que le ganó a rivales más fuertes", con ejemplo de 3 empatados en ciclo.
- **Código:** `resolveTieGroup` (`podium.ts:1030-1054`) calcula la calidad, **elige solo al mejor** y vuelve a aplicar el enfrentamiento directo (y de nuevo el resto de la cascada) sobre los demás. En un ciclo de 3, el 2° y el 3° quedan definidos por el resultado entre ellos, no por quién tiene mejor calidad.
- Además la métrica son **puntos totales** de los rivales vencidos (en BO1/BO3 = cantidad de victorias del rival), no su posición en la tabla como sugiere el ejemplo ("alguien que terminó 2do… alguien que terminó último"). En BO2 solo suman los rivales **vencidos** (los empatados no).

### I-6 🟠 "A los ~25 días el 3° se da por vacante (un organizador puede revertirlo)"
- **Reglamento:** `roundRobinRulesContent.tsx:424-427`.
- **Código:** `conclude_stale_topcut_events(p_days default 25)` (`0186`) existe, pero `grant execute … to service_role` solamente. En todo el repo solo la mencionan el plan, los tests y la propia migración ("pensado para correrlo a mano o con un cron"); **no hay ningún `cron.schedule` ni edge function**. (Otros crons de la base sí están documentados a mano, p. ej. 0155, así que es posible que se haya creado en producción: ❓ verificar.)
- "Revertirlo": el plan lo describe como "a mano desde Supabase". Un organizador en la app **no** puede revertir un evento concluido (no hay UI).
- Lo que sí existe en la app: el organizador ve el botón "Dar por concluido" con el evento `completed` y el 3° pendiente (`EventDetailScreen.tsx:2166-2169`; `conclude_event` lo admite desde `completed` en Top 4/Suizo, 0186).
- Suizo tiene exactamente el mismo comportamiento y su reglamento no lo menciona.

### I-7 🟠 Suizo: a quién le toca el bye
- **Reglamento:** `swissRulesContent.tsx:28-30` — "se le da prioridad a quien viene peor posicionado y todavía no tuvo uno".
- **Código** (`0097_swiss_pairing_backtracking.sql`):
  - `generate_swiss_bo2_round`: exige `array_length(bye_rounds) = 0` → solo quien no tuvo bye ✅.
  - `generate_swiss_round` (BO1/BO3): el filtro es `not (p_round = any (ep.bye_rounds))`, o sea "no tuvo bye **en esta ronda**" (siempre verdadero). Ordena por puntos ascendentes y OMW ascendente, **sin excluir a quien ya tuvo un bye**. Con 5 jugadores y 3-5 rondas, el que va último puede recibir varios byes.
- Consecuencia: la regla escrita solo es cierta para BO2. **Diagnóstico completo en 11.1** (es un bug de arrastre, no una decisión de diseño; si todos los activos ya tuvieron bye en BO2, la ronda queda bloqueada con excepción).

### I-8 🟠 Umbral de "al menos 3 enfrentamientos" para entrar al podio
- **Reglamento:** `roundRobinRulesContent.tsx:344-346` (general, sección 8) y `swissRulesContent.tsx:178-179`.
- **Código:**
  - Liga sin top: `v_rr_no_top_regular_rank` (0185): `played >= least(3, scheduled)`; `rrStandingInputs.ts:34` `minCompletedFor`; `podium.ts:403` `meetsPodiumThreshold`. Es **`min(3, tus cruces)`**, no 3 fijo (en un evento de 3 o menos jugadores el umbral baja). El reglamento no lo aclara.
  - Liga + Top 4 y Suizo: `_topcut_positions` (0186) **no tiene ningún umbral**. Un semifinalista que por lo que sea tenga menos de 3 cruces completados igual cobra. Es raro en la práctica (llegó a semis), pero el texto de Suizo dice que "hace falta" y no es así.
  - Copa: el reglamento lo dice bien (no aplica).
- Quien se fue **tampoco** puede ocupar puesto en Liga sin top (0185: `ep.left_event_at is null`), regla que el reglamento de RR no menciona (ver M-3).

### I-9 🟡 Suizo: "Me voy" — cruces que le quedan sin jugar
- **Reglamento:** `swissRulesContent.tsx:147-150` — "los cruces que le quedaron sin jugar cuentan como perdidos para él (y ganados para su rival)".
- **Código:** `apply_walkover_for_participant` (0099, reemplazada en 0138) solo resuelve pairings con `swiss_round is not null` (la ronda ya armada). Las rondas futuras **no existen**, así que no hay rival que "gane" nada; simplemente no suma puntos (0186: "las rondas que le faltan… son derrotas suyas (0 puntos): no hace falta guardar nada"; `docs/concluir-posiciones.md §2`). Un cruce contra otro que también se fue queda sin resolver.
- Tampoco dice que esos walkovers **se descartan** para OMW/GW/OGW de los rivales (0186: `swiss_pairing_is_forced`; se usa el récord real al irse).

### I-10 🟡 Liga: el campeón en SQL se decide con otro criterio que el de la tabla
- **Reglamento:** `roundRobinRulesContent.tsx:72-75` ("el conteo, no el porcentaje") y `:103-104` (campeón = 1° de la tabla "o antes si matemáticamente…").
- **Código:** `compute_event_champion_impl` (0170) usa **winrate** `ganados/completados` en BO1/BO3 (puntos en BO2), exige `completados >= ceil(2·(N−1)/3)` y **excluye** a quien se fue. La misma lógica está replicada en `tiebreakLeaders.ts` (cuyo encabezado sigue diciendo winrate). Con todos los cruces resueltos y la misma cantidad de rivales, winrate ≡ conteo, así que el resultado coincide; pero el umbral `ceil(2(N−1)/3)` y "quien se fue no puede ser campeón" son reglas reales que el reglamento no cuenta, y con cruces pendientes el criterio proyectado es el de winrate. ⚠️ Informe crítico §1.3 ya advertía esto.

---

## 3. Pasajes contradictorios entre sí

### C-1 🟠 "Deshabilitados" vs "contados como perdidos/ganados" (RR, "Me voy")
`roundRobinRulesContent.tsx:310-312` ("Los enfrentamientos pendientes… quedan deshabilitados") contra `:313-318` ("cuentan como perdidos para él y ganados para sus rivales"). Código: se resuelven por walkover a favor del rival (BO1: 1 partida; BO2/BO3: 2), salvo contra otro que también se fue (queda sin resolver) o si el cruce ya está ligado a un bracket de desempate. "Deshabilitados" describe lo que ve el jugador, no el efecto en la tabla.

### C-2 🟠 "La tabla siempre queda con un orden único" vs disputas por el corte
`roundRobinRulesContent.tsx:164-167` ("Así la tabla siempre queda con un orden único") contra `:174-198` y la sección 6. La cascada siempre da un orden (el hash garantiza eso), pero en los cortes (1° y 4°) un empate **resuelto solo por el hash** no se acepta: `computeFinalStandingsWithTiebreakSplit` (`podium.ts:1130-1155`) mete en la disputa a todos los de mismo puntaje en/ debajo del corte **y a los que quedaron arriba del corte por hash** (`arbitrary`). El reglamento no cuenta esa regla (ver D-3 y D-4).

### C-3 🔴 RR vs Suizo: ¿se puede irse con el mata-mata empezado?
RR (`:319-322`): "Una vez que eso ocurre, ya no se puede modificar". Suizo (`swissRulesContent.tsx:153-161`): "Si la salida ocurre con una semifinal ya arrancada, solo se resuelve por walkover la llave puntual de esa persona". Las dos viven en la misma app y describen el mismo mecanismo; la de Suizo es la que coincide con el código. Además Suizo dice "como en RR" pero RR no explica nada de esto.

### C-4 🟠 "Al azar" (RR) vs "determinístico, no aleatorio" (Suizo)
Ver I-4. Hoy un jugador lee dos cosas opuestas sobre el último recurso de desempate.

### C-5 🟡 "Ordenar la tabla" vs "no partir el podio"
`roundRobinRulesContent.tsx:130-134` ("se ordenan según los siguientes criterios") y `:339-342` ("Los criterios de la sección 3 ordenan la tabla pero no parten esos escalones"). No son contradictorios, pero un jugador ve en la tabla un orden estricto 1-2-3-4 y el podio le dice que dos "comparten el 2°". Conviene decirlo una vez en la sección 3 ("la tabla desempata para ordenar; el podio no").

### C-6 🟡 Terminología: "partidos", "partidas", "enfrentamientos", "cruces", "ganados"
RR usa "partidos ganados" (BO1, `:78`) y "enfrentamientos ganados" (BO3, `:84`); Suizo usa "partidas individuales" y "enfrentamientos"; PG/PJ en tablas BO1, EG/EC en BO3, PG/PE/PP en BO2/Suizo (donde PG = **enfrentamientos** ganados). Nunca se define cuál es cuál (ver 6.3).

---

## 4. Pasajes dudosos, ambiguos o confusos

### D-1 🟠 Sección 4 de RR: el texto no se lee de corrido
`roundRobinRulesContent.tsx:175-195`. La frase "Solo hace falta jugar un desempate real cuando el empate cae justo sobre la frontera… importante:" termina en dos puntos, pero lo que sigue es un párrafo distinto (liberación con pendientes, 0170) y **recién después** la tabla Formato/Situación. El párrafo del medio mezcla tres ideas (se habilita antes de tiempo; los pendientes siguen oficiales; el evento sigue "en juego" pero ya suma puntos). Además "Si con eso ya se define el campeón" no dice a qué se refiere "eso".

### D-2 🟠 "Sección 4" no define el concepto "frontera" para quien no lo conoce
Se habla de "frontera" y "puesto importante" sin decir cuáles son (1° en Liga, 4° en Liga + Top 4) hasta la tabla; y la tabla no dice que **no** hay desempate real en Suizo (cierra por criterios) ni en Copa (la llave resuelve).

### D-3 🟠 El enfrentamiento directo NO evita jugar el desempate real
La sección 3 dice que el olímpico ordena a los empatados; la sección 6 muestra que en el 4° puesto empatado se juega igual, aunque el olímpico pudiera ordenarlos (código: todos los de mismo puntaje desde el corte entran a la disputa). Ni la sección 3 ni la 6 lo aclaran; el lector puede entender que Ana (que le ganó a Bruno) ya "tiene" el 4° y no entiende por qué juega.

### D-4 🟠 Desempate real por el 4° y quien está 3°
`roundRobinRulesContent.tsx:292-298` ("Nada especial: ese jugador ya clasificó directo…"). Es falso si ese 3° fue ubicado **solo por el hash** (ver C-2). Hay que decidir si se documenta o si el código debería dejarlo afuera.

### D-5 🟡 Serie empezada sin terminar: "salvo que ya esté definido matemáticamente"
`roundRobinRulesContent.tsx:348-351`. En BO3 un 1-0 no está definido; un 2-0 ya cerró el enfrentamiento. En BO2 un 1-0 tampoco se define hasta la segunda. ¿Cuál es el caso de la excepción? Hoy la excepción no tiene ejemplo posible y confunde.

### D-6 🟡 "El podio muestra un puesto solo cuando ya es irremediable" (en vivo)
`roundRobinRulesContent.tsx:353-357`. Está implementado para **Liga sin top con campeón definido** (`podiumRoundRobinChampionMode`, `podium.ts:417`). El texto está en el apartado general y parece valer para todo. Para Top 4, Suizo y Copa el podio en vivo sigue otras reglas; **verificado en 11.2**: en Top 4 y Suizo el podio sale vacío hasta que hay campeón del bracket y luego 1° campeón, 2° perdedor de la final, 3° ganador del 3er puesto; en Copa se arma puesto por puesto. Ninguno aplica "solo cuando es irremediable" salvo Liga sin top.

### D-7 🟠 "Semifinales sin formar": ¿qué incluye?
RR `:385-387` y Suizo `:173`. Por código y doc, "sin formar" incluye: (a) la fase liga/suiza sin terminar, (b) **un desempate real por el 4° en curso**, (c) **menos de 4 jugadores activos** (Suizo: `computeAndCreateSwissTop4Bracket` devuelve `not_ready` con menos de 4 activos; el reglamento dice "siempre hay Top 4"). Conviene escribirlo, porque (b) sorprende (tres cruces ya jugados no cuentan) y el cartel de confirmación lo menciona a medias.

### D-8 🟡 "Se ordenan los 4 por la tabla del día" (semis formadas sin jugar)
`roundRobinRulesContent.tsx:389-391`, `swissRulesContent.tsx:176-179`. Por código: el **1° es el sembrado nº 1** (la siembra al formar las semis); el 2° y 3° salen de los puntos "del día" entre los otros tres (`_topcut_positions`). Si después de formarse el cuadro se juegan cruces pendientes (0170 deja formar semis con pendientes irrelevantes), la tabla del día puede cambiar y el 1° ya no se recalcula. "Por la tabla del día" es una simplificación que puede no coincidir con lo que paga.

### D-9 🟠 Copa: "mejor posicionado"
`copaRulesContent.tsx:44-45`. Se dice "rige lo mismo que en el Top 4" y se usa "mejor posicionado". En Top 4 = siembra de las semis; en Copa = `_copa_rank` (ganados del día, luego siembra, luego hash). No son lo mismo. ⚠️

### D-10 🟡 "Los puntos de la Consuelo son fijos (3, 1 y 1)"
✅ Correcto (0141). Pero el reglamento no dice que la Copa principal **sí** depende de la cantidad de jugadores ni cuántos puntos reparte (ver 6.4), y "3, 1 y 1" sin contexto parece un error de tipeo.

### D-11 🟡 Etiquetas de columnas sin leyenda
`RuleStandingsTable.tsx`: PG, PJ, EG, EC, PE, PP, Pts y una columna "%" **que sugiere que se ordena por porcentaje**, justo lo contrario de lo que dice la sección 1. Conviene sacar el % o aclarar que es informativo.

### D-12 🟡 Suizo: OMW "porcentaje de victorias en enfrentamientos"
En BO1/BO3 es ganados/jugados reales (el bye **no** cuenta, los cruces por walkover de abandono **no** cuentan; 0186). En BO2 es puntos/máximo posible **con el bye incluido** (2 de 3). El texto describe solo el caso simple. Además OMW usa solo rivales con cruce **resuelto** (`swiss_opponents`).

### D-13 🟡 Suizo, sección 6: "el 2° y 3° se comparten entre quienes tienen el mismo número de enfrentamientos ganados (en BO2, de puntos)"
En Suizo la métrica real son los **puntos suizos** (3 por victoria, **bye = 3 en BO1/BO3**, 2 en BO2). "Enfrentamientos ganados" no cuenta el bye; con un bye, 2 ganados + bye comparten con 3 ganados. Alinear el texto con la sección 1 de Suizo.

### D-14 🟡 Final sin jugar → "1° el finalista mejor posicionado"
Es una regla que premia no jugar (informe crítico §2.5). Ya está decidida, pero el reglamento no lo justifica ni dice qué pasa con una serie a medio jugar (cuenta como "sin jugar": un BO3 en 1-0 para el peor sembrado igual da el 1° al mejor sembrado).

### D-15 🟡 Revancha / "venganza"
`matchTypeRules.ts` define partidas "revenge" (no oficiales, fuera de la tabla). El reglamento no las menciona; el jugador puede preguntarse por qué una partida posterior no cuenta. Ver 6.3.

---

## 5. Matriz afirmación-por-afirmación: reglamento vs código

### 5.1 Todos contra todos (Liga) — `roundRobinRulesContent.tsx`

| § | Afirmación | Estado | Dónde está la verdad |
|---|---|---|---|
| 1 | Tabla por **conteo** de enfrentamientos ganados, no %; BO1 por partidos ganados | ✅ | `rrStandingInputs.ts` (`points`), `StandingsScreen.tsx:1621-1646` |
| 1 | BO2: 3/1/0 por enfrentamiento, orden por puntos | ✅ | `rrStandingInputs.ts:50-53`, 0185 (`bo2_points`) |
| 2 | Sin mata-mata: campeón = 1° al completar todos los cruces "o antes si ya nadie lo alcanza" | ⚠️ | `compute_event_champion_impl` (0170): winrate + umbral `ceil(2(N−1)/3)`, excluye a quien se fue. Ver I-10 |
| 2 | Con Top 4: 1° vs 4°, 2° vs 3°; luego Final y 3°/4° con ganadores y perdedores | ✅ | `roundRobinTop4Bracket.ts`, `create_round_robin_top4_bracket` (por cabecera) |
| 3 | Cascada: olímpico → winrate de partidas (solo BO3) → calidad de rivales → azar | ❌/⚠️ | I-3 (también BO1), I-4 (hash, no azar), I-5 (elige solo al mejor y recursa) |
| 3 | Olímpico: "gana quien le ganó al otro"; ejemplo de 3 con ciclo | ✅ | `resolveTieGroup` (puntos dentro del subgrupo) |
| 3 | BO2: si el directo fue empate se pasa a calidad de rivales | ✅ (con 2 empatados) | con 3+ rige la subtabla de puntos del grupo primero |
| 4 | Desempate real solo en frontera (1° en Liga; 4° en Liga + Top 4) | ✅ | `computeFinalStandingsWithTiebreakSplit` (`cutoffPosition` 0 / 3). Matices en D-3, D-4 |
| 4 | Con pendientes irrelevantes se habilita igual; los pendientes siguen oficiales | ✅ | 0170 (`rr_first_place_settled_leaders`, `rr_release_guard`), `evaluatePendingRelease` |
| 4 | Si ya hay campeón con cruces pendientes, el evento sigue "en juego" y **ya suma puntos** (Temporada y Ranking Global) | ✅ | 0171/0172 (vistas `_live`), 0185 |
| 4 | "Dar por concluido" sin top: campeón = 1° de la tabla; empate por 1° se reparte "como si ganara el mejor ubicado"; con 4, el 3° y 4° comparten el 3° | ✅ | `conclude_round_robin_by_seed` (0174), `rr_seed_dispute_tier` |
| 5 | Desempate por 1°: 2 → un BO3; 3+ → semis BO1 + final BO3 | ✅ | `PairingDetailScreen.tsx:1113-1121,1368-1391` (semi 1 victoria, final 2) |
| 5 | 3 empatados: semi entre los 2 peor posicionados; ganador vs el otro | ✅ | `computeFourthPlaceTiebreakBracket` (`podium.ts:1191-1244`) |
| 5 | 4 empatados: 2 semis cruzadas por orden interno (1v4, 2v3) + final | ✅ | idem |
| 5 | 5+ empatados: se recorta a 4 por la sección 3 | ✅ | `tied = cutoffTieGroup.slice(0,4)` (`concludeRoundRobin.ts:53`, `roundRobinFirstPlaceTiebreak.ts:151`). La RPC acepta 2-4 |
| 5 | (Falta) qué puesto toma cada uno tras el desempate | ❓ | 0185: perdedor de la final = 2°, perdedores de semi = 3° compartido. No está escrito (ver 6.2) |
| 6 | Desempate por 4° siempre BO1 | ✅ | `PairingDetailScreen.tsx:1113-1121` |
| 6 | 2 → un BO1; 3 → semi + final; 4 → 2 semis + final; 5+ → el mejor ordenado toma el 4° sin jugar | ✅ | `computeFourthPlaceTiebreakBracket` |
| 6 | El 3° con mismo puntaje "ya clasificó directo" | ⚠️ | falso si quedó 3° por hash (D-4) |
| 7 | "Me voy": lo marca el jugador o el organizador | ✅ | `PlayerProfileInEventScreen.tsx:2327-2365` |
| 7 | Pendientes "deshabilitados" / "perdidos para él y ganados para sus rivales" | ⚠️ | C-1; `apply_walkover_for_participant` |
| 7 | No suma ni resta en estadísticas globales ni historial | ✅ | walkovers excluidos de estadísticas (0153) |
| 7 | "Hasta que arranque cualquier desempate… ya no se puede modificar" | ❌ | I-2 |
| 7 | (No dice) quien se fue queda fuera del Top 4 y del podio y es reemplazado por el siguiente | ❓→omisión | `computeFinalStandingsWithTiebreakSplit` filtra `leftEventAt`; 0185 lo excluye del ranking (M-3) |
| 8 | Concluir con el estado actual, según formato | ✅ | `conclude_event` (0183/0185/0186/0188) |
| 8 | 1° único; 2° y 3° compartidos por mismos ganados (BO2: puntos); escalón denso | ✅ | 0185 (`dense_rank`) |
| 8 | Umbral de 3 completados (walkover cuenta) | ⚠️ | I-8: solo Liga sin top, y es `min(3, cruces)` |
| 8 | Serie empezada = no resuelta | ✅ | las vistas leen `official_winner/official_draw` |
| 8 | Podio en vivo: solo lo irremediable | ⚠️ | D-6 (solo Liga sin top) |
| 8 | Liga sin top: "si uno completó un cruce menos, igual comparten" | ✅ | 0185 (cuenta ganados) |
| 8 | Liga + Top 4: semis sin formar = trunco | ✅ | `_topcut_positions` devuelve vacío |
| 8 | Semis formadas sin jugar: 1°, 2°, 3° (el 3° sí se asigna) | ✅ (con D-8) | `_topcut_positions`, rama "tabla del día" |
| 8 | Semis jugadas: Final sin jugar → mejor sembrado 1°; 3°/4° sin jugar → vacante; mixto = real + regla | ✅ | `_topcut_positions` |
| 8 | Una semi jugada y la otra no: 1° ganador, 2° mejor de la no jugada, 3° perdedor de la jugada | ✅ | `_topcut_positions` rama intermedia |
| 8 | Final jugada y 3° pendiente: evento abierto; ~25 días y 3° vacante | ❌/❓ | I-6 |

### 5.2 Suizo — `swissRulesContent.tsx`

| § | Afirmación | Estado | Dónde está la verdad |
|---|---|---|---|
| 1 | 3 por victoria, 1 por empate (solo BO2), 0 por derrota | ✅ | `swiss_points_of` (0094/0096) |
| 1 | Con activos impares hay bye, a quien viene peor posicionado y todavía no tuvo uno | ❌ (BO1/BO3) / ✅ (BO2) | I-7 |
| 1 | Bye vale 3 en BO1/BO3 y 2 en BO2 | ✅ | `swiss_points_of` |
| 1 | Ejemplo BO1/BO3 (Juli 6 pts como Fede) | ✅ aritmética de puntos; ❌ del torneo | 7.2 |
| 1 | Ejemplo BO2 (Male con bye en ronda 3, 4 jugadores) | ❌ | 7.2: 4 jugadores no tienen bye |
| 2 | Pareo dinámico por puntaje parecido sin repetir cruce | ✅ | `generate_swiss_round` ordena por puntos y OMW y usa backtracking (`swiss_find_valid_pairing`, 0097). Si no hay combinación válida se registra `swiss_pairing_blocked_reason` y la ronda **no** se genera (no explicado) |
| 3 | Siempre Top 4; los 4 mejores pasan sin desempate en vivo; 1v4, 2v3 | ✅ | `swissTop4Bracket.ts`, `create_swiss_top4_bracket` (0100). Con <4 activos queda "not_ready" (D-7) |
| 4 | Sin enfrentamiento directo | ✅ | `swissTop4Bracket.ts:62-76` |
| 4 | OMW con piso de 33%, ejemplo 44% vs 50% | ✅ | `recalc_swiss_tiebreakers` (0094): piso 0.33 |
| 4 | GW% = partidas propias | ✅ | `swiss_game_winrate` (sin walkovers desde 0186) |
| 4 | OGW% con piso de 33% | ✅ | idem |
| 4 | Último recurso determinístico por ID de usuario | ✅ | `user_id` ascendente |
| 5 | "Me voy" igual que RR; pendientes → walkover; no afecta estadísticas | ✅/⚠️ | I-9 |
| 5 | Si se va alguien del Top 4 antes de su semi: el cupo se recalcula y sube el siguiente; con semi arrancada, walkover puntual; múltiples salidas en cascada | ✅ | `PlayerProfileInEventScreen.tsx` (Fase 6: `computeAndCreateSwissTop4Bracket`; `apply_walkover_for_topcut_bracket_leg`, 0100) |
| 6 | Concluir: mismas reglas que Liga + Top 4 | ✅ | mismo `_topcut_positions` |
| 6 | Umbral de 3 enfrentamientos | ❌ | I-8 |
| 6 | "Enfrentamientos ganados" para compartir 2° y 3° | ⚠️ | D-13 |

### 5.3 Copas — `copaRulesContent.tsx` (único contenido existente)

| Afirmación | Estado | Dónde está la verdad |
|---|---|---|
| Se puede concluir con o sin grupos; las llaves quedan como están; no se simula nada | ✅ | 0188 cabecera; `concludeViaRpc` |
| Antes de formarse las semis: nadie suma, tampoco la Consuelo; la tabla de grupos no reparte puntos | ✅ | `_copa_positions` (0188) |
| En la copa la posición es el resultado de la llave; sin mínimo de cruces; el bye no suma ni resta; quien está en semis por bye cuenta como "en semis" | ✅ (por cabecera) | 0188 cabecera, 0130 (los byes no generan fila en `event_tiebreak_bracket_matches`; ❓ no se leyó `knockout_materialize`) |
| 1 a 4 en semis: se posicionan solo los que llegaron, por ganados del evento (grupos + copa; BO2 puntos) | ✅ | `_copa_metric` |
| …y si empatan, desempate de tabla de grupos y calidad de rivales | ❌ | I-1 |
| 1°, 2°, 3° en ese orden; 1° único; 2° y 3° compartidos; con 1 solo es 1°; el 3° se asigna (no vacante) | ✅ | `_copa_positions` rama "ninguna semi jugada" |
| Semis jugadas: rige lo del Top 4 (Final no jugada → mejor posicionado 1°; 3°/4° jugado = real, no jugado = vacante; uno sí y otro no = por separado) | ⚠️ | D-9 (el "mejor posicionado" difiere) |
| (No dice) una semi jugada y otra no | ❓→omisión | el código lo resuelve igual que Top 4 (`_copa_positions`, rama "Igual que el top 4") |
| Consuelo: se trata igual; puntos fijos 3/1/1 | ✅ | 0141 (`v_consuelo_positions`, 1001/1002/1003), `_snapshot_event_positions` |
| Ejemplo "Ana y Bruno ganaron sus cuartos" → Ana 1°, Bruno 2°, resto sin puntos | ✅ | rama "ninguna semi jugada" |
| Ejemplo 3 jugadores: Bruno y Carla comparten 2° y nadie 3° | ✅ | `dense_rank` + filtro `<= 3` |

---

## 6. Secciones faltantes o incompletas

### 6.1 Copas (prioridad máxima)

Hoy `copaRulesContent.tsx:9` lo dice: "Por ahora solo cubre qué pasa al dar por concluido". Para que Copas quede tan explicada como Liga y Suizo, el reglamento necesita (todo lo siguiente **ya está implementado**; se lista la mecánica real para que decidamos qué escribir):

**A. Qué es cada modalidad y cuántos juegan**
- *Copa directa* (`knockout`): eliminación directa, **4 a 16 jugadores** (0133; `knockout_enforce_player_count`). Sin top_size ni match_format de liga; solo el formato de las llaves.
- *Grupos + Copa* (`zones_knockout`): primero fase de grupos, después dos copas. Se configura al crear: formato de los grupos (BO1/BO2/BO3, `match_format`) **independiente** del de las llaves (BO1/BO3, `topcut_format`), que se puede cambiar hasta que arranque el primer cruce (tooltip de `CreateEventScreen.tsx`).

**B. Cómo se forma la llave (Copa directa)** (0130-0133)
- El sorteo es al terminar el draft, aleatorio y persistente (idempotente).
- Tamaño del cuadro según N: N=4 → semis; 5-8 → cuadro de 8 (cuartos) con 8−N byes; 9-16 → cuadro de 16 (octavos) con 16−N byes.
- Los byes se reparten **balanceados** entre las dos mitades (diferencia máx. 1) y entre los cuartos de cada mitad; nunca dos byes enfrentados.
- Rondas: octavos → cuartos → semis → Final + partido por 3°/4° (los perdedores de semi).
- Cada cruce es BO1 o BO3 según `topcut_format`.
- "Me voy": el rival avanza por walkover y **no se puede revertir en Copa directa**; si los dos de un cruce se fueron, el cruce queda pendiente (0130).

**C. Fase de grupos (Grupos + Copa)** (0136-0138)
- Sorteo de zonas (2 a 4, A-D) y configuración: cantidad de zonas, clasificados por zona (≥1), "comodines" (0 a zonas−1) e interzonal.
- Dentro de cada zona se juega **todos contra todos**. Interzonal: cada jugador que lo juega, juega exactamente **un** cruce contra alguien de otra zona (reglas opcional/obligatorio/imposible según tamaños de zona, 0136).
- Tabla por zona (`zone_standings`): misma cascada que RR (ganados; BO2 puntos → directo → calidad de rivales → hash). **Diferencias con RR a documentar:** no hay winrate de partidas individuales y **no se juegan desempates reales** en grupos.
- Cuando todos los cruces de zona/interzonal están resueltos (un cruce donde los dos se fueron cuenta como cerrado) la fase se cierra y **las dos copas se arman solas** (0139).

**D. Quién entra a cada copa y cómo se siembra (Grupos + Copa)** (0139, 0141)
- *Copa principal* (la "Copa {sede}"): los `q` primeros de cada zona + `w` comodines. T = zonas·q + w.
- *Comodines*: entre los (q+1)° de cada zona, comparados entre zonas por promedio de puntos por enfrentamiento resuelto → cruce directo entre empatados → calidad de rivales por enfrentamiento → hash.
- *Siembra*: todos los 1° primero, después los 2°, etc., comodines al final; dentro de cada posición por el mismo orden. Cuadro estándar: los mejores sembrados reciben los byes si T no es potencia de 2. En la primera ronda se evita el cruce de la misma zona cuando se puede.
- *Copa Consuelo*: los N−T no clasificados, **si son 4 a 16**. Con más de 16 pasan los 16 mejores (por posición y promedio). Orden aleatorio y byes balanceados.
- Si solo hay un jugador/ninguno para una copa, no se arma.

**E. Copa Consuelo en Copa directa ("2da oportunidad")** (0135)
- Quien **pierde su primer partido real** (el primer cruce no-bye) pasa a una copa paralela. Quien ya había ganado su primer partido y pierde después **no** entra; quien se fue tampoco.
- Se sortea recién cuando **todos** los primeros partidos de la copa principal están resueltos, y solo si hay **4 o más** entrantes. Cuadro propio (4 = semis, 5-8 = cuartos con byes, 9-16 = octavos) con su propio 3°/4°.
- Todo esto va **sin documentar** en el reglamento; solo se menciona "Copa Consuelo" una vez en el apartado de concluir.

**F. Cierre del evento y campeón** (0135, 0140)
- El campeón es el ganador de la Final de la copa principal. El evento pasa a `completed` cuando terminan las copas (final **y** 3° resueltos en cada una).
- "Dar por concluido" no arma llaves ni simula nada; las series sin resolver quedan suspendidas.

**G. Reparto de puntos de Copas** (0131, 0141)
- Copa principal: puntúan 1° (ganador de la final), 2° (perdedor de la final) y 3° (ganador del partido por el 3°). El perdedor del 3° no puntúa. Se usa la tabla de puntos por cantidad de jugadores (ver 6.4).
- Consuelo: fijo 3 / 1 / 1, sin importar la cantidad de jugadores ni la config; suma en Ranking Global y Temporada. Nadie suma Copa y Consuelo en el mismo evento.
- Un evento concluido antes de cerrar la fase de grupos no tiene llaves y no suma.

**H. Venganzas** (0134, 0138): partidas no oficiales entre cualquier par del evento; no suman puntos ni logros ni cambian el cuadro; se pueden jugar aunque el evento haya terminado.

**I. En el apartado de concluir que ya existe, faltan:** el caso "una semi jugada y otra no" (el código lo resuelve como el Top 4), qué significa exactamente "mejor posicionado" (D-9), el desempate real (I-1) y que "ya en semifinales" incluye a quien llegó por bye.

### 6.2 Todos contra todos

1. **Cómo se arma la fase liga:** todos los cruces se generan al arrancar; formato BO1/BO2/BO3 elegido al crear; Top 4 opcional ("¿Agregar fase mata-mata?").
2. **Formato del mata-mata:** BO1 o BO3 (`topcut_format`), cambiable hasta que arranque una semifinal; el desempate de 1° es BO1 en semi y BO3 en la final; el de 4° siempre BO1 (esto último sí está, lo demás no).
3. **Quién puede ser campeón:** el umbral `ceil(2(N−1)/3)` cruces completados y que quien se fue no puede ser campeón (I-10).
4. **Qué puestos toma cada uno tras un desempate real por el 1°:** perdedor de la final = 2°; perdedores de semi = 3° compartido (0185). No está escrito (sí el caso "dar por concluido" con 4 empatados).
5. **Quien se fue:** sale del Top 4 y del desempate (el siguiente en mérito ocupa su lugar), no puede ocupar puesto en Liga sin top, aparece igual en la tabla con derrotas, se puede revertir (el organizador) y no se puede marcar con una partida en curso. Hoy nada de esto está en RR (solo en Suizo, parcialmente).
6. **Dos jugadores que se fueron y se enfrentaban:** el cruce queda sin resolver (no cuenta para nadie); el doc dice "perdido para ambos". Decidir y escribirlo.
7. **Qué pasa si nadie tiene cruces resueltos al concluir:** la app muestra "Todavía no hay enfrentamientos resueltos" y no deja concluir (`concludeRoundRobin.ts:44-46`). La ruta "trunco por mínimo" de 0185 (`p_truncated`) **nunca se envía desde el cliente**, así que hoy no es alcanzable. El reglamento no lo trata.
8. **Empate dentro de la fase liga que cae sobre el corte por hash** (D-4).

### 6.3 Suizo

1. **Número de rondas:** lo elige el organizador (3, 4 o 5 en `CreateEventScreen.tsx:58`; `swiss_rounds_manual`). Existe además un valor calculado `ceil(log2 N)` (`swiss_total_rounds_for`, 0032) que hoy solo es el *fallback*. El reglamento no dice cuántas rondas hay.
2. **Cómo se arma la ronda 1** (todos con 0 puntos): no está explicado; el orden de partida es el de la lista de jugadores (puntos 0 y OMW 0), o sea arbitrario.
3. **Qué pasa si no existe un pareo sin repetidos:** la ronda no se genera, el evento queda con `swiss_pairing_blocked_reason` y alguien tiene que intervenir.
4. **Formato:** BO1/BO2/BO3 de las rondas y BO1/BO3 del Top 4 (`topcut_format`), ambos elegidos al crear.
5. **Walkovers y OMW/GW/OGW:** los cruces resueltos solo por abandono se descartan para estos desempates (0186).
6. **3° pendiente a los 25 días** (I-6) y el botón de concluir con el evento `completed`.
7. **Desempate real:** Suizo no tiene (cierra por criterios). Está implícito pero nunca se dice.

### 6.4 Comunes a todas las modalidades (ninguna sección las trata)

1. **Reparto de puntos (Ranking Global y Temporada).** El reglamento solo dice que "suma puntos". La tabla real (`point_config_tiers`, 0115, config por defecto; las Temporadas pueden tener la suya):

   | Jugadores del evento | 1° | 2° | 3° |
   |---|---|---|---|
   | 4 a 6 | 5 | 3 | 2 |
   | 7 a 9 | 7 | 4 | 3 |
   | 10 a 12 | 9 | 6 | 4 |
   | 13 o más | 12 | 8 | 5 |
   | menos de 4 | 0 | 0 | 0 |

   Puntúan solo 1°, 2° y 3° (el 4° no). `player_count` incluye a los que se fueron. Solo cuentan eventos **oficiales** y no Gigante de dos cabezas. Consuelo: 3/1/1 fijo. BO2 tiene su propia lectura de puntos (0128).
2. **Qué son BO1, BO2 y BO3:** BO1 = una partida; BO2 = dos partidas (2-0 gana, 1-1 empate); BO3 = al mejor de tres. En BO2 el "empate" existe; en BO1/BO3 nunca.
3. **Walkover:** qué es, cómo se carga (partidas `is_walkover`), que cuenta como enfrentamiento completado pero **no** cuenta para el winrate de partidas ni para estadísticas.
4. **Leyenda de las tablas:** PG/PJ/PE/PP/Pts/EG/EC y el "%".
5. **"Dar por concluido":** hoy el reglamento dice **qué se reparte** pero no **cuándo ni quién**:
   - solo quien gestiona el evento;
   - evento en `playing` y **al menos 7 días después de la fecha programada** (`concludeAvailability.ts`; Top 4/Suizo también con el evento `completed` y el 3° pendiente);
   - **irreversible** desde la app (el cartel lo dice, el reglamento no);
   - **congela las posiciones** (`event_concluded_positions`, 0183) y **bloquea cualquier resultado nuevo** (triggers `trg_lock_*_concluded`);
   - lo simulado por siembra (`is_simulated`) cuenta para posiciones y puntos pero no para estadísticas, analytics ni logros (0174).
6. **Venganzas/revancha:** partidas extra no oficiales (ver D-15).
7. **Jugador inscripto que no participó / mínimo de jugadores por modalidad** (Copa 4-16, Zonas 2-4, Top 4 necesita ≥4 activos): no hay una sola mención.

---

## 7. Ejemplos de `mockData.ts` con aritmética imposible

Estos no son errores de regla, pero enseñan algo que no puede ocurrir. Chequeo: en un todos contra todos de N jugadores cada uno juega N−1 cruces y **Σ ganados = N(N−1)/2**.

### 7.1 Todos contra todos

| Constante | Problema |
|---|---|
| `SECTION5_CASE2_ROWS` | 4 jugadores listados con PJ = 4 (en un RR de 4 cada uno juega 3). Con un 5° oculto la tabla muestra a Diego como "4°" cuando sería 5° |
| `SECTION5_CASE4_ROWS` | 5 jugadores; ganados 3+3+3+3+0 = 12, pero hay 10 cruces |
| `SECTION6_CASE2_ROWS` | 6 jugadores; ganados 5+4+3+2+2+0 = 16, pero hay 15 |
| `SECTION6_CASE3_ROWS` | ganados 18, hay 15 |
| `SECTION6_CASE4_ROWS` | 7 jugadores con PJ = 5 (deberían ser 6); Σ ganados = 20 vs 21 |
| `SECTION6_CASE5PLUS_ROWS` | 8 jugadores con PJ = 5 (deberían ser 7) |
| `SECTION6_THIRD_PLACE_TIE_ROWS` | 6 jugadores; ganados 5+4+3+3+3+1 = 19 vs 15 |
| `SECTION1_BO1_ROWS`, `SECTION1_BO3_ROWS`, `SECTION1_POINTS_ROWS`, `SECTION2_TOP4_ROWS`, `SECTION5_CASE3_ROWS`, `SECTION5_CASE5PLUS_ROWS`, `CONCLUDE_RR_SHARED_ROWS`, `CONCLUDE_RR_LEAVER_ROWS` | ✅ cierran |

### 7.2 Suizo

| Constante | Problema |
|---|---|
| `SWISS_SECTION1_BO13_ROWS` | 5 jugadores, 3 rondas: son 6 partidas (2 por ronda) pero la tabla suma 7 (14 partidas-jugador; con 3 byes deberían ser 12) |
| `SWISS_SECTION1_BO2_ROWS` | **4 jugadores no tienen bye** (activos pares), pero Male "tuvo un bye en la ronda 3". Además PG 6 ≠ PP 2 y PE suma 3 (impar): imposible |
| `SWISS_SECTION3_TOP4_ROWS` | 5 jugadores con 4 partidas cada uno y sin byes (4 rondas con 5 jugadores = 4 byes) |

Otros: `CONCLUDE_TOP4_SEEDED_ROWS` y `CONCLUDE_CUP_ROWS` muestran PJ = 6 pero solo 5 / 2 filas: se entienden como tabla parcial, conviene decirlo.

---

## 8. Observaciones fuera del reglamento que conviene decidir (código y docs)

No son pasajes del reglamento, pero afectan lo que se escriba:

1. **`p_truncated` sin cliente** (6.2-7): el camino "trunco por mínimo" en RR sin top existe en SQL y no se puede alcanzar desde la app.
2. **Cron del 25º día** (I-6): confirmar en producción si existe; si no, o se agenda o se quita del texto.
3. **Calidad de rivales con quien se fue** (`concluir-posiciones.md §2`, "decidido"): el doc dice que en RR las derrotas forzadas por irse no entran en la calidad de rivales de nadie. En código, `buildRoundRobinStandingInputs` cuenta como puntos de cada rival **todos** los cruces con ganador oficial, **walkovers incluidos**, y `qualityOfRivals` usa esos puntos. Solo Suizo implementa "récord real" (0186). ❓ confirmar si es una decisión pendiente de implementar.
4. **Desempate real con 5+ empatados por el 1° — CONFIRMADO por lectura del SQL (detalle y comparación entre modos en 11.3):** en un desempate jugado de verdad, los empatados que quedaron fuera del recorte a 4 cobran **por encima** del perdedor de la final (2° para ellos, 3° para el finalista); en un desempate concluido por siembra quedan **por debajo** de todos los que disputaron; y el podio en vivo ni los muestra. No ejecutado contra la base.
5. **Documentos desactualizados:** `docs/concluir-posiciones.md` es la fuente más fiel pero tiene la contradicción BO1/BO3 (I-3); `tiebreakLeaders.ts` aún habla de winrate; `docs/concluir-posiciones-informe-critico.md` quedó como histórico (varias de sus "[BLOQ]" ya se resolvieron en 0183-0188).
6. **Dos que se fueron y se enfrentaban:** doc = "perdido para ambos"; código = sin resolver. Equivalente para los ganados, pero distinto para `rr_has_pending`/estado. Decidir una versión.

---

## 9. Decisiones para tomar juntos

1. **Copas, desempate de la tabla del día (I-1):** ¿corregir el texto a "siembra de la llave → sorteo estable" (lo que hace el código) o cambiar el código a directo/calidad de rivales?
2. **"Me voy" (I-2, C-3):** ¿unificar RR y Suizo con el texto de Suizo (walkover puntual con mata-mata empezado, se puede revertir por el organizador) y renombrar la sección al nombre real del botón?
3. **Umbral de 3 (I-8):** ¿documentar `min(3, cruces)` y que solo vale en Liga sin top, o implementarlo también en Top 4/Suizo?
4. **Bye en Suizo BO1/BO3 (I-7):** ¿es un bug del código (debería exigir "sin bye previo") o se ajusta el texto?
5. **25 días (I-6):** ¿agendamos `conclude_stale_topcut_events` o quitamos la frase? ¿Un organizador debe poder revertir desde la app?
6. **Azar vs determinístico (I-4):** unificar el vocabulario ("orden fijo por sorteo estable").
7. **Calidad de rivales (I-5):** reescribir explicando "elige al mejor y vuelve al directo", o simplificar el criterio.
8. **Desempate del 4° con el 3° por hash (D-4):** ¿entra a la disputa (código actual, hay que decirlo) o queda afuera (texto actual, cambiar el código)?
9. **Copas:** confirmar la lista de la sección 6.1 como contenido a escribir, en este orden sugerido: (1) cómo avanza el evento con y sin grupos, (2) cómo se arman las llaves y los byes, (3) Copa principal y Consuelo (quién entra a cada una), (4) reparto de puntos, (5) "me voy" en Copas, (6) lo que ya existe sobre concluir (corregido).
10. **Comunes (6.4):** ¿una sección "Conceptos básicos" (BO1/BO2/BO3, walkover, abreviaturas, venganza) y otra "Puntos y ranking" compartidas por las tres pestañas, para no repetir?
11. **Ejemplos (7):** ¿rehacer las tablas imposibles con torneos reales mínimos (4-5 jugadores) que cierren?
12. **Dos que se fueron y se enfrentaban (8-6)** y **calidad de rivales con quien se fue (8-3):** decidir y reflejar.

---

## 10. Apéndice: pasajes que SÍ coinciden con el código (para no tocar)

Verificados ✅ y sin diferencias relevantes: orden de la tabla por conteo (RR), BO2 3/1/0, cruces del Top 4 (1v4/2v3) y de la Final/3°, los 6 esquemas de desempate de 1° y 4° (2/3/4/5+), BO1 en el 4° y BO1+BO3 en el 1°, concluir Liga sin top (siembra, 3° compartido con 4 empatados), semis sin formar = trunco, semis formadas sin jugar, final/3° sin jugar, una semi jugada y otra no, puntos suizos (3/1/0, bye 3 o 2), OMW/GW/OGW con piso de 33%, sin olímpico en Suizo, recálculo del Top 4 suizo ante una salida, Copa antes de semis = nadie suma, byes sin umbral en Copa, 3° asignado por tabla en Copa con semis sin jugar, Consuelo 3/1/1.


---

## 11. Verificación complementaria (segunda pasada, solo diagnóstico)

Todo lo de esta sección sale de **leer** código y migraciones; no se ejecutó nada contra la base ni la app. No se cambió código ni reglamento.

### 11.1 Bye en Suizo: por qué en BO1/BO3 alguien puede recibir un 2º bye y en BO2 no

**Diagnóstico: es un bug de arrastre, no una razón estructural.**

- `0032` (`generate_swiss_round`) dice en el comentario "asignar bye al peor del fondo que aún no haya recibido bye", pero el filtro es `not (p_round = any (ep.bye_rounds))`: "no tiene bye **en esta ronda**". Como la ronda se está generando, eso es siempre verdadero. `0033` y `0036` copiaron lo mismo.
- La versión BO2 (`0045`) heredó el error y se corrigió en `0046` y `0048` (FIX 2). El comentario de `0048` lo describe como un bug: "solo excluía si alguien ya tenía bye en la ronda ACTUAL (imposible antes de asignarlo)". El arreglo pasó a `array_length(bye_rounds) = 0`.
- Ese arreglo se aplicó **solo** a `generate_swiss_bo2_round`. `0094` y `0097` reescribieron ambas funciones y `0097` dice que cada una conserva "su propia selección de bye, sin cambios ahí". `generate_swiss_round` (BO1/BO3) nunca recibió el arreglo.
- Versión vigente BO1/BO3 (`0097`, líneas ~148-152): `and not (p_round = any (ep.bye_rounds)) order by swiss_points_of asc, coalesce(swiss_omw,0) asc limit 1`.
- Versión vigente BO2 (`0097`, ~234-238): `and coalesce(array_length(ep.bye_rounds,1),0) = 0` con el mismo orden.

**¿Es frecuente?** No siempre: el bye da +3 puntos y suele sacar al jugador del último lugar. Pero es posible. Ejemplo con 5 jugadores y 3 rondas: R1 bye a A (3 pts); R2 bye a C (el último con 0); tras R2, A, C, D y E pueden quedar todos con 3 pts. En R3 el bye va al de menor OMW entre ellos, y puede ser A o C, que ya tuvieron uno.

**Problema adicional (ambos formatos):** el orden `puntos asc, OMW asc, limit 1` no tiene un último desempate. En la ronda 1 (todos en 0) la elección del bye queda a criterio del motor de la base, no determinística.

**Si se previene igual que en BO2, ¿puede romper el emparejamiento?** Sí, en dos casos, ambos ya presentes hoy en BO2:

1. **Sin candidato.** Si la cantidad de activos es impar y todos los activos ya tuvieron un bye, `v_bye_participant_id` queda nulo, el pool queda impar y `swiss_find_valid_pairing` devuelve NULL (con 1 elemento retorna null). `generate_swiss_*_round` hace `raise exception 'No existe una combinación…'`. Dentro de `maybe_advance_swiss_round` la excepción se atrapa y se guarda en `draft_events.swiss_pairing_blocked_reason`. **La app no lee esa columna** (búsqueda en `app/src` sin resultados): el evento queda trabado sin aviso visible. Se llega a este estado solo con salidas ("me voy"): los byes ya dados a quienes se fueron siguen "gastados" pero ya no cuentan como candidatos. Es raro, pero posible.
2. **Bye elegido sin mirar si el resto se puede emparejar.** El bye se decide antes y sin backtracking. Al excluir a quien ya tuvo bye, el elegido sube en la tabla y deja un pool distinto. Con pocos jugadores y muchas rondas (casi todos los cruces ya jugados) puede no existir un emparejamiento sin repetidos aunque con otro bye sí existiría. Hoy el riesgo ya existe; el cambio lo desplaza, no lo crea.

**Qué implicaría arreglarlo:**

- **Mínimo:** en `generate_swiss_round`, cambiar el filtro por `coalesce(array_length(ep.bye_rounds,1),0) = 0`. Una línea en una migración nueva, con el cuerpo vigente de `0097`. Hereda los dos casos de arriba.
- **Recomendado:** una función auxiliar única para ambos formatos que elija el bye por (1) menor cantidad de byes, (2) menos puntos, (3) menor OMW, (4) un desempate fijo (p. ej. `user_id`), y que pruebe los candidatos en ese orden hasta que `swiss_find_valid_pairing` encuentre emparejamiento para el resto. Si nadie sin bye sirve, cae al de menos byes en vez de bloquear. Con eso, "todavía no tuvo uno" pasa a ser "el que menos tuvo" cuando ya no hay otra opción, y el reglamento debería decirlo así.
- **Costo:** `swiss_find_valid_pairing` es recursiva con backtracking; llamarla una vez por candidato multiplica el trabajo por ≤ N. Para los tamaños de evento de la app es aceptable, pero hay que probarlo con ~16-24 jugadores y varias rondas.
- **Datos:** no hace falta migrar nada. Los byes ya asignados quedan como están (`bye_rounds`) y no se recalculan. Eventos en curso verían el cambio desde la próxima ronda que se genere.
- **Tests:** ningún test de `supabase/tests` menciona `bye_rounds`. Hay que agregar casos: N impar con 3, 4 y 5 rondas; salida de jugadores; todos con bye.
- **Reglamento:** si se arregla el código, el texto actual pasa a ser cierto para los tres formatos (con la aclaración del caso extremo). Si no se arregla, hay que reescribir el texto para decir que en BO1/BO3 el bye es "para quien viene peor, aunque ya haya tenido uno".

### 11.2 Lo que estaba marcado ❓, ahora leído

**`update_pairing_official_result` (0096)** — trigger sobre `matches`. Solo cuenta partidas `match_type = 'draft'` completadas.
- BO1: la primera partida completada decide.
- BO3: gana quien llega a 2 victorias.
- BO2: 2-0 da ganador; 2 completadas con 1-1 marca `official_draw = true`.
- No mira el estado del evento: el bloqueo de resultados tras "concluido" está en otro lado (0183). Coincide con el reglamento (BO2 3/1/0).

**`knockout_advance` (0135)** — se dispara por cada partida `tiebreak` completada.
- La serie de un cruce se cuenta solo con partidas `tiebreak` de ese par. Un resultado previo entre los mismos jugadores (zona, interzonal o venganza) **no cuenta**.
- Gana quien llega a `topcut_wins_needed(evento, fase)`.
- El ganador pasa al slot siguiente (`feeds_slot_id`). Los perdedores de semi caen al slot del 3er puesto.
- Al resolverse la final de la **copa principal** (`group_origin = 'knockout_bracket'`) se corona al campeón del evento. La final de la Consuelo solo cierra su propio cuadro.
- El grupo se cierra cuando todos los slots no-bye tienen ganador. Después se intenta sortear la 2da oportunidad y se evalúa si terminaron ambas copas.
- Si el evento ya está `concluded`, no avanza nada: los cruces sin resolver quedan suspendidos.
- No hay desempates en la Copa: es eliminación directa. Confirma I-1: el texto de "criterios de desempate de la tabla de grupos" no corresponde a ninguna regla de las llaves.

**`knockout_materialize` (0134)** — crea la fila de la llave y el `pairing` (`stage = 'bracket'`) cuando los dos slots de un cruce ya tienen jugador.
- Si ya existía un pairing entre esos dos, lo reutiliza; si era de venganza, pasa a `bracket`.
- Si uno de los dos ya se fue, resuelve el cruce por walkover a favor del otro.
- Ordena de 16avos a final y repite hasta que no haya más cruces para materializar (resuelve walkovers encadenados).
- No mencionado en el reglamento: que las partidas de venganza previas no cuentan para la serie.

**`evaluate_tiebreak_group_after_match` (0139, vigente)** — ramas, en orden:
1. Copa y Grupos + Copa → `knockout_advance`.
2. Grupo `knockout_bracket` → ídem.
3. `group_type = 'round_robin'` (mecanismo viejo de "copa polémica"/"fragmentada"): rama heredada. `create_round_robin_tiebreak_group` solo se invoca desde migraciones de 0022 a 0028 (no hay llamadas en `app/src`). Probablemente inactiva para eventos nuevos; ❓ no confirmado si queda algún evento con ese grupo.
4. `group_type = 'bracket'` (semis + final + 3° del Top 4 de Liga o Suizo): al resolverse las dos semis crea final y 3er puesto. Si alguien se fue entre medio, aplica walkover (solo origen `round_robin_topcut` o `swiss_topcut`). Al resolverse la final: campeón y evento `completed`. Cierra el grupo cuando hay ≥4 filas y ninguna pendiente. El 3° puede quedar pendiente con el evento ya `completed`, coherente con el texto "evento abierto con el 3° pendiente".
5. `group_type = 'fourth_place'`:
   - **Desempate por el 1°** (`round_robin_first_place`): semis a 1 victoria, final a 2 (BO1 + BO3). Al resolver la final: campeón y evento `completed`.
   - **Desempate por el 4°** (`round_robin_fourth_place`): todo a una partida (BO1). Al resolver la final se arma el Top 4 con el top 3 + el ganador.
   - Si el rival que le tocaba se fue, el cruce se resuelve por walkover.

**Podio en vivo (`computePodium`, `podium.ts`)** — qué muestra cada modo:
- **Liga sin top:** sin campeón y con pendientes, solo muestra puestos "irremediables" (`podiumPendingMode`). Con campeón: `podiumRoundRobinChampionMode`. Con desempate por el 1° resuelto: `podiumFirstPlaceTiebreakResolvedMode` (2° perdedor de la final, 3° perdedor(es) de semi: único si había 3 empatados, compartido si había 4; con 2 empatados el 3° sale de la tabla). Mientras `final_pending` y sin grupo: podio vacío (`definingTiebreak`).
- **Liga + Top 4:** sin bracket creado → vacío. Con bracket en curso → vacío. Con campeón → `podiumBracketFinalMode`: 1° campeón, 2° perdedor de la final, 3° ganador del 3er puesto. `isFinal` solo si ya están el 2° y el 3°. Durante un desempate por el 4° → vacío.
- **Suizo + Top 4:** misma rama de bracket que Liga + Top 4 una vez que existe el grupo. **Sospecha por lectura (no probada):** antes de que exista el bracket, `computePodium` no tiene una guarda para Suizo como sí la tiene para Liga + Top 4 y Copa. Cae en `podiumPendingMode`/`podiumSettledMode`, que proyectan desde partidas ganadas (`buildPodiumPlayers` no usa `swiss_points`), no desde la tabla suiza. Hay que abrir un Suizo en fase regular y mirar si se muestra un podio provisorio con otro criterio.
- **Copa y Grupos + Copa:** sin grupo → vacío. Con la copa incompleta → `podiumCupPartialMode`: final resuelta da 1° y 2°; 3er puesto resuelto da 3°; nunca marca `isFinal`. Con campeón → `podiumBracketFinalMode`. Concluido → `podiumFromPositions` (lo congelado, 0183/0188; la Consuelo sale de las posiciones 1001-1003).
- Un evento **concluido** con Top 4, Suizo o Copa muestra siempre lo congelado en `event_concluded_positions`, no el cálculo en vivo.

Sigue ❓: el cuerpo completo de `v_event_final_positions_computed` (solo se leyó la parte de Liga sin top, 0185).

### 11.3 Cinco o más empatados: qué hace hoy el código en cada modo

Contexto común: la tabla ordena con la cascada `resolveTieGroup` (enfrentamiento directo → winrate de partidas, salvo BO2 → calidad de rivales → hash estable del `participantId`). `computeFinalStandingsWithTiebreakSplit(…, cutoffPosition)` arma el **grupo en disputa** del corte: los que igualan en puntos con quien está en el puesto de corte y están en esa posición o más abajo, **más** cualquiera de los que la cascada resolvió "arbitrariamente por hash" aunque haya quedado arriba del corte. `cutoffPosition = 0` es el 1° y `3` el 4°.

#### A) Liga sin top (todos contra todos)

- **Corte: el 1° (`cutoffPosition = 0`).** Grupo = todos los empatados con el líder.
- **Recorte:** `tied = cutoffTieGroup.slice(0, 4)`, es decir, los 4 primeros **según la cascada** (`roundRobinFirstPlaceTiebreak.ts:151`; `concludeRoundRobin.ts:58`). La RPC rechaza grupos de más de 4 (`create_round_robin_first_place_tiebreak_group`, 0075).
- **Desempate con esos 4:**
  - Semis 1v4 y 2v3, a **una partida (BO1)**.
  - Final entre los ganadores, a **2 victorias (BO3)**.
  - Con 2: una final BO3. Con 3: el mejor sembrado tiene bye; 2v3 en semi BO1; el ganador juega la final BO3 contra el 1°.
  - El ganador es **campeón**.
- **Los empatados 5° en adelante:** no juegan nada, no se les dice nada. Siguen con los mismos ganados que los 4.
- **Qué puesto cobran, jugado de verdad** (vista de 0185, `dispute_tier`):
  - Se ordena por ganados desc y después por `coalesce(dispute_tier, 0)` asc. Perdedor de la final = nivel 1; perdedor de semi = nivel 2; quien no disputó = nivel 0.
  - Quienes quedaron fuera de los 4 tienen nivel 0, así que quedan **por encima** del perdedor de la final.
  - Ejemplo con 6 empatados A-F (A campeón, final A-B, semis perdidas por C y D): E y F comparten el 2°, B es 3°, C y D quedan 4°. **El finalista cobra menos que dos que nunca jugaron el desempate.**
- **Qué puesto cobran, concluido por siembra** (`conclude_round_robin_by_seed`, `rr_seed_dispute_tier`, 0174): el orden es el contrario. Los que disputaron (con partidos simulados donde gana el mejor sembrado) van primero y los que no disputaron, después. B es 2°, C y D comparten el 3°, E y F quedan 4°.
- **Podio en vivo** (`podiumFirstPlaceTiebreakResolvedMode`): campeón 1°, perdedor de la final 2°, perdedores de semi 3°. E y F no aparecen en el podio. Coincide con el modo "por siembra", **no** con el "jugado de verdad".
- **Contradicción:** el mismo evento muestra un podio (B 2°) y paga puntos (E/F 2°, B 3°) distintos según cómo se cierre. Está en el SQL de 0185 contra el de 0174/0185 (`rr_seed_dispute_tier`). Confirmado por lectura, no ejecutado. Para qué sirve cada regla: el recorte a 4 existe para limitar la disputa a 2 semis y una final; la regla de niveles de 0185 existe para que el finalista cobre mejor que el semifinalista, pero no considera a quien quedó afuera del recorte.

#### B) Liga + Top 4

- **No hay desempate por el 1°.** Los empatados en la cima se ordenan **solo con la cascada**, que decide la siembra de las semis (1v4, 2v3). Con 5 o más empatados por el 1° no se juega nada extra: los 4 primeros de la cascada pasan, con ese orden como siembra.
- **Sí hay desempate por el 4° (corte `cutoffPosition = 3`).** Con el grupo ordenado por la cascada (`computeFourthPlaceTiebreakBracket`, `podium.ts:1191`):
  - 2 empatados: un BO1; el ganador es 4°.
  - 3: el mejor tiene bye; 2v3 BO1; el ganador juega BO1 contra el 1° del grupo.
  - 4: 1v4 y 2v3 BO1; los ganadores juegan BO1.
  - **5 o más: no se juega nada.** El primero de la cascada queda 4° directo y la RPC ni se llama (`roundRobinTop4Bracket.ts`).
  - El desempate por el 4° es para decidir un solo puesto de las semis; el recorte a 4 del 1° y el "se salta el desempate" del 4° son reglas distintas para el mismo número de empatados.
- **Diferencia de criterio entre 1° y 4° de la misma modalidad:** en la Liga sin top, con 5+ se **juega** entre los 4 mejores; en la Liga con Top 4, con 5+ por el 4° **no se juega**. Con 2-4 empatados, ambos juegan.
- **Sospecha por lectura (no probada):** el cliente exige `top3.length === 3`. `top3` son los de la tabla que no están en el grupo en disputa. Si el grupo incluye a alguien por encima del 4° puesto (porque la cascada lo ubicó por hash), `top3` queda con menos de 3 y la función devuelve `no_dispute` sin armar el bracket ni el desempate. Aplica tanto a 5+ como a 2-4. Habría que reproducirlo con un ciclo de empate por el 3° y 4° puesto.

#### C) Suizo + Top 4

- **Nunca hay desempate jugado.** Con cualquier cantidad de empatados, la tabla ordena por puntos → OMW → GW → OGW → `user_id` ascendente (`swissTop4Bracket.ts`; en SQL `0050/0093/0094`, `order by … ep.user_id asc`). Los 4 primeros arman el bracket (1v4, 2v3).
- El criterio final es el **`user_id`**, no el hash del `participantId` que usa la Liga. Es determinístico, pero se llama "hash" en algunos comentarios de código; el reglamento dice "determinístico", que es correcto.
- Con 5+ empatados en los puntos del 4° puesto, lo decide OMW/GW/OGW; si empatan todo, `user_id`.

#### D) Copa directa y Grupos + Copa

- **No hay desempate por el 1°:** es eliminación directa. Las posiciones salen de las llaves.
- **Donde sí hay empates:** al formar las llaves de Grupos + Copa. Se ordena por promedio de puntos → enfrentamiento directo entre los empatados → calidad de rivales por enfrentamiento → hash estable (`zones_cmp_tie`, 0139). Para los **wildcards** (los de posición q+1 de cada zona, comparados entre zonas) el mismo orden decide el corte. Si el corte lo decidió el hash, queda registrado en `draft_events.zones_cups_log → 'wildcards'` (`by_hash`).
- **Copa directa y Consuelo:** el cuadro se arma con orden aleatorio (`knockout_build_bracket`). Las posiciones al concluir con cruces sin jugar usan `_copa_rank`: puntos desc → siembra asc → hash md5 (0188).
- El orden dentro de cada zona (`zone_standings`, 0137) no se volvió a leer en esta pasada.

#### E) Resumen: ¿los modos se contradicen?

| Situación | Liga sin top | Liga + Top 4 | Suizo + Top 4 | Copa / Grupos + Copa |
|---|---|---|---|---|
| ≥5 empatados por el 1° | Juegan los 4 primeros de la cascada (BO1 semis, BO3 final); el resto no juega | No se juega; la cascada decide la siembra | No se juega; OMW/GW/OGW/`user_id` | No aplica |
| ≥5 empatados por el 4° | No aplica | No se juega; el 1° de la cascada toma el 4° | No se juega; mismo orden | No aplica |
| 2-4 empatados por el 1° | Se juega | No se juega | No se juega | No aplica |
| 2-4 empatados por el 4° | No aplica | Se juega (todo BO1) | No se juega | No aplica |
| Qué cobran los que no jugaron y estaban empatados con el campeón | Jugado: por encima del finalista; siembra: por debajo; en vivo: sin podio | Fuera del Top 4 | Fuera del Top 4 | No aplica |

Contradicciones concretas:
1. **Mismo caso, distinto tratamiento:** "N empatados por el puesto de corte" se juega en Liga sin top (hasta 4), se juega en el 4° de Liga + Top 4 (hasta 4) y no se juega nunca en Suizo.
2. **5+ en Liga sin top vs 5+ en Liga + Top 4:** en la primera se recorta a 4 y se juega; en la segunda no se juega. Para el 1° de Liga + Top 4 tampoco se juega nunca, a diferencia de Liga sin top.
3. **Podio vs puntos en Liga sin top con 5+:** el podio en vivo y el cierre por siembra ponen al finalista 2° y a los no disputantes por debajo; el cierre por desempate jugado los pone por encima. Es la inconsistencia más delicada de esta lista.
4. **Criterio final distinto:** Liga y Copa usan el hash del `participantId`; Suizo usa `user_id`. Ambos son fijos, pero no son el mismo orden.

### 11.4 Decisiones nuevas que salen de esta pasada (se suman a la sección 9)

13. **Bye en Suizo BO1/BO3:** ¿arreglar el código (mínimo de una línea, o la versión robusta con prueba de candidatos y "el que menos byes tuvo") o cambiar el texto? Mi lectura: es un bug, conviene arreglar el código en ambos formatos y dejar la regla escrita como está con la aclaración del caso extremo.
14. **5+ empatados por el 1° en Liga sin top:** definir qué cobran los que quedan fuera del recorte a 4 (¿por debajo de todos los que disputaron, como en la siembra y en el podio?). Hoy el desempate jugado los pone por encima del finalista.
15. **Criterio de 5+ en Liga + Top 4 por el 4°:** ¿se mantiene "el primero de la cascada, sin jugar", o se juega entre los 4 mejores como en el 1° de Liga sin top?
16. **Guarda del podio de Suizo antes del bracket:** probar en la app qué se ve; si sale un podio provisorio, decidir si se oculta como en Liga + Top 4.
17. **Aviso de ronda bloqueada en Suizo:** `swiss_pairing_blocked_reason` se guarda pero la app no lo muestra. Decidir si se muestra (y dónde) antes de endurecer la regla del bye.

### 11.5 Las dos sospechas, confirmadas (reemplaza lo que dice 11.2 y 11.3 como "sospecha")

Se corrieron con `node --experimental-strip-types` sobre el `podium.ts` real, con datos armados a mano. No se tocó código.

**(a) Podio de Suizo antes del bracket — CONFIRMADO, bug de baja frecuencia.**
- `computePodium` no tiene guarda para Suizo sin bracket (sí la tiene para Liga + Top 4 y Copa). Cae en el cálculo por partidas ganadas (`podiumPendingMode` / `podiumSettledMode`) y `buildPodiumPlayers` no usa `swiss_points`, OMW, GW ni OGW.
- Los cruces sin programar de las rondas que no se jugaron cuentan como pendientes. Por eso, en un Suizo normal el podio sale vacío. Escenario: 8 jugadores, 3 rondas jugadas, 16 cruces sin programar → podio vacío, sin problema.
- Solo se ve el podio provisorio cuando todos los cruces posibles se programaron: rondas = N−1 (4 jugadores/3 rondas, 6 jugadores/5 rondas). Escenario: 4 jugadores, 3 rondas completas, sin bracket → muestra 1° A, 2° B, 3° C con `isFinal = true`, antes de jugar las semis. Dura hasta que se crea el bracket.
- Arreglo si se decide: una guarda de una línea (Suizo sin grupo → podio vacío).

**(b) Liga + Top 4 con alguien por encima del 4° en el grupo empatado — CONFIRMADO, pero el fallo es otro y peor.**
- Escenario (8 jugadores, BO1): p1 gana todo, p2 gana todo menos contra p1, p3-p4-p5 en ciclo (p3 gana a p4, p4 a p5, p5 a p3) y cada uno gana a p6, p7 y p8 (4 victorias cada uno); p6, p7 y p8 en ciclo (1 victoria cada uno).
- La tabla ordena p1, p2, p3, p4, p5, p6… El grupo empatado en el corte es p3, p4, p5, porque el ciclo con calidad de rivales idéntica se resolvió por hash y quien quedó 3° entra al grupo.
- El cliente arma `top3` como "los de la tabla que no están en el grupo, los 3 primeros": **p1, p2 y p6**. El desempate se crea para el 4° puesto entre p3, p4 y p5.
- Resultado: **p6, con 1 victoria, queda en el Top 4 y dos de los tres con 4 victorias quedan afuera.** No es `no_dispute` como había supuesto. `no_dispute` solo ocurre si hay menos de 3 jugadores fuera del grupo (eventos muy chicos).
- Frecuencia: hace falta un ciclo con calidad de rivales exactamente igual y que cruce la frontera del 3° y el 4°. Rara, pero cuando pasa el resultado es injusto y no se nota en pantalla.
- Origen: la regla "al que la cascada ubicó por hash arriba del corte también se lo juega" (`computeFinalStandingsWithTiebreakSplit`) está pensada para disputar un solo puesto, pero ese jugador también ocupaba un lugar del Top 3. Es la decisión 8.
