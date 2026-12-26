/**
 * Color de acento por estación (season_calendar.kind). Cada una tiene un valor por modo, de la misma familia: más
 * oscuro sobre fondo claro y más claro sobre fondo oscuro. Sin kind (Pretemporada General): gris neutro.
 * Es para elementos gráficos (barras, filetes); el test verifica 3:1 contra el fondo.
 */
export type SeasonKind = 'spring' | 'summer' | 'autumn' | 'winter';

const ACCENTS: Record<SeasonKind | 'none', { light: string; dark: string }> = {
  spring: { light: '#2e7d46', dark: '#5cc281' },
  summer: { light: '#9b2335', dark: '#e0606f' },
  autumn: { light: '#b35c0a', dark: '#eb9a46' },
  winter: { light: '#2a7d9c', dark: '#8dd3ec' },
  none: { light: '#7b818c', dark: '#8b939e' },
};

export function seasonAccentColor(kind: SeasonKind | null | undefined, colorScheme: 'light' | 'dark'): string {
  return ACCENTS[kind ?? 'none'][colorScheme];
}

/** Puntito del wrap sin ver: violeta intenso, de mayor jerarquía que el rojo de los logros. */
export const RECAP_DOT_COLOR = '#7c3aed';

export type ColorScheme = 'light' | 'dark';

/** Sistema "marco y filete": filete = color grueso de la izquierda, frame = borde, ink = título y subtítulo. */
export type SeasonButtonColors = { stripe: string; frame: string; ink: string };

export const SEASON_BUTTON_COLORS: Record<SeasonKind, Record<ColorScheme, SeasonButtonColors>> = {
  // Brote y bosque (dos verdes).
  spring: {
    light: { stripe: '#1f5c34', frame: '#7fbf8f', ink: '#1f5c34' },
    dark: { stripe: '#8fe0ab', frame: '#37784f', ink: '#8fe0ab' },
  },
  // Bordó y coral.
  summer: {
    light: { stripe: '#d9542f', frame: '#9b2335', ink: '#9b2335' },
    dark: { stripe: '#ff8a5c', frame: '#b8495a', ink: '#f08590' },
  },
  // Hoja y dorado.
  autumn: {
    light: { stripe: '#a8461b', frame: '#d99a1e', ink: '#8c3a15' },
    dark: { stripe: '#e8743f', frame: '#c99a36', ink: '#f0a277' },
  },
  // Glaciar (dos celestes).
  winter: {
    light: { stripe: '#1f6a86', frame: '#9fd3e6', ink: '#1f6a86' },
    dark: { stripe: '#c4ecf8', frame: '#3d7f99', ink: '#aee0f1' },
  },
};
