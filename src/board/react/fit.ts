import type { Insets, Size } from '../core'

/**
 * Ränder beim Einpassen einer Folie (Bildschirm-px), damit sie frei von den Panels steht: oben Kopf-Panel und Panel
 * oben rechts (16 + 44 px) plus Luft, unten Folien-Navigation und Zoom-Leiste, seitlich die Werkzeugleiste links
 * (16 + 44 px) plus Luft, rechts gleich viel, damit die Folie mittig bleibt.
 */
export const FIT_INSETS: Insets = { top: 104, right: 96, bottom: 84, left: 96 }
/** Touch: Panels 52 statt 44 px hoch (chrome.css, `pointer: coarse`). */
export const FIT_INSETS_TOUCH: Insets = { top: 112, right: 96, bottom: 92, left: 96 }

/** Bis zu dieser Breite (Smartphone hochkant) hält das Einpassen seitlich nur die Werkzeugleiste links frei. */
export const FIT_NARROW_MAX = 600
/** Rand und Abstand der Panels (chrome.css `--ui-gap`) und Breite der Werkzeugleiste (Maus, Touch). */
const UI_GAP = 16
const TOOLBAR_WIDTH = 44
const TOOLBAR_WIDTH_TOUCH = 52

/** Leitfaden-Panel rechts (leitfaden.css): Breite, schmaler bis 1320 px Fensterbreite. */
export const LEITFADEN_WIDTH = 360
export const LEITFADEN_WIDTH_NARROW = 330
export const LEITFADEN_NARROW_MAX = 1320
/** Luft zwischen Folie und Leitfaden. */
export const LEITFADEN_FIT_GAP = 32

export interface FitOptions {
	/** Touch-Bedienung (`pointer: coarse`): größere Panels */
	coarse: boolean
	/** Rechts den offenen Leitfaden freihalten */
	leitfaden: boolean
}

/**
 * Ränder fürs Einpassen bei dieser Bildgröße. Mit `leitfaden` rückt die Folie links neben das Leitfaden-Panel; bliebe
 * dafür weniger als die halbe Breite, liegt sie wie ohne Leitfaden (schmale Fenster, dort deckt er ohnehin fast alles).
 */
export function fitInsets(viewport: Size, { coarse, leitfaden }: FitOptions): Insets {
	const base = coarse ? FIT_INSETS_TOUCH : FIT_INSETS
	if (viewport.w <= FIT_NARROW_MAX) {
		const toolbar = coarse ? TOOLBAR_WIDTH_TOUCH : TOOLBAR_WIDTH
		return { ...base, left: UI_GAP + toolbar + 8, right: UI_GAP }
	}
	if (!leitfaden) return base
	const width = viewport.w <= LEITFADEN_NARROW_MAX ? LEITFADEN_WIDTH_NARROW : LEITFADEN_WIDTH
	const right = Math.max(base.right, UI_GAP + width + LEITFADEN_FIT_GAP)
	if (viewport.w - base.left - right < viewport.w / 2) return base
	return { ...base, right }
}

/** Touch-Bedienung wie in den CSS-Regeln `@media (pointer: coarse)`. */
export function isCoarsePointer(): boolean {
	return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
		? window.matchMedia('(pointer: coarse)').matches
		: false
}
