// Tests de la ventana Navidraft (app/src/lib/navidraft.ts). node app/scripts/navidraft.test.mjs
import {
  isNavidraftWindow,
  navidraftEffectiveDate,
  isNavidraftFestiveEvent,
  isNavidraftGiftEvent,
} from '../src/lib/navidraft.ts';

let fails = 0;
const ok = (c, m) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m); };

// Bordes (hora de Buenos Aires = UTC-3).
ok(isNavidraftWindow('2026-12-19T23:59:59-03:00') === false, '19/12 23:59:59: afuera');
ok(isNavidraftWindow('2026-12-20T00:00:00-03:00') === true, '20/12 00:00: adentro');
ok(isNavidraftWindow('2026-12-30T23:59:59-03:00') === true, '30/12 23:59:59: adentro (el 30 entero)');
ok(isNavidraftWindow('2026-12-31T00:00:00-03:00') === false, '31/12 00:00: afuera');

// Los mismos bordes expresados en UTC: no dependen de la zona del dispositivo.
ok(isNavidraftWindow('2026-12-20T02:59:59Z') === false, '20/12 02:59:59Z (= 19/12 23:59:59 BA): afuera');
ok(isNavidraftWindow('2026-12-20T03:00:00Z') === true, '20/12 03:00:00Z (= 20/12 00:00 BA): adentro');
ok(isNavidraftWindow('2026-12-31T02:59:59Z') === true, '31/12 02:59:59Z (= 30/12 23:59:59 BA): adentro');
ok(isNavidraftWindow('2026-12-31T03:00:00Z') === false, '31/12 03:00:00Z (= 31/12 00:00 BA): afuera');
// Noche de Buenos Aires que en UTC ya es el día siguiente.
ok(isNavidraftWindow('2026-12-31T01:00:00Z') === true, '30/12 22:00 BA (31/12 01:00Z): adentro');

// Cualquier año.
ok(isNavidraftWindow('2027-12-25T12:00:00-03:00') === true, '2027: 25/12 adentro');
ok(isNavidraftWindow('2031-12-20T00:00:00-03:00') === true, '2031: 20/12 00:00 adentro');
ok(isNavidraftWindow('2027-12-19T23:59:59-03:00') === false, '2027: 19/12 23:59:59 afuera');
ok(isNavidraftWindow('2040-12-31T00:00:00-03:00') === false, '2040: 31/12 00:00 afuera');
ok(isNavidraftWindow('2028-02-29T12:00:00-03:00') === false, 'bisiesto 29/02: afuera');

// Otros meses y días del 20..30 de otros meses.
ok(isNavidraftWindow('2026-11-25T12:00:00-03:00') === false, 'noviembre 25: afuera');
ok(isNavidraftWindow('2026-01-25T12:00:00-03:00') === false, 'enero 25: afuera');
ok(isNavidraftWindow('2026-12-10T12:00:00-03:00') === false, '10/12: afuera');

// Entradas distintas de string y entradas inválidas.
ok(isNavidraftWindow(new Date('2026-12-25T12:00:00-03:00')) === true, 'acepta Date');
ok(isNavidraftWindow(Date.parse('2026-12-25T12:00:00-03:00')) === true, 'acepta milisegundos');
ok(isNavidraftWindow(null) === false && isNavidraftWindow(undefined) === false && isNavidraftWindow('') === false, 'null/undefined/vacío: false');
ok(isNavidraftWindow('no es una fecha') === false, 'fecha inválida: false');

// Fecha efectiva: coalesce(draft_started_at, scheduled_for).
ok(navidraftEffectiveDate({ draftStartedAt: null, scheduledFor: 'S' }) === 'S', 'sin draft arrancado: scheduled_for');
ok(navidraftEffectiveDate({ draftStartedAt: 'D', scheduledFor: 'S' }) === 'D', 'con draft arrancado: draft_started_at');
ok(navidraftEffectiveDate({ draftStartedAt: '', scheduledFor: 'S' }) === 'S', 'draft_started_at vacío: scheduled_for');

const DENTRO = '2026-12-24T21:00:00-03:00';
const FUERA = '2026-11-20T21:00:00-03:00';
ok(isNavidraftFestiveEvent({ draftStartedAt: null, scheduledFor: DENTRO }) === true, 'festivo: programado dentro, sin draft: sí (ruleta y adorno antes del draft)');
ok(isNavidraftFestiveEvent({ draftStartedAt: null, scheduledFor: FUERA }) === false, 'festivo: programado fuera: no');
ok(isNavidraftFestiveEvent({ draftStartedAt: '2026-12-31T00:10:00-03:00', scheduledFor: DENTRO }) === false, 'festivo: programado dentro pero el draft arrancó el 31 00:10: manda draft_started_at, afuera');
ok(isNavidraftFestiveEvent({ draftStartedAt: '2026-12-20T00:05:00-03:00', scheduledFor: '2026-12-19T22:00:00-03:00' }) === true, 'festivo: programado el 19 pero el draft arrancó el 20: adentro');

// Regalo: además exige evento oficial. Sandbox lleva decoración pero no regalo.
ok(isNavidraftGiftEvent({ isOfficial: true, draftStartedAt: null, scheduledFor: DENTRO }) === true, 'regalo: oficial dentro: sí');
ok(isNavidraftGiftEvent({ isOfficial: false, draftStartedAt: null, scheduledFor: DENTRO }) === false, 'regalo: sandbox dentro: no');
ok(isNavidraftFestiveEvent({ draftStartedAt: null, scheduledFor: DENTRO }) === true, 'sandbox dentro: sí lleva decoración');
ok(isNavidraftGiftEvent({ isOfficial: null, draftStartedAt: null, scheduledFor: DENTRO }) === false, 'regalo: is_official desconocido: no');
ok(isNavidraftGiftEvent({ isOfficial: true, draftStartedAt: null, scheduledFor: FUERA }) === false, 'regalo: oficial fuera: no');

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLOS`);
process.exit(fails === 0 ? 0 : 1);
