/** Bedienung: Schwellen in Bildschirm-px (werden je nach Zoom in Seiten-Einheiten umgerechnet). */

/** Ab dieser Bewegung wird aus einem Klick ein Ziehen. */
export const DRAG_DISTANCE_PX = 4
/** Toleranz beim Treffer-Test von Shapes. */
export const HIT_TOLERANCE_PX = 4
/** Versatz einer Kopie bei Cmd+D. */
export const DUPLICATE_OFFSET_PX = 16
/** Pfeiltasten verschieben um so viele Pixel, mit Shift um das Zehnfache. */
export const NUDGE_PX = 1
export const NUDGE_SHIFT_FACTOR = 10

/** Text-Änderungen gehen gebündelt höchstens so oft (ms) in den Store, beim Verlassen sofort. */
export const TEXT_COMMIT_MS = 300
/**
 * Bearbeitungssperre: So lange (ms) ohne Eingabe gilt sie noch, danach dürfen andere den Text bearbeiten (eine offen
 * vergessene Bearbeitung sperrt nicht dauerhaft). Die nächste Eingabe sperrt wieder.
 */
export const EDIT_LOCK_IDLE_MS = 120_000

/** Stift: Punkte gehen gebündelt höchstens so oft (ms) in den Store (Sync), beim Loslassen sofort. */
export const DRAW_SYNC_MS = 200
/**
 * Ziehen, Skalieren, Aufspannen (Formen, Pfeile): lokal folgt die Shape jeder Bewegung, in den Store (und damit zu
 * den anderen) geht der Zwischenstand höchstens so oft (ms), der Endstand beim Loslassen.
 */
export const GESTURE_SYNC_MS = 100
/** Stift: neuer Punkt erst ab so viel Bewegung (Bildschirm-px). */
export const DRAW_MIN_STEP_PX = 1
/** Radierer: Abtastabstand entlang der Zeigerbahn (Bildschirm-px). */
export const ERASER_STEP_PX = 4
/** Pfeil: kürzer (Bildschirm-px) und ohne Andocken wird er beim Loslassen verworfen. */
export const ARROW_MIN_LENGTH_PX = 8
