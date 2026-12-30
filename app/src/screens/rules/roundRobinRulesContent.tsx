import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Card from '../../components/Card';
import RuleStandingsTable from './RuleStandingsTable';
import RuleBracketCard from './RuleBracketCard';
import RuleMatchupSection from './RuleMatchupSection';
import RuleTieCascadeSteps from './RuleTieCascadeSteps';
import RuleOutcomeTable from './RuleOutcomeTable';
import { useRulesStyles } from './rulesStyles';
import {
  SECTION1_BO1_ROWS,
  SECTION1_BO3_ROWS,
  SECTION1_POINTS_ROWS,
  SECTION2_TOP4_ROWS,
  SECTION2_BRACKET_ROUNDS,
  SECTION2_SEMIS_MATCHUPS,
  SECTION2_FINAL_MATCHUPS,
  SECTION5_CASE2_ROWS,
  SECTION5_CASE2_BRACKET,
  SECTION5_CASE3_ROWS,
  SECTION5_CASE3_BRACKET,
  SECTION5_CASE4_ROWS,
  SECTION5_CASE4_BRACKET,
  SECTION5_CASE5PLUS_ROWS,
  SECTION5_CASE5PLUS_BRACKET,
  SECTION6_CASE2_ROWS,
  SECTION6_CASE2_BRACKET,
  SECTION6_CASE3_ROWS,
  SECTION6_CASE3_BRACKET,
  SECTION6_CASE4_ROWS,
  SECTION6_CASE4_BRACKET,
  SECTION6_CASE5PLUS_ROWS,
  SECTION6_CASE5PLUS_BRACKET,
  SECTION6_THIRD_PLACE_TIE_ROWS,
  CONCLUDE_RR_SHARED_ROWS,
  CONCLUDE_RR_LEAVER_ROWS,
  CONCLUDE_TOP4_SEEDED_ROWS,
  CONCLUDE_TOP4_SEMIS_PLAYED_BRACKET,
} from './mockData';
import { useThemedStyles } from '../../theme';
import type { ThemeColors } from '../../theme';

function SituationTable() {
  const styles = useThemedStyles(createStyles);
  const rows: [string, string][] = [
    ['Liga', 'Empate en el 1er puesto'],
    ['Liga + Top 4', 'Empate en el 4to puesto'],
  ];
  return (
    <View style={styles.situationTable}>
      <View style={styles.situationRow}>
        <Text style={[styles.situationCell, styles.situationHeaderTxt]}>Formato</Text>
        <Text style={[styles.situationCell, styles.situationHeaderTxt]}>Situación</Text>
      </View>
      {rows.map(([format, situation]) => (
        <View key={format} style={[styles.situationRow, styles.situationRowBody]}>
          <Text style={styles.situationCell}>{format}</Text>
          <Text style={styles.situationCell}>{situation}</Text>
        </View>
      ))}
    </View>
  );
}

export default function RoundRobinRulesContent() {
  const styles = useThemedStyles(createStyles);
  const rs = useRulesStyles();
  return (
    <View>
      {/* Sección 1 */}
      <Text style={rs.h2}>1. Cómo se forma la tabla</Text>
      <Text style={rs.paragraph}>
        La tabla se ordena por el número de enfrentamientos ganados (el conteo, no el porcentaje): en un todos
        contra todos todos juegan la misma cantidad, así que quien ganó más va arriba. Quienes ganaron lo mismo
        están empatados y se ordenan con los criterios de la sección 3.
      </Text>

      <Text style={rs.h3}>BO1</Text>
      <Text style={rs.paragraph}>En BO1, se ordena por partidos ganados.</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION1_BO1_ROWS} />
      </Card>

      <Text style={rs.h3}>BO3</Text>
      <Text style={rs.paragraph}>En BO3, se ordena por enfrentamientos ganados.</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION1_BO3_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>

      <Text style={rs.h3}>BO2</Text>
      <Text style={rs.paragraph}>En BO2, cada enfrentamiento vale 3 puntos si se gana, 1 si se empata y 0 si se pierde. Se ordena por
        el número de puntos.
      </Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="points" rows={SECTION1_POINTS_ROWS} />
      </Card>

      <View style={rs.sectionDivider} />

      {/* Sección 2 */}
      <Text style={rs.h2}>2. Cómo se corona campeón</Text>
      <Text style={rs.h3}>Sin fase mata-mata</Text>
      <Text style={rs.paragraph}>
        El campeón es quien termina en el 1er puesto de la tabla al completarse todos los cruces, o antes si
        matemáticamente ya no hay forma de que otro jugador lo alcance.
      </Text>

      <Text style={rs.h3}>Con fase mata-mata (Top 4)</Text>
      <Text style={rs.paragraph}>
        Al terminar la fase liga, los 4 mejores pasan a semifinales. Se cruzan 1° contra 4° y 2° contra 3°.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — tabla final de la fase liga</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION2_TOP4_ROWS} />
      </Card>
      <Text style={rs.exampleLabel}>Ejemplo — bracket armado</Text>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION2_BRACKET_ROUNDS} />
      </Card>
      <Text style={rs.paragraph}>Así se vería la sección "Fase mata-mata" en la pantalla de Enfrentamientos:</Text>
      <RuleMatchupSection title="Fase mata-mata" matchups={SECTION2_SEMIS_MATCHUPS} />
      <Text style={[rs.paragraph, styles.spacedTop]}>
        Una vez jugadas las semis, la sección se completa con la Final y el 3er/4to puesto, cruzando a los
        ganadores y perdedores de cada semi entre sí:
      </Text>
      <RuleMatchupSection title="Fase mata-mata" matchups={SECTION2_FINAL_MATCHUPS} />

      <View style={rs.sectionDivider} />

      {/* Sección 3 */}
      <Text style={rs.h2}>3. Orden en caso de compartir posición en la tabla</Text>
      <Text style={rs.paragraph}>
        Aplica a cualquier posición de la tabla, excepto donde hay un desempate real (ver siguiente sección).
        Cuando dos o más jugadores comparten puntaje, se ordenan según los siguientes criterios, en orden de
        prioridad:
      </Text>
      <RuleTieCascadeSteps
        steps={[
          {
            title: 'Desempate olímpico',
            description: 'Gana quien le ganó al otro durante la fase de liga.',
            examples: [
              'Ana y Bruno terminan con los mismos puntos totales. Si en su cruce directo ganó Ana, Ana queda arriba.',
              'Bruno, Ana y Javier tienen la misma cantidad de puntos. Bruno le ganó a Ana y a Javier, y Javier le ganó a Ana. Entonces queda primero Bruno, luego Javier, luego Ana, dentro de la posición que comparten.',
            ],
          },
          {
            title: 'Winrate de partidas individuales (solo BO3)',
            description:
              'Si el desempate olímpico no alcanza para separar a todo el grupo (los tres se ganaron entre sí en un ciclo, sin que nadie sume más que el resto), se mira el winrate de partidas individuales de cada uno, no de enfrentamientos. Este criterio solo existe en formato BO3.',
            examples: [
              'Bruno, Ana y Javier comparten posición. Bruno le ganó a Ana, Ana a Javier, y Javier a Bruno (ciclo perfecto): el desempate olímpico no separa a nadie. Bruno tiene el mejor winrate de partidas individuales, así que queda primero. Ana y Javier, que tienen el mismo winrate entre sí, siguen empatados: pasan al siguiente criterio para definir su orden.',
            ],
          },
          {
            title: 'Calidad de rivales',
            description:
              'Se suman los puntos totales de los rivales a los que cada uno le ganó (en BO2 solo cuentan los rivales vencidos, no los empatados), sin contar a los que forman parte del propio grupo empatado. Gana el que suma más. Con 3 o más empatados esto elige solo al mejor: con los que quedan se vuelve a aplicar el desempate olímpico entre ellos (y, si hace falta, los criterios siguientes). Se usa el récord real: un cruce que se resolvió solo porque el rival se fue (walkover) no cuenta como rival vencido, y las victorias por walkover de un rival no se suman a sus puntos.',
            examples: [
              'Ana, Bruno y Carla comparten posición en un ciclo perfecto, con el mismo winrate individual entre los tres (o sin ser BO3). Se pasa a calidad de rivales: Ana le ganó a alguien que sumó 4 victorias, Bruno solo a alguien que sumó 1 y Carla a alguien con 2: Ana queda primera. Después se vuelve al desempate olímpico entre Bruno y Carla: si Carla le ganó a Bruno, queda segunda.',
              'En BO2, Ana y Pedro empataron su cruce directo y terminaron con la misma cantidad de puntos en la tabla: como el resultado directo fue un empate, se pasa directo a la calidad de rivales de cada uno.',
              'Si un rival de Ana se fue y ella le ganó por walkover, ese cruce no suma como rival vencido. Y si alguien al que Ana le ganó consiguió una de sus victorias porque otro jugador se fue, esa victoria tampoco se cuenta en sus puntos.',
            ],
          },
          {
            title: 'Orden fijo',
            description:
              'Si ni siquiera los criterios anteriores rompen el empate, se aplica un orden fijo (un sorteo estable a partir del identificador de cada jugador). No es un azar que cambie cada vez: entre los mismos empatados siempre da el mismo resultado. Así la tabla siempre queda con un orden único.',
          },
        ]}
      />

      <View style={rs.sectionDivider} />

      {/* Sección 4 */}
      <Text style={rs.h2}>4. ¿Cuándo ocurre un desempate real?</Text>
      <Text style={rs.paragraph}>
        Las reglas de la sección anterior alcanzan para ordenar la tabla en casi todos los casos. Solo hace
        falta jugar un desempate real cuando el empate cae justo sobre la frontera que define un puesto
        importante:
      </Text>
      <Text style={rs.paragraph}>
        No hace falta esperar a que se jueguen todos los enfrentamientos: si ningún resultado de los que faltan
        puede cambiar quiénes clasifican ni quiénes quedan empatados, el desempate (o el top 4) se habilita
        igual. Los enfrentamientos pendientes siguen siendo oficiales y se pueden jugar después. Si
        con eso ya se define el campeón, el evento sigue en juego hasta que se jueguen o se dé por concluido, pero
        ya suma puntos para la temporada y el Ranking Global según las posiciones de ese momento, que se actualizan con cada
        enfrentamiento que se juegue.
      </Text>
      <SituationTable />
      <Text style={rs.paragraph}>
        Sin top, "Dar por concluido" usa el mismo criterio que la tabla (el de la sección 3): el campeón es el
        primero de la tabla y ya no puede quedar trabado por un empate. Si hay empate en el 1er puesto, las
        posiciones y las copas se reparten igual que si se jugara el desempate completo y en cada cruce ganara el
        mejor ubicado: el 1° es campeón, el 2° queda segundo y, si eran 4, el 3° y el 4° comparten el tercer
        puesto. Con 5 o más empatados por el 1°, el campeón es el primero de la cascada de la sección 3 y todos los demás empatados comparten el 2° puesto.
      </Text>

      <View style={rs.sectionDivider} />

      {/* Sección 5 */}
      <Text style={rs.h2}>5. Desempate real por el 1er puesto (solo Liga sin top)</Text>
      <Text style={rs.paragraph}>
        En caso de desempate por el primer lugar, se define en un BO3. Si el empate fuera entre 3 o más
        personas, hay semifinales BO1 y una final BO3.
      </Text>

      <Text style={rs.h3}>2 empatados</Text>
      <Text style={rs.paragraph}>Un solo BO3 define quién es el campeón.</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION5_CASE2_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION5_CASE2_BRACKET} />
      </Card>

      <Text style={rs.h3}>3 empatados</Text>
      <Text style={rs.paragraph}>
        Semifinal BO1 entre los 2 peor posicionados; el ganador juega la final BO3 contra el otro.
      </Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION5_CASE3_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION5_CASE3_BRACKET} />
      </Card>

      <Text style={rs.h3}>4 empatados</Text>
      <Text style={rs.paragraph}>Semifinales BO1 cruzadas por su orden interno; los ganadores juegan la final BO3.</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION5_CASE4_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION5_CASE4_BRACKET} />
      </Card>

      <Text style={rs.h3}>5 o más empatados</Text>
      <Text style={rs.paragraph}>
        El grupo se recorta a los 4 primeros de la cascada de la sección 3; a partir de ahí, mismo esquema que el
        caso de 4 empatados. Los que quedan afuera no juegan y terminan por debajo de los que disputaron el
        desempate (finalista y semifinalistas). Mientras dos o más disputan el 1° puesto, el podio en vivo no
        muestra ningún puesto: el 1° aparece recién cuando alguien queda primero en soledad.
      </Text>
      <Text style={rs.paragraph}>
        En el ejemplo, los cinco terminan con 2 ganados. Ana, Bruno, Carla y Diego juegan el desempate; Elena, que
        quedó quinta en la cascada, no juega y queda por debajo de los cuatro.
      </Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION5_CASE5PLUS_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION5_CASE5PLUS_BRACKET} />
      </Card>

      <View style={rs.sectionDivider} />

      {/* Sección 6 */}
      <Text style={rs.h2}>6. Desempate real por el 4to puesto (solo Liga + Top 4)</Text>
      <Text style={rs.paragraph}>
        Este desempate define únicamente quién ocupa, de forma inequívoca, el 4to puesto de la tabla — el
        único que clasifica al Top 4 entre los que llegan empatados a esa frontera. Siempre se juega a BO1.
      </Text>

      <Text style={rs.h3}>2 empatados</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION6_CASE2_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION6_CASE2_BRACKET} />
      </Card>

      <Text style={rs.h3}>3 empatados</Text>
      <Text style={rs.paragraph}>
        Semifinal entre los 2 peor posicionados; el ganador juega una final contra el mejor posicionado.
      </Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION6_CASE3_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION6_CASE3_BRACKET} />
      </Card>

      <Text style={rs.h3}>4 empatados</Text>
      <Text style={rs.paragraph}>2 semifinales en paralelo, cruzadas por su orden interno.</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION6_CASE4_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION6_CASE4_BRACKET} />
      </Card>

      <Text style={rs.h3}>5 o más empatados</Text>
      <Text style={rs.paragraph}>
        El grupo se recorta a los 4 primeros de la cascada de la sección 3, que juegan como en el caso de 4
        empatados (semifinales y final, todo a BO1). Los que quedan afuera no juegan y no pasan al Top 4.
      </Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION6_CASE5PLUS_ROWS} />
      </Card>
      <Card style={rs.card}>
        <RuleBracketCard rounds={SECTION6_CASE5PLUS_BRACKET} />
      </Card>
      <Text style={rs.paragraph}>
        En el ejemplo, Diego, Elena, Facu y Gaby son los 4 primeros de la cascada y juegan; Hugo, que quedó
        quinto de ese grupo, no juega y queda afuera del Top 4.
      </Text>

      <Text style={rs.h3}>¿Qué pasa si el 3er puesto comparte los mismos puntos que el grupo empatado en 4to lugar?</Text>
      <Text style={rs.paragraph}>
        Nada especial: ese jugador ya clasificó directo al Top 4. La sección 3 resuelve el orden interno del
        grupo entero por sus propios criterios (desempate olímpico, etc.) antes de llegar a esta instancia —
        si esas reglas lo dejan en 3er puesto (o más arriba), no entra a esta disputa aunque comparta puntaje
        con los que sí la juegan: solo disputan el 4to puesto los empatados que la cascada deja en el 4to
        puesto o más abajo.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — Carla queda 3ra, Diego y Elena disputan el 4to puesto</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={SECTION6_THIRD_PLACE_TIE_ROWS} />
      </Card>

      <View style={rs.sectionDivider} />

      {/* Sección 7 */}
      <Text style={rs.h2}>7. El botón "Me estoy yendo"</Text>
      <Text style={rs.paragraph}>
        Si un jugador debe abandonar antes de completar sus enfrentamientos pendientes puede tocar "Me estoy
        yendo" en su perfil del evento. Si deja de jugar sin avisar, lo marca el organizador con "Marcar como
        ido/a", y el organizador también puede revertirlo con "Revertir". No se puede marcar mientras tenga una
        partida en curso. Sus cruces pendientes de la fase liga se resuelven como walkover a favor del rival, sin
        trabar el cierre del evento. En la tabla de ese evento, los cruces que le quedaron sin jugar cuentan como
        perdidos para él (y ganados para su rival), solo para las posiciones y los puntos de ese evento: no
        afecta las estadísticas globales ni el historial contra otros jugadores.
      </Text>
      <Text style={rs.paragraph}>
        Si se enfrentaban dos jugadores que se fueron, el cruce se resuelve por orden de salida: pierde el que
        se fue primero y gana el que se fue después. Si alguno de los dos vuelve al evento, el cruce lo gana el
        que volvió; si vuelven los dos, el cruce queda abierto para jugarse.
      </Text>
      <Text style={rs.paragraph}>
        Quien se fue sigue apareciendo en la tabla, con un asterisco (*) junto al nombre y sus derrotas, pero no puede ocupar un puesto del podio.
        Sus derrotas por walkover no cuentan para la calidad de rivales de sus oponentes (sección 3): se usa el
        récord real que tenía al irse.
      </Text>
      <Text style={rs.paragraph}>
        Esto también está soportado en el mata-mata y en los desempates reales: si alguien que iba a disputar un
        desempate o el Top 4 se va antes de que arranque su cruce, el grupo o el cupo se recalcula entero con los
        mismos criterios y sube el siguiente en mérito, sin jugar nada extra. Si la salida ocurre con un cruce
        ya arrancado, solo se resuelve por walkover la llave puntual de esa persona, sin tocar el resto. Si hay
        más de una salida, cada una se recalcula sobre el estado ya actualizado por la anterior.
      </Text>

      <View style={rs.sectionDivider} />

      {/* Sección 8 */}
      <Text style={rs.h2}>8. Cuando el evento se da por concluido</Text>
      <Text style={rs.paragraph}>
        Quien organiza puede dar por concluido un evento que se trabó (por ejemplo, porque faltan cruces que
        nadie va a jugar). Las posiciones y los puntos se reparten con el estado de ese momento, según el formato.
      </Text>

      <Text style={rs.h3}>Reglas generales del podio</Text>
      <Text style={rs.paragraph}>
        • El 1° puesto siempre es una sola persona: se define jugando si se puede o, al concluir, por la tabla
        con los criterios de la sección 3 (y como último recurso, el orden fijo).
      </Text>
      <Text style={rs.paragraph}>
        • El 2° y el 3° se comparten entre quienes tienen el mismo número de enfrentamientos ganados (en BO2, de puntos). Los criterios de la
        sección 3 ordenan la tabla pero no parten esos escalones. El siguiente ocupa el escalón inmediato: si dos
        comparten el 2°, el que sigue es 3°.
      </Text>
      <Text style={rs.paragraph}>
        • Solo en Liga sin top: para entrar al podio hace falta haber completado al menos 3 enfrentamientos (un
        walkover cuenta como completado) o, si le tocaban menos de 3, todos los suyos. Con menos, el jugador
        figura en la tabla pero no puede ocupar una posición. En Liga + Top 4 no hay mínimo: la posición sale
        del mata-mata.
      </Text>
      <Text style={rs.paragraph}>
        • Un enfrentamiento empezado pero sin terminar (por ejemplo una serie BO3 en 1-0) cuenta como no
        resuelto: no suma ni resta ni empata, salvo que ya esté definido matemáticamente. Las partidas que sí se
        jugaron cuentan igual para las estadísticas globales y el historial.
      </Text>

      <Text style={rs.paragraph}>
        • Mientras el evento sigue en juego, el podio muestra un puesto solo cuando ya es irremediable (queda igual
        pase lo que pase en los cruces que faltan). Lo que todavía puede cambiar aparece vacío, no con el parcial
        del momento. Al dar por concluido se asignan todos los puestos, con las reglas de arriba.
      </Text>

      <Text style={rs.h3}>Liga sin top</Text>
      <Text style={rs.paragraph}>
        Si hay empate por el 1° puesto, se juega el desempate real de la sección 5 (si no se jugó, se reparte
        como si en cada cruce ganara el mejor ubicado; con 4 empatados el 3er puesto no se juega y los dos que
        pierden la semifinal comparten el 3°; con 5 o más empatados, el campeón es el primero de la cascada y los
        demás empatados comparten el 2°). Con el 1° ya definido, el 2° y el 3° se comparten entre quienes
        tienen el mismo número de ganados (en BO2, de puntos). Si uno completó un cruce menos que otro, igual comparten:
        lo que cuenta es cuántos ganaron.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — Bruno y Carla comparten el 2°, Diego y Elena el 3°</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={CONCLUDE_RR_SHARED_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>
      <Text style={rs.exampleLabel}>Ejemplo — Facu ganó 1 cruce y se fue (el asterisco lo marca)</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={CONCLUDE_RR_LEAVER_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>
      <Text style={rs.paragraph}>
        Facu figura con 1 ganado y 4 perdidos, pero como se fue no ocupa ningún puesto (Elena queda 4ta). Cada
        uno de esos 4 cruces sin jugar cuenta como ganado para su rival, que ya lo tiene sumado en su fila.
      </Text>

      <Text style={rs.h3}>Liga + Top 4</Text>
      <Text style={rs.paragraph}>
        Depende de hasta dónde llegó el mata-mata:
      </Text>
      <Text style={rs.paragraph}>
        • Semifinales sin formar: el evento queda trunco y nadie suma puntos, sin importar cuántos cruces de la
        fase liga se jugaron.
      </Text>
      <Text style={rs.paragraph}>
        • Semifinales formadas pero sin jugar: se ordenan los 4 por la tabla del día y se les asigna 1°, 2° y 3°
        (el 3° sí se asigna). El 1° se define por la tabla; el 2° y el 3° se comparten entre quienes tienen el mismo número de ganados (en BO2, de puntos).
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — semis armadas, ninguna jugada</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={CONCLUDE_TOP4_SEEDED_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>
      <RuleOutcomeTable
        rows={[
          { pos: '1°', name: 'Ana', note: 'Más enfrentamientos ganados' },
          { pos: '2°', name: 'Bruno', note: 'Mismos ganados que Carla: comparten el 2°' },
          { pos: '2°', name: 'Carla', note: 'Mismos ganados que Bruno' },
          { pos: '3°', name: 'Diego', note: 'El siguiente escalón' },
        ]}
      />
      <Text style={[rs.paragraph, styles.spacedTop]}>
        • Semifinales jugadas (ya hay Final y 3er/4to puesto armados): lo que no se jugó se resuelve así.
      </Text>
      <Text style={rs.paragraph}>
        – Final sin jugar: el 1° es el finalista mejor posicionado según las reglas de siempre y el otro es 2°.
      </Text>
      <Text style={rs.paragraph}>
        – 3er/4to puesto sin jugar: el 3° queda vacante y no suma puntos nadie por ese lugar (los dos que
        perdieron la semifinal no cobran).
      </Text>
      <Text style={rs.paragraph}>
        – Si uno de los dos se jugó y el otro no, el que se jugó vale por su resultado real y el otro se resuelve
        como se explicó arriba.
      </Text>
      <Text style={rs.paragraph}>
        • Una semifinal jugada y la otra no: el 1° es el ganador de la semifinal jugada; el 2° es el mejor
        posicionado (por la tabla) de la semifinal que no se jugó; el 3° es el perdedor de la semifinal que sí se
        jugó; el 4° es el otro jugador de la semifinal que no se jugó.
      </Text>
      <Text style={rs.paragraph}>
        • Si la Final ya se jugó y solo falta el 3er/4to puesto, el evento queda abierto: el 3° se paga cuando se
        juegue. Si no se va a jugar, quien organiza puede tocar "Dar por concluido" y el 3° queda vacante.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — semis jugadas, Final y 3er puesto sin jugar</Text>
      <Card style={rs.card}>
        <RuleBracketCard rounds={CONCLUDE_TOP4_SEMIS_PLAYED_BRACKET} />
      </Card>
      <RuleOutcomeTable
        rows={[
          { pos: '1°', name: 'Ana', note: 'Finalista mejor posicionada (1° de la tabla)' },
          { pos: '2°', name: 'Bruno', note: 'El otro finalista' },
          { pos: 'Sin puntos', name: 'Diego', muted: true, note: 'El 3er puesto no se jugó: queda vacante' },
          { pos: 'Sin puntos', name: 'Carla', muted: true, note: 'El 3er puesto no se jugó: queda vacante' },
        ]}
      />
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    spacedTop: { marginTop: 4 },
    situationTable: {
      borderWidth: 1,
      borderColor: c.divider,
      borderRadius: 12,
      overflow: 'hidden',
      marginBottom: 4,
    },
    situationRow: { flexDirection: 'row' },
    situationRowBody: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    situationCell: {
      flex: 1,
      fontSize: 13,
      color: c.text,
      paddingVertical: 10,
      paddingHorizontal: 12,
    },
    situationHeaderTxt: { fontWeight: '700', backgroundColor: c.card },
  });
