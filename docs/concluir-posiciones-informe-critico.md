# Informe crítico: "dar por concluido" y reparto de posiciones (paso 1)

Segunda opinión **antes** de documentar o implementar. Marca todo lo raro, riesgoso o mejorable, incluso lo que contradice lo acordado. Excluye 2HG. Base: `docs/concluir-posiciones.md` (versión anterior, comportamiento actual), migraciones hasta la 0182 y el código del cliente. Nada se verificó contra la base real.

Convención: **[BLOQ]** = conviene decidirlo antes de implementar; **[RIESGO]** = problema probable, se puede mitigar; **[NOTA]** = menor o informativo.

## 0. Resumen ejecutivo (lo que más importa)

1. **[BLOQ] Hay que fijar qué es "empate" para compartir el podio.** La regla C dice "empatados en todo (cascada completa, sin hash)"; la D dice "2.º y 3.º se comparten entre los empatados en **winrate**; la cascada ordena la tabla pero no parte el podio". Son dos criterios distintos. Hoy RR sin top ya usa el de D (solo winrate) y los otros formatos usarían el de C. Lo documenté así, pero hay que confirmarlo (§1.1).
2. **[BLOQ] Nadie define qué pasa con quien casi no jugó (0 o pocos cruces resueltos).** Con "winrate sobre jugados" y sin umbral, **no jugar premia** y los que no jugaron nada comparten el 2.º con otros (§2.1, §2.2). Es el problema de justicia más grande.
3. **[BLOQ] "Me voy" + regla B crea un incentivo perverso:** al jugador le conviene **no** apretar "Me voy" y simplemente desaparecer (conserva su winrate sobre jugados, en lugar de que le cuenten los cruces como perdidos) (§2.3).
4. **[BLOQ] Estados intermedios sin regla** en el mata-mata: una semi jugada y otra no; una final a medio jugar (1-0 en un BO3); la Copa con semis jugadas (¿3.º huérfano o por cascada?); el evento ya `completed` con el 3.º pendiente (el botón de concluir no aparece) (§3).
5. **[RIESGO] Dos cálculos paralelos (TypeScript para la UI, SQL para los puntos).** Con reglas nuevas tan finas (cascada, ciclos, ambos criterios de empate) van a divergir. Recomiendo **congelar las posiciones al concluir** en una tabla y que `v_event_final_positions` lea de ahí (§4.1).
6. **[RIESGO] "Concluir" no es atómico en las Copas** (UPDATE desde el cliente) y no encontré que cargar resultados esté bloqueado en el servidor para un evento `concluded` (§4.2).
7. **[NOTA] La regla A casi no cambia el orden de la tabla mientras no haya cruces pendientes:** con la regla B (pendientes de quien se va = perdidos) todos terminan con los mismos "totales", y winrate ≡ victorias absolutas. La diferencia real aparece **solo al concluir con cruces sin resolver** (§1.3).

---

## 1. Definiciones que hay que cerrar (lógica)

### 1.1 Dos nociones de "empate" para compartir escalón
| Regla | Empate significa… |
|---|---|
| C (principio general) | misma cascada completa (winrate → directos → winrate de partidas → calidad de rival), **sin llegar a hash** |
| D (RR sin top, 2.º y 3.º) | **mismo winrate**, aunque la cascada los pueda separar ("no parte el podio") |
| E / F | "se rankean por la cascada… empatados comparten": se asume la de C |

Consecuencias de mezclarlas:
- En RR sin top, dos jugadores con el mismo winrate donde uno le ganó al otro **comparten** el 2.º (D). En el top 4 sin jugar, esos mismos dos quedarían **separados** (C): 2.º y 3.º.
- Para el **1.º** el criterio de D es el que hoy dispara el desempate real (mismo nº de victorias, aunque la cascada ya los ordene). Consistente, pero es la excepción, no la regla.
- **Propuesta:** dejar escrito en una sola línea: *"RR sin top: comparten por winrate; el resto de los formatos: comparten por cascada completa"*, o unificar a un criterio. Lo documenté como está pedido y lo marco como pendiente.

### 1.2 Posiciones compartidas: ¿denso o competición (1-2-2-4)?
Hoy es **denso** (`dense_rank`, intencional por 0128): si dos comparten el 2.º, el siguiente cobra el **3.º**. En E con 4 rankeados, dos empatados en 2.º dejan a un tercero que **cobra el 3.º** y no hay 4.º. Si el denso no es lo querido, "1-2-2-4" hace que ese último no cobre. Se mantiene el denso (es el comportamiento vigente) pero **hay que confirmarlo**: infla los puntos repartidos (dos 2.º + un 3.º suma más que 1-2-3).

### 1.3 La regla A cambia menos de lo que parece
- Con la regla B los cruces pendientes de quien se va ya son derrotas suyas (hoy ya se insertan como walkover) y victorias del rival → en un RR completo todos tienen el mismo total y **winrate ≡ victorias**.
- Lo que cambia de verdad: **(a)** el orden al concluir con cruces sin resolver (hoy el campeón sale por victorias absolutas y el 2.º/3.º por winrate: se contradicen, ver 7.1 del doc anterior); **(b)** los jugadores que se fueron **entran a la tabla** (hoy se filtran por `left_event_at`).
- **BO2:** "winrate" tiene que definirse como `puntos / (3 × enfrentamientos totales)`. Hoy el 2.º/3.º usa puntos crudos. Con totales distintos, puntos crudos y winrate dan órdenes distintos. Lo documenté así.

### 1.4 Rondas suizas: cambiar el criterio primario choca con el diseño del bye
Pedido: ordenar las rondas suizas por winrate. Hoy es `swiss_points` (3/1/0, bye = 3 en BO1/BO3 y 2 en BO2) → OMW → GW → OGW → `user_id`, **sin directos a propósito** (el reglamento lo justifica con las reglas oficiales de Magic).
- Si el bye cuenta como enfrentamiento **ganado** (BO1/BO3) y como 2/3 en BO2, `winrate = puntos / (3 × rondas)` y es **equivalente** a los puntos mientras todos tengan las mismas rondas. Lo documenté así: el orden no cambia en el caso normal.
- Si el bye **no** cuenta como enfrentamiento, Juli (1-1 + bye) queda en 50 % y Fede (2-1) en 67 %: contradice el reglamento actual ("6 y 6 puntos").
- **Quien se va en Suiza:** no existen cruces futuros (se emparejan por ronda), así que "cruces sin jugar = perdidos" requiere decidir contra qué se cuentan: documenté **rondas restantes hasta el total = derrotas** (asimétrico: sin victoria correspondiente para nadie).
- **OMW de los rivales de quien se fue:** si la tabla le cuenta derrotas inventadas, su OMW cae y **castiga a quienes ya le habían ganado**. En Magic, el que se retira conserva el récord que tenía al irse para OMW. Recomiendo que el OMW/OGW use su récord **real al irse**, no el inflado de la regla B.
- El criterio de "calidad de rival" del RR tiene el mismo problema (suma de puntos de los rivales vencidos): conviene usar el récord real del que se fue.

### 1.5 Quien se fue: ¿puede entrar al mata-mata o cobrar?
- Hoy: queda **fuera del top 4** (y su lugar lo ocupa el siguiente). La regla B lo mete en la tabla del evento. No dice si puede clasificar.
- Si puede: en un evento chico, el que se fue (winrate bajo pero entre los 4) llega a semis y **regala un walkover** al rival. Peor: desplaza a un jugador que sigue.
- **Recomendación:** figura en la tabla (B), **no clasifica al mata-mata** (como hoy) y **no cobra puesto** si se fue antes de que se arme el cuadro. Documenté: *figura en la tabla; sigue excluido de la clasificación al mata-mata*. Pendiente de confirmar si puede cobrar en RR sin top (en un evento de 3 con 2 que se van, el que se fue puede terminar 3.º cobrando puntos por irse).
- **Dos que se van y se enfrentaban entre sí:** hoy ese cruce queda sin ganador. La regla B no dice qué hacer ("perdido para él / ganado para el rival" no aplica). Propuesta: **cuenta como perdido para ambos**, o no cuenta. Hay que elegir.

---

## 2. Justicia / equidad / explotación

### 2.1 No jugar sale más barato que jugar (winrate sobre jugados)
- RR sin top: A 3-0 con 3 cruces sin jugar (100 %) supera a B 5-1 (83 %) y a C 6-0 de otro lado. Sin umbral, el jugador con mejor racha se **conviene** frenar y esperar el concluir (≥ 7 días después del evento).
- El campeón automático (`compute_event_champion`) **sí** tiene umbral: `ceil(2·(N-1)/3)` cruces jugados. `concludeRoundRobin` no. La regla A/B tampoco lo define.
- **Recomendación:** **umbral de elegibilidad al podio** (misma fórmula que el campeón automático): para puntuar, mínimo de enfrentamientos resueltos (contando derrotas por irse). Debajo del umbral: no entra al podio (pero sí a la tabla). Y **mínimo del evento:** si los cruces resueltos son menos de cierto porcentaje, trunco (el equivalente a la regla E "semis sin formar").

### 2.2 Con muy pocos cruces jugados, la mayoría "empata"
- 10 jugadores, se jugó **1** cruce: A 1-0. El resto: B 0-1 (0 %) y 8 jugadores 0/0 (se toma 0 %). **9 jugadores comparten el 2.º y cobran puntos de 2.º** sin haber jugado.
- Con regla C ("empatados en todo comparten") se agrava: ya no hay hash que los separe.
- **Recomendación:** 0 enfrentamientos resueltos ⇒ nunca puntúa; y el umbral de §2.1.

### 2.3 "Me voy" vs "desaparecer" (incentivos)
| Conducta | Su winrate | Resultado |
|---|---|---|
| Apretar "Me voy" tras ganar 3 de 3 con 2 pendientes | 3/5 = 60 % | cuenta las derrotas |
| No apretar nada y no jugar más | 3/3 = 100 % | **mejor** |
Quien se va "bien" queda peor que quien desaparece. Efecto: la gente **evita avisar**, el organizador espera 7 días, y recién concluye. Con umbral (§2.1) el que desapareció pierde la ventaja; sin umbral conviene desaparecer.
- **Mitigación extra:** que el organizador pueda **marcarlo como "ido"** al concluir (aplicarle B a los que tienen cruces pendientes de más de X). O que al concluir, **todo cruce sin resolver de un jugador con ≥ 1 cruce sin jugar y sin actividad** se trate como el "Me voy".

### 2.4 Quien se va temprano le regala victorias a algunos y no a otros
Los que **todavía no** habían jugado contra él reciben una victoria gratis (walkover); los que **ya** lo habían enfrentado tienen su resultado real (pueden haber perdido). Es un sesgo que ya existe hoy; con B queda más visible en la tabla. No tiene arreglo sin descartar sus resultados (alternativa: borrar a quien se fue de la tabla, que es lo que el reglamento decía antes). **Está bien documentarlo**, pero es una decisión de diseño.

### 2.5 Final sin jugar → 1.º al mejor posicionado (regla E)
- Premia **frenar**: el finalista mejor sembrado se beneficia de que no se juegue. El de abajo es el que presiona. Con "concluir" habilitado a los 7 días, el favorito puede esperar.
- **Serie a medio jugar** (BO3 1-0 para el peor sembrado): según la regla, "sin jugar" → gana el mejor sembrado aunque vaya perdiendo. Parece injusto. **Propuesta:** una serie con un ganador parcial **no** se trata como sin jugar si hay un líder (o se toma el marcador). Hay que decidirlo.
- **Misma lógica en el 3.er puesto (huérfano):** ni favorece ni premia al favorito, pero permite **perjudicar a propósito**: el que cree que va a perder el partido por el 3.º no lo juega y el otro se queda sin puntos. Es el costo de "huérfano". Es neutral para quien se queda, aceptable.

### 2.6 La copa sin grupos o con cuartos sin jugar (regla F)
- **Byes:** con 5 a 7 clasificados algunos entran **directo a semis sin jugar nada**. Si se concluye antes de empezar, la regla F ("1 a 4 jugadores ya en semis") **posiciona a los de bye** por sus stats del día sin que haya pasado nada en la llave. Lo opuesto a "antes de que se formen semis → nadie suma". **Hay que decidir** si "ya en semis" cuenta a quien llegó por bye o solo a quien **ganó** un cruce de la llave.
- **Copa sin grupos (`knockout`):** "winrate del evento" son solo los cruces de la copa. Con cuartos, los ganadores tienen todos 1-0 = 100 %: **empate total** entre quienes están en semis y el 1.º se resuelve por **hash**. Con "empatados comparten" y 1.º único, el 1.º es un sorteo (de la lista de ganadores de cuartos). Conviene que, en copa sin grupos, los desempates usen la **siembra** de la llave.
- **El que gana su cuarto antes de que el organizador concluya cobra 1.º** sin jugar semis: "ya ganó" no implica que sea el mejor. Es un riesgo de **timing** (el organizador elige cuándo concluir). Aceptable si queda claro, pero el punto es conocido.
- **Copa Consuelo:** la regla dice que antes de semis tampoco suma. Después de formadas las semis **no dice** nada de la Consuelo (hoy suma lo ya resuelto: 3/1/1 fijos). Documenté: *la Consuelo suma lo que ya se resolvió, solo si hay semis formadas en la copa principal*. A confirmar.
- **Copa con grupos asimétricos:** el winrate del día mezcla grupos y copa; un jugador con byes tiene un denominador distinto. Es consistente con la regla A pero favorece a quienes **jugaron menos** (los de bye acumulan menos cruces en riesgo). Otra razón para el umbral.

### 2.7 La F y la E son asimétricas en el 3.º
E (top 4): 3.º huérfano si no se jugó el partido por el 3.º. F (copa): 3.º por cascada. Es coherente con lo que pediste, pero **tres jugadores en semis de una copa** (quedan 3 entre 1.º, 2.º y 3.º) sin ninguna serie jugada, y con un 4.º que cobra **menos** que en top 4. Confirmar que es lo querido: los perdedores de semi de top 4 pueden no cobrar y en la copa sí.

---

## 3. Estados que quedan sin regla (caminos que pueden trabarse)

| # | Situación | Qué pasa con las reglas acordadas | Propuesta |
|---|---|---|---|
| 3.1 | **Top 4 / copa: una semi jugada y la otra no** | La E dice "semis jugadas" o "sin jugar", no mixto. Rankear a los 4 por cascada puede poner al **perdedor de la semi jugada** por encima de quien ganó | El ganador de una semi jugada **siempre** queda por encima de su rival; el resto por cascada |
| 3.2 | **Serie a medio jugar** (ver 2.5) | indefinido | Una serie sin ganador cerrado se trata como no jugada, **salvo** decisión contraria |
| 3.3 | **Evento `completed` con 3.º pendiente** (top 4 / Suizo: la final se resolvió y el 3.º no) | El botón concluir solo existe con `playing`. El 3.º queda **pagable para siempre** (se paga al jugarse). La E dice "3.º huérfano" al concluir | Permitir concluir también desde `completed`, o pasar a `concluded` automáticamente tras N días |
| 3.4 | **Concluir un top 4 con un desempate real por el 4.º en curso** | Cuenta como "semis sin formar" → trunco | OK, pero conviene avisarlo en la confirmación |
| 3.5 | **Evento top 4 con menos de 4 activos** | No se puede armar el cuadro → trunco | OK (hoy queda `playing` indefinido, ahora tendrá salida) |
| 3.6 | **Concluir con todo jugado** (por si el organizador toca el botón sin necesidad) | RR sin top: el RPC debe ser idempotente | Idempotente / sin efectos |
| 3.7 | **El 1.º único por hash (E/F)** | `arbitrary` visible en la UI | Etiquetarlo en pantalla ("definido por sorteo estable") |
| 3.8 | **Concluir dos veces / en paralelo** | RPC de RR hace UPDATE sin `for update`; la Copa es UPDATE del cliente | `for update` y chequeo de `status='playing'` en todos los RPCs |
| 3.9 | **Resultado cargado después de concluir** | No encontré un bloqueo del lado del servidor en la carga de resultados (a verificar en `update_pairing_official_result`) | Rechazar en el servidor cualquier carga si el evento está `concluded` |

---

## 4. Riesgos de implementación

### 4.1 Doble implementación (cliente / SQL)
- Los puntos salen de **vistas SQL** (`v_event_final_positions`); el podio de la pantalla sale de **TypeScript** (`podium.ts`). La cascada con ciclos (`resolveTieGroup`) es compleja y vive en TS.
- Las reglas nuevas (dos nociones de empate, escalón denso, anclar al ganador de una semi, byes) multiplican los casos y **van a divergir** si se escriben dos veces (ya divergieron: puntos 7.1–7.4 del doc anterior).
- **Recomendación fuerte:** el RPC de concluir recibe **las posiciones ya calculadas** (como `conclude_round_robin_by_seed` recibe la siembra), las **valida en el servidor** (que sean una asignación consistente de participantes del evento, 1.º único, etc.), y las **persiste** en una tabla `event_concluded_positions(event_id, participant_id, position, reason)`. `v_event_final_positions` lee de ahí cuando el evento está `concluded`. Ventajas: **una sola fuente de verdad**, las posiciones **no se mueven** si después se carga un resultado, y la UI muestra lo que se pagó.
- Riesgo de seguridad de ese diseño: el cliente podría mandar posiciones arbitrarias (un organizador malintencionado). Mitigación: validar rol (ya existe `canManageEvent`) y que el RPC chequee **consistencia mínima** (que los puestos respeten los resultados ya cerrados del bracket). Reimplementar la cascada completa en SQL **no** se recomienda.

### 4.2 "Concluir" de las Copas
- Es un `UPDATE` del cliente (`concludeCopa`), sin función ni chequeo del estado actual. Dos organizadores o un doble toque pueden pisarse; y otro jugador puede cargar un resultado en medio.
- Convertirlo en RPC (`conclude_cup_event`) con `select ... for update` sobre `draft_events`, verificar `status='playing'`, calcular/validar posiciones y persistir.

### 4.3 La liberación temprana del top 4 (`evaluatePendingRelease`)
- Enumera hasta 20.000 combinaciones con puntos absolutos. Con la regla A (winrate) y la regla B (leavers incluidos) la enumeración cambia de dominio. Cuando todos los cruces de quien se va ya son derrotas suyas, los totales son iguales y **el resultado es idéntico**. Aun así hay que **volver a correr los tests** de ese módulo antes de tocarlo: es el punto más frágil.

### 4.4 Dos botones nuevos y el umbral de 7 días
- Hoy "concluir" exige ≥ 7 días desde `scheduled_for`. Para top 4 y Suizo (que pueden durar más) ese mismo umbral puede **bloquear** al organizador de un evento que se trabó antes. No es nuevo, pero ahora abarca más formatos: confirmar que 7 días está bien.

### 4.5 Código muerto
`concludeEvent` (legacy, líneas ~939-1117) usa un umbral y un orden distintos. Con el botón nuevo para top 4 / Suizo puede **reactivarse sin querer**. Recomiendo borrarlo en la fase 1.

### 4.6 Otros
- **`champion_decided_by`:** las rutas "líder único" y "campeón ya definido" no lo setean; la de siembra deja `'tiebreak'`. Con posiciones persistidas conviene setear un valor explícito (`'conclude'`).
- **`player_count`** incluye a quienes se fueron: con B, los que se fueron cuentan igual (coherente).
- **Simulados (`is_simulated`)** deben seguir fuera de estadísticas, analytics y logros (0174). Ningún cambio nuevo debería inventar resultados: la E/F **no simulan**, solo asignan posiciones.

---

## 5. Simulación mental de las reglas nuevas (casos límite)

| Caso | RR sin top | RR + top 4 | Suizo | Copa |
|---|---|---|---|---|
| Evento sin ningún cruce resuelto | error "sin datos" (hoy y propuesto) | trunco | trunco | nadie suma |
| 1 cruce resuelto de 10 jugadores | **9 comparten el 2.º** (sin umbral) | trunco | trunco | nadie suma |
| 2 se fueron y se enfrentaban entre sí | cruce sin ganador (decidir) | ídem | n/a | queda pendiente |
| Líder 3-0 y 3 pendientes vs 5-1 | líder 100 % **gana el 1.º sin jugar** (sin umbral) | trunco hasta armar cuadro | n/a | n/a |
| 3 empatados en 2.º (mismo winrate) | los 3 cobran 2.º; siguiente cobra 3.º | solo si hay 4 rankeados | idem | idem |
| Final sin jugar, serie 1-0 el peor sembrado | n/a | gana el mejor sembrado | idem | idem (a decidir) |
| 1.º por empate total sin partidas | hash (raro) | hash (raro) | hash (por `user_id`) | hash (raro, ver copa sin grupos) |
| Cuadro con byes concluido antes de jugar | n/a | n/a | n/a | los de bye quedan "en semis" (decidir) |

---

## 6. Lista de decisiones que necesito de vos

1. ¿Documento ambos criterios de "empate" (RR sin top por winrate; el resto por cascada) o unificamos? (§1.1)
2. ¿Escalón denso (1-2-2-3) o competición (1-2-2-4)? (§1.2)
3. ¿Umbral mínimo de enfrentamientos resueltos para poder puntuar y mínimo del evento? Propongo el del campeón automático. (§2.1–2.3)
4. ¿Quien se fue puede clasificar al mata-mata o cobrar? Propongo que figure en la tabla, no clasifique ni cobre si se fue antes del cuadro. (§1.5)
5. Cruce entre dos que se fueron: ¿perdido para ambos o no cuenta? (§1.5)
6. Suiza: ¿el bye cuenta como enfrentamiento ganado en el winrate? ¿OMW usa el récord real al irse? (§1.4)
7. Semi jugada + semi sin jugar: ¿el ganador de la semi jugada queda por encima de su rival? (§3.1)
8. Serie a medio jugar: ¿cuenta como sin jugar o se respeta al líder? (§2.5)
9. Evento `completed` con 3.º pendiente: ¿se puede concluir desde `completed`? (§3.3)
10. Copa: ¿"en semis" incluye a quien llegó por bye? ¿La Consuelo suma lo resuelto una vez formadas las semis? ¿3.º huérfano o por cascada cuando las semis ya se jugaron? (§2.6, §2.7)
11. ¿Congelar posiciones al concluir (tabla persistida) como propongo? (§4.1)
