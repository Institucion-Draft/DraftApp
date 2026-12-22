// node app/scripts/season-display.test.mjs
import { seasonAccentColor, SEASON_BUTTON_COLORS } from '../src/lib/seasonColors.ts';
import { lightColors, darkColors } from '../src/theme/palette.ts';
import { activeSeasonSubtitle, seasonHasAchievements, groupEventsBySeason, previousSeasonToHighlight, seasonStatus } from '../src/lib/seasonDisplay.ts';

let fails = 0;
const ok = (c, m) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m); };

const PRI = '2026-09-22T03:00:00+00:00';
const VER = '2026-12-21T03:00:00+00:00';
const OTO = '2027-03-20T03:00:00+00:00';
const season = (id, starts_at, ends_at, phase, closed_at = null) => ({ season_id: id, starts_at, ends_at, phase, closed_at });
const at = (iso) => new Date(iso).getTime();

const seasons = [season('pri', PRI, VER, 'finishing'), season('ver', VER, OTO, 'active'), season('oto', OTO, null, 'upcoming')];
ok(previousSeasonToHighlight(seasons, at('2026-12-22T12:00:00Z'))?.season_id === 'pri', 'día 2 de Verano: se muestra Primavera');
ok(previousSeasonToHighlight(seasons, at(VER))?.season_id === 'pri', 'en el instante del arranque');
ok(previousSeasonToHighlight(seasons, at('2027-01-11T02:59:59Z'))?.season_id === 'pri', 'último instante de los 21 días');
ok(previousSeasonToHighlight(seasons, at('2027-01-11T03:00:00Z')) === null, 'a los 21 días deja de mostrarse');
const closed = [season('pri', PRI, VER, 'closed', '2026-12-22T00:00:00Z'), seasons[1]];
ok(previousSeasonToHighlight(closed, at('2026-12-25T00:00:00Z'))?.season_id === 'pri', 'cerrada también se muestra');
ok(previousSeasonToHighlight([season('vieja', PRI, '2026-10-01T00:00:00Z', 'closed'), seasons[1]], at(VER)) === null, 'no salta a una más vieja que la inmediata');
ok(previousSeasonToHighlight([seasons[0]], at(VER)) === null, 'sin temporada activa no hay botón');

ok(seasonStatus({ closed_at: null }, 1) === 'pending', 'con eventos pendientes: Pendiente');
ok(seasonStatus({ closed_at: null }, 0) === 'finished', 'sin pendientes: Finalizada');
ok(seasonStatus({ closed_at: VER }, null) === 'finished', 'cerrada: Finalizada');
ok(seasonStatus({ closed_at: null }, null) === null, 'sin dato: sin etiqueta');

const calendar = [{ starts_at: PRI, name: 'Primavera 2026', kind: 'spring' }, { starts_at: VER, name: 'Verano 2026/27', kind: 'summer' }, { starts_at: OTO, name: 'Otoño 2027', kind: 'autumn' }];
const ev = (id, scheduled_for, draft_started_at = null) => ({ id, scheduled_for, draft_started_at });
// En el orden de la pantalla: scheduled_for descendente.
const events = [
  ev('futuro', '2027-04-01T00:00:00Z'),
  ev('programado-verano', '2027-01-05T00:00:00Z'),
  ev('empezo-primavera', '2026-12-21T04:00:00Z', '2026-12-21T02:00:00Z'),
  ev('verano', '2026-12-21T03:00:00Z', VER),
  ev('primavera', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
  ev('viejo-sin-arrancar', '2026-09-01T00:00:00Z'),
  ev('viejo', '2026-08-01T00:00:00Z', '2026-08-01T00:00:00Z'),
];
const got = groupEventsBySeason(events, calendar).map((s) => `${s.title}: ${s.data.map((e) => e.id).join(',')}`);
ok(JSON.stringify(got) === JSON.stringify([
  'Otoño 2027: futuro',
  'Verano 2026/27: programado-verano,verano',
  'Primavera 2026: empezo-primavera,primavera',
  'Pretemporada General: viejo-sin-arrancar,viejo',
]), 'headers, orden de grupos y orden interno: ' + JSON.stringify(got));
ok(groupEventsBySeason(events, calendar).reduce((n, s) => n + s.data.length, 0) === events.length, 'no se pierde ni duplica ningún evento');
ok(groupEventsBySeason([], calendar).length === 0, 'sin eventos, sin headers');

const periods = groupEventsBySeason(events, calendar).map((s) => s.period);
ok(JSON.stringify(periods) === JSON.stringify(['Desde Mar 2027', 'Dic 2026 – Mar 2027', 'Sep – Dic 2026', null]), 'período de cada temporada: ' + JSON.stringify(periods));

const kinds = groupEventsBySeason(events, calendar).map((s) => s.kind);
ok(JSON.stringify(kinds) === JSON.stringify(['autumn', 'summer', 'spring', null]), 'estación de cada grupo');

const lum = (hex) => [1, 3, 5]
  .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
for (const kind of ['spring', 'summer', 'autumn', 'winter', null]) {
  for (const [mode, c] of [['light', lightColors], ['dark', darkColors]]) {
    const ratio = contrast(seasonAccentColor(kind, mode), c.background);
    ok(ratio >= 3, `${kind ?? 'pretemporada'} ${mode}: contraste ${ratio.toFixed(2)}:1`);
  }
}

for (const [kind, byMode] of Object.entries(SEASON_BUTTON_COLORS)) {
  for (const [mode, c] of [['light', lightColors], ['dark', darkColors]]) {
    const ratio = contrast(byMode[mode].ink, c.background);
    ok(ratio >= 4.5, `texto del botón ${kind} ${mode}: ${ratio.toFixed(2)}:1`);
  }
}

// Fin exclusivo 20/03/2027 00:00 BA: el último día es el 19/03.
const sub = (now) => activeSeasonSubtitle(OTO, at(now));
ok(sub('2026-12-22T12:00:00Z') === 'En curso', 'lejos del final: solo En curso');
ok(sub('2027-02-25T12:00:00Z') === 'En curso', 'faltan 22 días: sin aviso');
ok(sub('2027-02-26T12:00:00Z') === 'En curso · cierra en 21 días', 'faltan 21 días');
ok(sub('2027-03-18T12:00:00Z') === 'En curso · cierra mañana', 'víspera del último día');
ok(sub('2027-03-20T02:00:00Z') === 'En curso · cierra hoy', 'último día a las 23:00 de Buenos Aires');
ok(activeSeasonSubtitle(null) === 'En curso', 'sin fecha de fin');

ok(!seasonHasAchievements('2026-03-21T03:00:00+00:00') && !seasonHasAchievements('2026-06-21T03:00:00+00:00'), 'Otoño e Invierno 2026: sin logros');
ok(seasonHasAchievements('2026-09-21T03:00:00+00:00') && seasonHasAchievements('2026-12-21T03:00:00+00:00'), 'desde Primavera 2026: con logros');

console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
