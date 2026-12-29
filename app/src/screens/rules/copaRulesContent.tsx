import React from 'react';
import { View, Text } from 'react-native';
import Card from '../../components/Card';
import RuleStandingsTable from './RuleStandingsTable';
import RuleOutcomeTable from './RuleOutcomeTable';
import { useRulesStyles } from './rulesStyles';
import { CONCLUDE_CUP_ROWS, CONCLUDE_CUP3_ROWS } from './mockData';

/** Copas: Grupos + Copa y Copa directa. Por ahora solo cubre qué pasa al dar por concluido. */
export default function CopaRulesContent() {
  const rs = useRulesStyles();
  return (
    <View>
      <Text style={rs.h2}>1. Cuando el evento se da por concluido</Text>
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
        empatan, los criterios de desempate de la tabla de grupos y la calidad de rivales. Se les asigna el 1°, 2° y 3° en ese orden. El 1° siempre es una sola
        persona; el 2° y el 3° se comparten entre quienes tienen el mismo número de ganados (en BO2, de puntos). Con un solo jugador en
        semifinales, ese jugador es el 1°. A diferencia del Top 4 de la liga, acá el 3° se asigna igual por la
        tabla: no queda vacante.
      </Text>
      <Text style={rs.h3}>Con las semifinales jugadas</Text>
      <Text style={rs.paragraph}>
        Rige lo mismo que en el Top 4 de la liga. Si la Final no se jugó, el 1° es el finalista mejor posicionado y
        el otro es 2°. Si el partido por el 3er/4to puesto se jugó, vale por su resultado real; si no se jugó, el 3°
        queda vacante y nadie cobra ese lugar (se premia jugar). Si uno de los dos se jugó y el otro no, cada uno se
        resuelve por separado.
      </Text>

      <Text style={rs.h3}>Copa Consuelo</Text>
      <Text style={rs.paragraph}>
        Se trata igual que la copa principal: sin semifinales formadas nadie suma; con las semifinales formadas y
        sin jugar se posiciona por la tabla del día; con las semifinales jugadas rigen las reglas de la Final y del
        3er/4to puesto de arriba. Los puntos de la Consuelo son fijos (3, 1 y 1).
      </Text>

      <Text style={rs.exampleLabel}>Ejemplo — solo Ana y Bruno ya ganaron sus cuartos</Text>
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
      <Text style={[rs.exampleLabel, { marginTop: 12 }]}>Ejemplo — tres jugadores en semifinales</Text>
      <Card style={rs.card}>
        <RuleStandingsTable mode="winrate" rows={CONCLUDE_CUP3_ROWS} winrateLabels={{ won: 'EG', total: 'EC' }} />
      </Card>
      <Text style={rs.paragraph}>
        Ana es 1°. Bruno y Carla tienen la misma cantidad de ganados: comparten el 2° y nadie queda con el 3° puesto.
      </Text>
    </View>
  );
}
