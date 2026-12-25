/** Helpers puros del premio de Navidraft al inscribirse (0181). Sin imports de supabase para poder probarlos con node. */

export type PickKind = 'pick_pokemon' | 'pick_festive';

export type PickCandidate = {
  avatar_id: string;
  name: string;
  is_shiny: boolean;
  storage_path: string;
  storage_path_shiny: string | null;
  reward_kind: PickKind;
};

export function isPickKind(v: unknown): v is PickKind {
  return v === 'pick_pokemon' || v === 'pick_festive';
}

export function pickTitle(kind: PickKind): string {
  return kind === 'pick_festive' ? 'Elegí tu no-pokemón de hoy' : 'Elegí tu pokemón de hoy';
}

/** Ruta del sprite a mostrar de una candidata: la shiny si salió shiny y existe. */
export function candidateSpritePath(c: Pick<PickCandidate, 'is_shiny' | 'storage_path' | 'storage_path_shiny'>): string {
  return c.is_shiny && c.storage_path_shiny ? c.storage_path_shiny : c.storage_path;
}

/** Disposición de la cara del 5 de un dado: esquinas + centro. Fracciones (0..1) del lado del tablero, centro del sprite. */
export const DIE_FIVE_POSITIONS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 0.18, y: 0.18 },
  { x: 0.82, y: 0.18 },
  { x: 0.5, y: 0.5 },
  { x: 0.18, y: 0.82 },
  { x: 0.82, y: 0.82 },
];

/**
 * Posición (px, esquina sup-izq) de la candidata i en un tablero cuadrado de lado `board` con sprites de lado `size`.
 * `inset` = distancia de las esquinas al borde (fracción del lado); más chico = más separadas del centro.
 */
export function diePosition(i: number, board: number, size: number, inset = 0.18): { left: number; top: number } {
  const base = DIE_FIVE_POSITIONS[i % DIE_FIVE_POSITIONS.length];
  const f = (v: number) => (v === 0.5 ? 0.5 : v < 0.5 ? inset : 1 - inset);
  return { left: Math.round(f(base.x) * board - size / 2), top: Math.round(f(base.y) * board - size / 2) };
}

/** Tamaños del modal de elegir: Pokémon 96 máx (30 % del tablero); festivos ~1.3x (125 máx) con las esquinas más separadas. */
export function pickLayout(kind: PickKind, winW: number): { board: number; sprite: number; inset: number } {
  if (kind === 'pick_festive') {
    const board = Math.max(200, Math.min(winW - 72, 360));
    return { board, sprite: Math.min(125, Math.floor(board * 0.36)), inset: 0.14 };
  }
  const board = Math.max(200, Math.min(winW - 88, 320));
  return { board, sprite: Math.min(96, Math.floor(board * 0.3)), inset: 0.18 };
}

/**
 * Grados totales de giro de la moneda (eje horizontal) para que termine mostrando la cara pedida.
 * Cara = versión normal (0 o múltiplo de 360), cruz = la shiny (180 + múltiplo de 360).
 */
export function coinTargetDegrees(showShiny: boolean, fullTurns = 4): number {
  return fullTurns * 360 + (showShiny ? 180 : 0);
}

/** Pregunta de confirmación al tocar una candidata. */
export function pickConfirmTitle(name: string): string {
  return `¿Elegir a ${name}?`;
}
