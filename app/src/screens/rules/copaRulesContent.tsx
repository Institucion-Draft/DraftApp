import React from 'react';
import { View, Text } from 'react-native';
import Card from '../../components/Card';
import RuleStandingsTable from './RuleStandingsTable';
import RuleOutcomeTable from './RuleOutcomeTable';
import RuleBracketCard from './RuleBracketCard';
import { useRulesStyles } from './rulesStyles';
import {
  CONCLUDE_CUP_ROWS,
  CONCLUDE_CUP3_ROWS,
  COPA_DIRECT_BRACKET,
  COPA_ZONES_MAIN_BRACKET,
  COPA_ZONES_CONSUELO_BRACKET,
} from './mockData';

/** Copa: llaves de eliminación directa, con o sin fase de grupos. Cubre cómo se juega y qué pasa al dar por concluido. */
export default function CopaRulesContent() {
  const rs = useRulesStyles();
  return (
    <View>
      <Text style={rs.h2}>1. Cómo avanza una Copa</Text>
      <Text style={rs.paragraph}>
        En el formato Copa se elige al crear el evento si va con o sin "Fase de grupos". Son dos caminos:
      </Text>
      <Text style={rs.paragraph}>
        • Copa sola (sin fase de grupos): desde el sorteo se juegan directamente las llaves de eliminación
        directa. Admite de 4 a 16 jugadores.
      </Text>
      <Text style={rs.paragraph}>
        • Grupos + Copa (con fase de grupos): primero se juega una fase de grupos y, cuando termina, se arman solas
        la Copa y la Copa Consuelo con los clasificados y los no clasificados.
      </Text>
      <Text style={rs.paragraph}>
        Cada cruce de las llaves se juega a BO1 o a BO3, según el "Formato de los mata-mata" que se haya elegido al
        crear el evento (se puede cambiar hasta que arranque el primer cruce). En Grupos + Copa es independiente del
        formato de los grupos, que puede ser BO1, BO2 o BO3. Las llaves son: octavos, cuartos y semifinales (según
        cuántos jugadores haya), después la Final y un partido por el 3er/4to puesto entre los que perdieron las
        semis. El campeón es el ganador de la Final de la Copa principal, y el evento termina cuando las copas
        tienen resueltos su Final y su 3er puesto.
      </Text>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>2. Cómo se arma la llave (Copa sola)</Text>
      <Text style={rs.paragraph}>
        El sorteo se hace al terminar el draft: es al azar y queda fijo. El cuadro se arma del tamaño que alcance
        para todos: con 4 jugadores es de semifinales; de 5 a 8, un cuadro de 8 (arranca en cuartos); de 9 a 16, un
        cuadro de 16 (arranca en octavos).
      </Text>
      <Text style={rs.paragraph}>
        Si faltan jugadores para completar el cuadro, los lugares vacíos son byes: quien tiene un bye pasa directo
        a la ronda siguiente sin jugar. Los byes se reparten parejo entre las dos mitades del cuadro (como mucho
        1 de diferencia) y entre sus cuartos, y nunca se enfrentan dos jugadores con bye entre sí.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — Copa de 6 jugadores: cuadro de 8 con 2 byes</Text>
      <Card style={rs.card}>
        <RuleBracketCard rounds={COPA_DIRECT_BRACKET} />
      </Card>
      <Text style={rs.paragraph}>
        Carla y Diego tienen bye en cuartos y debutan en semifinales. Después vienen la Final entre los dos
        ganadores y el partido por el 3er/4to puesto entre los dos perdedores.
      </Text>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>3. Fase de grupos (Grupos + Copa)</Text>
      <Text style={rs.paragraph}>
        Al terminar el draft, quien organiza sortea las zonas (de 2 a 4) y define cuántos clasifican por zona y si
        hay "comodines" (los mejores no clasificados que pasan igual). Dentro de cada zona se juega todos contra
        todos, con el formato elegido para los grupos. Puede haber además un cruce interzonal (contra alguien de otra
        zona), opcional u obligatorio según el tamaño de las zonas.
      </Text>
      <Text style={rs.paragraph}>
        Cada zona tiene su tabla, que se ordena como en Todos contra todos: por enfrentamientos ganados (en BO2, por
        puntos), después enfrentamiento directo, calidad de rivales y, al final, un orden fijo. No hay winrate de
        partidas individuales ni se juegan desempates reales: la tabla de la zona siempre queda con un orden. Cuando
        todos los cruces de las zonas y del interzonal están resueltos (un cruce donde los dos se fueron cuenta como
        resuelto), la fase se cierra y las dos copas se arman solas.
      </Text>

      <Text style={rs.h3}>Quién entra a la Copa principal y cómo se siembra</Text>
      <Text style={rs.paragraph}>
        Entran los primeros de cada zona (tantos como clasifiquen por zona) más los comodines. Los comodines salen
        de los jugadores que quedaron justo detrás de los clasificados en cada zona, comparados entre zonas por el
        promedio de puntos por enfrentamiento resuelto; si empatan, por el cruce directo entre ellos, después por la
        calidad de rivales por enfrentamiento y, al final, por un orden fijo.
      </Text>
      <Text style={rs.paragraph}>
        La siembra pone primero a todos los 1° de zona, después a los 2°, y así hasta los comodines al final; dentro
        de cada posición se usa el mismo orden de los comodines. Con el cuadro estándar de torneo, los mejores
        sembrados reciben los byes cuando la cantidad de clasificados no completa el cuadro. En la primera ronda se
        evita el cruce de dos jugadores de la misma zona cuando se puede.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — 8 jugadores, 2 zonas de 4, pasan 2 por zona</Text>
      <Card style={rs.card}>
        <RuleBracketCard rounds={COPA_ZONES_MAIN_BRACKET} />
      </Card>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>4. Copa Consuelo</Text>
      <Text style={rs.paragraph}>
        Es una segunda copa en paralelo, con su propia Final y su 3er puesto, para que quienes quedan afuera sigan
        jugando. Se arma de dos maneras, según el camino:
      </Text>
      <Text style={rs.paragraph}>
        • En Grupos + Copa: juegan los que no clasificaron a la Copa principal, si son de 4 a 16. Si son más de 16,
        pasan los 16 mejores (por posición en su zona y, dentro de cada posición, por promedio de puntos). El
        cuadro se arma en orden aleatorio, con los byes repartidos parejo.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — la Consuelo de esos 8 jugadores</Text>
      <Card style={rs.card}>
        <RuleBracketCard rounds={COPA_ZONES_CONSUELO_BRACKET} />
      </Card>
      <Text style={rs.paragraph}>
        • En Copa sola ("segunda oportunidad"): entra quien pierde su primer partido real. Para quien tuvo bye, el
        primer partido real es el siguiente; si ya había ganado su primer partido y pierde después, no entra. Quien
        se fue tampoco entra. Se sortea recién cuando todos los primeros partidos de la Copa principal están
        resueltos, y solo si hay 4 o más jugadores para entrar: el cuadro se arma del mismo modo (4 es semifinales,
        de 5 a 8 cuartos, de 9 a 16 octavos). En el ejemplo de 6 jugadores, si Bruno y Facu pierden en cuartos y
        Carla y Diego en semifinales, esos cuatro arman una Consuelo de semifinales.
      </Text>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>5. Puntos de la Copa</Text>
      <Text style={rs.paragraph}>
        En la Copa principal suman el 1° (ganador de la Final), el 2° (perdedor de la Final) y el 3° (ganador del
        partido por el 3er/4to puesto); el perdedor de ese partido no suma. Cuántos puntos es depende de la cantidad
        de jugadores del evento y está en "Puntos y ranking". La Copa Consuelo reparte siempre 3, 1 y 1 puntos, sin
        importar la cantidad de jugadores, y nadie suma la Copa principal y la Consuelo en el mismo evento. Si el
        evento se da por concluido antes de que se cierre la fase de grupos, no hay llaves y no suma nadie.
      </Text>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>6. El botón "Me estoy yendo"</Text>
      <Text style={rs.paragraph}>
        Se usa igual que en los otros formatos: el propio jugador toca "Me estoy yendo" o, si deja de jugar sin
        avisar, quien organiza lo marca con "Marcar como ido/a". No se puede marcar con una partida en curso. En las
        llaves, su rival avanza por walkover: se resuelven así sus cruces pendientes y los que se armen después. Si
        se enfrentaban dos que se fueron, avanza el que se fue después. En Grupos + Copa, quien organiza puede
        revertirlo; en Copa sola no se puede revertir. En la fase de grupos valen las mismas reglas que en Todos
        contra todos: sus cruces pendientes quedan ganados para el rival.
      </Text>
      <Text style={rs.paragraph}>
        Las partidas de venganza (extras, no oficiales) no cuentan para la serie de ninguna llave ni cambian el
        cuadro. Se pueden jugar entre cualquier par del evento, incluso después de que el evento terminó y aunque
        alguno se haya ido.
      </Text>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>7. Cuando el evento se da por concluido</Text>
      <Text style={rs.paragraph}>
        Quien organiza puede dar por concluido una Copa (con o sin fase de grupos) que se trabó. Las llaves
        quedan como están: los cruces sin resolver no se juegan ni se simulan. Qué suma cada uno depende de
        cuánto avanzó la copa principal.
      </Text>

      <Text style={rs.h3}>Antes de que se formen las semifinales</Text>
      <Text style={rs.paragraph}>
        Nadie suma puntos, y tampoco la Copa Consuelo. La tabla de grupos por sí sola no reparte puntos.
      </Text>

      <Text style={rs.h3}>Byes</Text>
      <Text style={rs.paragraph}>
        En la copa la posición es el resultado de la llave (finalista, semifinalista, etc.) y no hay mínimo de
        enfrentamientos jugados. Un bye no suma ni resta: no cuenta como enfrentamiento ganado ni perdido, y no
        afecta la elegibilidad. Quien está en semifinales por un bye cuenta como "en semifinales".
      </Text>

      <Text style={rs.h3}>Con 1 a 4 jugadores ya en semifinales</Text>
      <Text style={rs.paragraph}>
        Se posicionan solo los que ya llegaron a semifinales, por su rendimiento del día: la cantidad de
        enfrentamientos ganados en el evento (los grupos más lo jugado en la copa; en BO2, los puntos) y, si
        empatan, la siembra de la llave (en Grupos + Copa, el orden de clasificación de las zonas) y, como último
        recurso, un orden fijo. No se usan el enfrentamiento directo ni la calidad de rivales. Se les asigna el 1°, 2° y 3° en ese orden. El 1° siempre es una sola
        persona; el 2° y el 3° se comparten entre quienes tienen el mismo número de ganados (en BO2, de puntos). Con un solo jugador en
        semifinales, ese jugador es el 1°. A diferencia del Top 4 de la liga, acá el 3° se asigna igual por la
        tabla: no queda vacante.
      </Text>
      <Text style={rs.h3}>Con las semifinales jugadas</Text>
      <Text style={rs.paragraph}>
        Rige lo mismo que en el Top 4 de la liga. Si la Final no se jugó, el 1° es el finalista mejor posicionado
        (más enfrentamientos ganados del evento y, si empatan, mejor siembra de la llave) y el otro es 2°. Si el partido por el 3er/4to puesto se jugó, vale por su resultado real; si no se jugó, el 3°
        queda vacante y nadie cobra ese lugar (se premia jugar). Si uno de los dos se jugó y el otro no, cada uno se
        resuelve por separado.
      </Text>
      <Text style={rs.paragraph}>
        Una semifinal jugada y la otra no: el 1° es el ganador de la semifinal jugada; el 2° es el mejor
        posicionado de la que no se jugó; el 3° es el perdedor de la semifinal que sí se jugó.
      </Text>

      <Text style={rs.h3}>Copa Consuelo</Text>
      <Text style={rs.paragraph}>
        Se trata igual que la copa principal: sin semifinales formadas nadie suma; con las semifinales formadas y
        sin jugar se posiciona por la tabla del día; con las semifinales jugadas rigen las reglas de la Final y del
        3er/4to puesto de arriba. Los puntos de la Consuelo son fijos (3, 1 y 1).
      </Text>

      <Text style={rs.exampleLabel}>Ejemplo — Copa de 8 jugadores (2 zonas de 4): solo Ana y Bruno ya ganaron su cuarto</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={CONCLUDE_CUP_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>
      <RuleOutcomeTable
        rows={[
          { pos: '1°', name: 'Ana', note: 'Más enfrentamientos ganados del evento' },
          { pos: '2°', name: 'Bruno', note: 'Segunda mayor cantidad de ganados' },
          { pos: 'Sin puntos', name: 'Resto', muted: true, note: 'Sus cuartos quedaron sin resolver' },
        ]}
      />
      <Text style={[rs.exampleLabel, { marginTop: 12 }]}>Ejemplo — la misma Copa con tres jugadores en semifinales</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={CONCLUDE_CUP3_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>
      <Text style={rs.paragraph}>
        Ana es 1°. Bruno y Carla tienen la misma cantidad de ganados: comparten el 2° y nadie queda con el 3° puesto.
      </Text>
    </View>
  );
}
