/**
 * Ventana Navidraft (lógica pura, sin acceso a datos). Espeja a navidraft_window_contains / is_navidraft_event (migración 0178).
 *
 * Un evento es navideño si su fecha efectiva cae entre el 20 y el 30 de diciembre INCLUSIVE, hora de Buenos Aires, de cualquier año
 * (rango [20/12 00:00, 31/12 00:00)). Fecha efectiva = draft_started_at, y si todavía no arrancó el draft, scheduled_for. Argentina no
 * tiene horario de verano (desde 2009): Buenos Aires es UTC-3 todo el año, así que el día local sale restando 3 h al instante (no
 * depende de la zona horaria del dispositivo).
 *
 * Dos preguntas distintas:
 *   - isNavidraftFestiveEvent: ¿lleva la decoración (adorno de avatares, ruleta de mesa)? Vale para cualquier evento, también sandbox.
 *   - isNavidraftGiftEvent: ¿puede dar el regalo? Además exige que el evento sea OFICIAL (is_official).
 */

type DateInput = string | number | Date | null | undefined;

const BA_OFFSET_MS = 3 * 60 * 60 * 1000;
const DEC = 11; // getUTCMonth(): diciembre
const FIRST_DAY = 20;
const LAST_DAY = 30;

function toMs(v: DateInput): number | null {
  if (v == null || v === '') return null;
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

/** ¿El instante cae entre el 20/12 00:00 y el 31/12 00:00 (exclusivo) de Buenos Aires, de cualquier año? */
export function isNavidraftWindow(ts: DateInput): boolean {
  const ms = toMs(ts);
  if (ms == null) return false;
  const local = new Date(ms - BA_OFFSET_MS);
  const day = local.getUTCDate();
  return local.getUTCMonth() === DEC && day >= FIRST_DAY && day <= LAST_DAY;
}

/** coalesce(draft_started_at, scheduled_for): con el draft arrancado manda esa fecha; antes, la programada. */
export function navidraftEffectiveDate(input: { draftStartedAt?: DateInput; scheduledFor?: DateInput }): DateInput {
  const started = input.draftStartedAt;
  return started == null || started === '' ? input.scheduledFor : started;
}

/** Decoración navideña (adorno, ruleta): solo la ventana, sin mirar si el evento es oficial. */
export function isNavidraftFestiveEvent(input: { draftStartedAt?: DateInput; scheduledFor?: DateInput }): boolean {
  return isNavidraftWindow(navidraftEffectiveDate(input));
}

/** Evento que puede dar el regalo: la ventana y además OFICIAL. */
export function isNavidraftGiftEvent(input: {
  isOfficial: boolean | null | undefined;
  draftStartedAt?: DateInput;
  scheduledFor?: DateInput;
}): boolean {
  return input.isOfficial === true && isNavidraftFestiveEvent(input);
}
