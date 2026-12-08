import { boxCenter, boxContainsPoint } from '../../core'
import type { Box } from '../../core'
import type { KeyInput } from '../editor/types'

/** Was die Pfeiltasten-Navigation vom Editor-Zustand braucht. */
export interface NavigationEditorState {
	selectedIds: readonly string[]
	editingId: string | null
}

/**
 * ←/→ blättern durch die Frames, solange nichts ausgewählt ist und nicht editiert wird. Mit Auswahl
 * verschieben die Pfeiltasten weiter die Shapes (Editor), mit Cmd/Strg/Alt bleiben sie Kürzel.
 * Rückgabe: Richtung oder `null` (Taste geht an den Editor).
 */
export function arrowNavigation(key: KeyInput, state: NavigationEditorState): -1 | 1 | null {
	if (key.metaKey || key.ctrlKey || key.altKey) return null
	if (key.key !== 'ArrowLeft' && key.key !== 'ArrowRight') return null
	if (state.editingId !== null || state.selectedIds.length > 0) return null
	return key.key === 'ArrowRight' ? 1 : -1
}

/**
 * Nächster ansteuerbarer Frame ab `from` (−1 = Übersicht) in Richtung `dir`; `blocked(i)` überspringt
 * (ausgeblendete Frames für Teilnehmer). `null` = es gibt keinen.
 */
export function stepFrame(
	count: number,
	from: number,
	dir: -1 | 1,
	blocked: (index: number) => boolean,
): number | null {
	for (let i = from + dir; i >= 0 && i < count; i += dir) {
		if (!blocked(i)) return i
	}
	return null
}

/** Anteil der Bildbreite bzw. -höhe, den ein Frame mindestens füllt, um als „aktuelle Folie“ zu gelten. */
export const FOCUS_MIN_FILL = 0.5

/**
 * Frame, der das Bild beherrscht: enthält die Bildmitte und füllt mindestens `minFill` der Bildbreite oder
 * -höhe (alles in Seiten-Koordinaten). −1 = keiner (Übersicht, Zwischenraum).
 */
export function focusedFrame(frames: readonly Box[], view: Box, minFill = FOCUS_MIN_FILL): number {
	const center = boxCenter(view)
	return frames.findIndex(
		(f) => boxContainsPoint(f, center) && (f.w >= view.w * minFill || f.h >= view.h * minFill),
	)
}
