/**
 * Reglas de presentación de temporadas, sin acceso a datos (se prueban con node: app/scripts/season-display.test.mjs).
 */

import type { SeasonKind } from './seasonColors';

/** Días, desde el inicio de la temporada activa, en los que la anterior sigue a mano en el box de Ranking. */
export const PREVIOUS_SEASON_BUTTON_DAYS = 21;

export const PRESEASON_LABEL = 'Pretemporada General';

type SeasonLike = {
  season_id: string;
  starts_at: string;
  ends_at: string | null;
  phase: string;
  closed_at: string | null;
};

/**
 * La temporada inmediatamente anterior a la activa, mientras dure la ventana de PREVIOUS_SEASON_BUTTON_DAYS; si no, null.
 * "Inmediatamente": termina justo cuando arranca la activa. Si el grupo no tiene esa temporada, no se muestra otra más vieja.
 */
export function previousSeasonToHighlight<T extends SeasonLike>(seasons: T[], now = Date.now()): T | null {
  const current = seasons.find((s) => s.phase === 'active');
  if (!current) return null;
  const start = new Date(current.starts_at).getTime();
  if (now >= start + PREVIOUS_SEASON_BUTTON_DAYS * 24 * 60 * 60 * 1000) return null;
  return seasons.find((s) => s.ends_at != null && new Date(s.ends_at).getTime() === start) ?? null;
}

export type SeasonStatus = 'finished' | 'pending';

/**
 * "Finalizada" si no le quedan eventos pendientes; "Pendiente" si le quedan. Una temporada ya cerrada es Finalizada
 * aunque el cierre haya sido forzado (sus eventos inconclusos quedaron congelados). null: no se pudo averiguar.
 */
export function seasonStatus(season: { closed_at: string | null }, unfinishedCount: number | null): SeasonStatus | null {
  if (season.closed_at != null) return 'finished';
  if (unfinishedCount == null) return null;
  return unfinishedCount === 0 ? 'finished' : 'pending';
}

export type CalendarEntry = { starts_at: string; name: string; kind: SeasonKind };

export type SeasonSection<E> = {
  key: string;
  title: string;
  /** null en la pretemporada. */
  kind: SeasonKind | null;
  /** "Sep – Dic 2026"; null en la pretemporada. */
  period: string | null;
  data: E[];
};

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/** Meses que abarca una temporada, en hora de Buenos Aires (UTC-3 fijo). endMs es exclusivo (inicio de la siguiente). */
export function formatSeasonPeriod(startMs: number, endMs: number | null): string {
  const ba = (ms: number) => new Date(ms - 3 * 60 * 60 * 1000);
  const from = ba(startMs);
  const start = `${MONTHS[from.getUTCMonth()]} ${from.getUTCFullYear()}`;
  if (endMs == null) return `Desde ${start}`;
  const to = ba(endMs - 1);
  const end = `${MONTHS[to.getUTCMonth()]} ${to.getUTCFullYear()}`;
  return from.getUTCFullYear() === to.getUTCFullYear() ? `${MONTHS[from.getUTCMonth()]} – ${end}` : `${start} – ${end}`;
}

/**
 * Agrupa eventos por temporada, la más reciente arriba y "Pretemporada General" al final. La temporada sale de
 * draft_started_at (igual que v_event_season) y, si el evento no arrancó, de scheduled_for. Dentro de cada grupo
 * se respeta el orden recibido.
 */
export function groupEventsBySeason<E extends { scheduled_for: string; draft_started_at: string | null }>(
  events: E[],
  calendar: CalendarEntry[]
): SeasonSection<E>[] {
  const cuts = calendar
    .map((c) => ({ at: new Date(c.starts_at).getTime(), name: c.name, kind: c.kind }))
    .sort((a, b) => b.at - a.at);
  const groups = new Map<number, SeasonSection<E>>();
  for (const event of events) {
    const when = new Date(event.draft_started_at ?? event.scheduled_for).getTime();
    const index = cuts.findIndex((c) => c.at <= when);
    const cut = index >= 0 ? cuts[index] : undefined;
    const at = cut?.at ?? Number.NEGATIVE_INFINITY;
    let group = groups.get(at);
    if (!group) {
      group = {
        key: cut ? String(cut.at) : 'preseason',
        title: cut?.name ?? PRESEASON_LABEL,
        kind: cut?.kind ?? null,
        // cuts va de más nueva a más vieja: la siguiente en el tiempo es la anterior en el arreglo.
        period: cut ? formatSeasonPeriod(cut.at, cuts[index - 1]?.at ?? null) : null,
        data: [],
      };
      groups.set(at, group);
    }
    group.data.push(event);
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([, group]) => group);
}

/** Días antes del fin en los que el botón de la temporada activa avisa cuánto falta. */
export const SEASON_CLOSING_NOTICE_DAYS = 21;

/**
 * "En curso", y en los últimos SEASON_CLOSING_NOTICE_DAYS "En curso · cierra en X días / mañana / hoy". Cuenta días
 * calendario de Buenos Aires hasta el último día de la temporada (endsAt es exclusivo: inicio de la siguiente).
 */
export function activeSeasonSubtitle(endsAt: string | null, now = Date.now()): string {
  if (endsAt == null) return 'En curso';
  const day = (ms: number) => Math.floor((ms - 3 * 60 * 60 * 1000) / (24 * 60 * 60 * 1000));
  const left = day(new Date(endsAt).getTime() - 1) - day(now);
  if (left < 0 || left > SEASON_CLOSING_NOTICE_DAYS) return 'En curso';
  return `En curso · cierra ${left === 0 ? 'hoy' : left === 1 ? 'mañana' : `en ${left} días`}`;
}

/** Primavera 2026, la primera temporada con logros (misma fecha en que arranca achievement_window(), 0121). */
const FIRST_ACHIEVEMENTS_SEASON_START = '2026-09-21T00:00:00-03:00';

export function seasonHasAchievements(startsAt: string): boolean {
  return new Date(startsAt).getTime() >= new Date(FIRST_ACHIEVEMENTS_SEASON_START).getTime();
}
