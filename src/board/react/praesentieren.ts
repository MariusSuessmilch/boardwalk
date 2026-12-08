/**
 * Schalter für „Präsentieren“ (alle folgen mir) samt Bühne.
 * - Seit 16.10.2026 auf Wunsch des Nutzers aus: kein Knopf, kein Broadcast-Folgen, keine Bühne.
 * - Der Code bleibt bestehen.
 * - Einschalten mit `VITE_BOARD_PRAESENTIEREN=1` beim Build bzw. beim Start des Dev-Servers.
 */
export const PRAESENTIEREN = import.meta.env.VITE_BOARD_PRAESENTIEREN === '1'
