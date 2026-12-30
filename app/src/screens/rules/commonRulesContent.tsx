import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Card from '../../components/Card';
import RuleStandingsTable from './RuleStandingsTable';
import { useRulesStyles } from './rulesStyles';
import { useThemedStyles } from '../../theme';
import type { ThemeColors } from '../../theme';

/**
 * Secciones comunes a todos los formatos de competición (Todos contra todos, Suizo + Top 4 y Copa). Viven acá una sola vez en vez de repetirse en cada pestaña.
 * - Conceptos básicos: BO1/BO2/BO3, partida vs enfrentamiento, walkover, abreviaturas de las tablas, venganza y el asterisco de "se fue".
 * - Puntos y ranking: cuántos puntos reparte cada evento y cuándo se puede dar por concluido.
 */

export function BasicConceptsContent() {
  const rs = useRulesStyles();
  return (
    <View>
      <Text style={rs.h2}>Conceptos básicos</Text>

      <Text style={rs.h3}>Partida y enfrentamiento</Text>
      <Text style={rs.paragraph}>
        Una partida es un juego individual. Un enfrentamiento (o cruce) es la serie que juegan dos jugadores entre
        sí, y puede ser de 1, 2 o 3 partidas según el formato. En BO1 el enfrentamiento y la partida son lo
        mismo.
      </Text>

      <Text style={rs.h3}>BO1, BO2 y BO3</Text>
      <Text style={rs.paragraph}>
        • BO1: el enfrentamiento se define en una sola partida. Nunca hay empate.
      </Text>
      <Text style={rs.paragraph}>
        • BO2: se juegan dos partidas. Con 2-0 gana quien ganó las dos; con 1-1 el enfrentamiento es un empate.
        Es el único formato donde puede haber empate, y por eso se puntúa 3 por victoria, 1 por empate y 0 por
        derrota.
      </Text>
      <Text style={rs.paragraph}>
        • BO3: al mejor de tres partidas: gana quien llega primero a 2 victorias. Nunca hay empate.
      </Text>

      <Text style={rs.h3}>Walkover</Text>
      <Text style={rs.paragraph}>
        Es un enfrentamiento que se resuelve sin jugarse porque uno de los dos se fue del evento: lo gana el rival.
        Cuenta como enfrentamiento completado y como victoria del rival en la tabla de ese evento, pero no cuenta
        como partida jugada: no entra en el winrate de partidas individuales ni en las estadísticas globales ni en el
        historial entre jugadores.
      </Text>

      <Text style={rs.h3}>Abreviaturas de las tablas</Text>
      <Text style={rs.paragraph}>
        • PG / PJ: partidos ganados / partidos jugados (tablas de BO1).
      </Text>
      <Text style={rs.paragraph}>
        • EG / EC: enfrentamientos ganados / enfrentamientos completados (tablas de BO3 y de las copas).
      </Text>
      <Text style={rs.paragraph}>
        • PG / PE / PP / Pts: enfrentamientos ganados, empatados y perdidos, y puntos (tablas de BO2 y de Suizo).
        El bye de Suizo suma puntos pero no cuenta como ganado, empatado ni perdido.
      </Text>
      <Text style={rs.paragraph}>
        • %: porcentaje de victorias, a modo informativo. La tabla no se ordena por porcentaje sino por
        enfrentamientos ganados (en BO2 y en Suizo, por puntos).
      </Text>
      <Text style={rs.paragraph}>
        • #: posición. Si dos jugadores comparten posición, muestran el mismo número.
      </Text>

      <Text style={rs.h3}>El asterisco de "se fue"</Text>
      <Text style={rs.paragraph}>
        En las tablas de posiciones de la app, un asterisco (*) junto al nombre indica que ese jugador se fue del
        evento ("Me estoy yendo" o "Marcar como ido/a"). Sigue apareciendo en la tabla, con las derrotas de lo que
        no jugó, pero no puede ocupar un puesto del podio en una liga sin top. Para cómo se resuelven sus cruces
        mirá "El botón Me estoy yendo" de cada formato de competición.
      </Text>
      <Text style={rs.exampleLabel}>Ejemplo — Facu se fue</Text>
      <Card style={rs.card}>
        <RuleStandingsTable
          mode="winrate"
          rows={[
            { id: '1', name: 'Ana', pg: 3, pj: 3, rank: 1 },
            { id: '2', name: 'Bruno', pg: 2, pj: 3, rank: 2 },
            { id: '3', name: 'Carla', pg: 1, pj: 3, rank: 3 },
            { id: '4', name: 'Facu *', pg: 0, pj: 3, rank: 4 },
          ]}
        />
      </Card>

      <Text style={rs.h3}>Venganza (revancha)</Text>
      <Text style={rs.paragraph}>
        Una venganza es una partida extra entre dos jugadores del evento que no es oficial. Se puede jugar cuando
        el cruce ya está resuelto (o, en Suizo, con un rival de una ronda que ya terminó) y no cambia la tabla, ni
        ningún resultado oficial, ni el cuadro de una copa. Sirve solo para jugar la revancha.
      </Text>
    </View>
  );
}

/** Tabla de puntos por defecto del ranking (point_config_tiers, config "Eterna", 0115): [1°, 2°, 3°] por escalón de jugadores. */
const POINTS_TIERS: { players: string; points: [number, number, number] }[] = [
  { players: '4 a 6', points: [5, 3, 2] },
  { players: '7 a 9', points: [7, 4, 3] },
  { players: '10 a 12', points: [9, 6, 4] },
  { players: '13 o más', points: [12, 8, 5] },
];

function PointsTable() {
  const styles = useThemedStyles(createStyles);
  const cols = ['Jugadores', '1°', '2°', '3°'];
  return (
    <View style={styles.table}>
      <View style={styles.row}>
        {cols.map((c, i) => (
          <Text key={c} style={[styles.cell, styles.headerTxt, i === 0 ? styles.firstCol : styles.numCol]}>
            {c}
          </Text>
        ))}
      </View>
      {POINTS_TIERS.map((t) => (
        <View key={t.players} style={[styles.row, styles.rowBody]}>
          <Text style={[styles.cell, styles.firstCol]}>{t.players}</Text>
          {t.points.map((pt, i) => (
            <Text key={i} style={[styles.cell, styles.numCol]}>
              {pt}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

export function PointsAndRankingContent() {
  const rs = useRulesStyles();
  return (
    <View>
      <Text style={rs.h2}>Puntos y ranking</Text>

      <Text style={rs.h3}>Cuántos puntos reparte un evento</Text>
      <Text style={rs.paragraph}>
        Cada evento oficial reparte puntos al Ranking Global y a la Temporada según el puesto final, y la cantidad
        depende de cuántos jugadores tuvo el evento (incluidos los que se fueron). Puntúan solo el 1°, el 2° y el
        3°; el 4° no suma. Con menos de 4 jugadores el evento no reparte puntos.
      </Text>
      <Card style={rs.card}>
        <PointsTable />
      </Card>
      <Text style={rs.paragraph}>
        Esta es la tabla por defecto: una Temporada puede tener la suya. Los eventos de Gigante de dos cabezas y los
        no oficiales no suman. En Copa, la Copa Consuelo reparte siempre 3, 1 y 1 puntos, sin importar la
        cantidad de jugadores, y nadie suma la Copa principal y la Consuelo en el mismo evento.
      </Text>

      <View style={rs.sectionDivider} />

      <Text style={rs.h2}>Dar por concluido</Text>
      <Text style={rs.paragraph}>
        Sirve para cerrar un evento que se trabó (por ejemplo, porque faltan cruces que nadie va a jugar). Qué
        puestos y qué puntos se reparten depende del formato de competición y de hasta dónde se jugó: está explicado en la
        sección "Cuando el evento se da por concluido" de cada pestaña. Las condiciones son comunes:
      </Text>
      <Text style={rs.paragraph}>
        • Solo lo puede hacer quien gestiona el evento.
      </Text>
      <Text style={rs.paragraph}>
        • El evento tiene que estar en juego y haber pasado al menos 7 días desde la fecha programada. En Liga + Top
        4 y en Suizo, también se puede con el evento terminado cuando solo falta jugar el 3er/4to puesto.
      </Text>
      <Text style={rs.paragraph}>
        • No se puede deshacer desde la app: las posiciones quedan guardadas tal como estaban en ese momento.
      </Text>
      <Text style={rs.paragraph}>
        • Una vez concluido, el evento queda bloqueado: no se pueden cargar ni modificar resultados.
      </Text>
      <Text style={rs.paragraph}>
        • Lo que se reparte por siembra (cruces que no se jugaron y se resuelven por el orden de la tabla) cuenta
        para las posiciones y los puntos, pero no para las estadísticas, los analytics ni los logros.
      </Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    table: { borderWidth: 1, borderColor: c.divider, borderRadius: 12, overflow: 'hidden' },
    row: { flexDirection: 'row' },
    rowBody: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    cell: { fontSize: 13, color: c.text, paddingVertical: 10, paddingHorizontal: 12 },
    headerTxt: { fontWeight: '700', backgroundColor: c.card },
    firstCol: { flex: 2 },
    numCol: { flex: 1, textAlign: 'center' },
  });
