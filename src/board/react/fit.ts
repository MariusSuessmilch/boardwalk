import type { Insets, Size } from '../core'

/**
 * Ränder beim Einpassen einer Folie (Bildschirm-px), damit sie frei von den Panels steht: oben Kopf-Panel und Panel
 * oben rechts (16 + 44 px) plus Luft, unten Folien-Navigation und Zoom-Leiste, seitlich die Werkzeugleiste links
 * (16 + 44 px) plus Luft, rechts gleich viel, damit die Folie mittig bleibt.
 */
export const FIT_INSETS: Insets = { top: 104, right: 96, bottom: 84, left: 96 }
/** Touch: Panels 52 statt 44 px hoch (chrome.css, `pointer: coarse`). */
export const FIT_INSETS_TOUCH: Insets = { top: 112, right: 96, bottom: 92, left: 96 }

/** Bis zu dieser Breite (Smartphone hochkant) liegen die Werkzeuge als Reihe über der Navigation (chrome.css). */
export const FIT_NARROW_MAX = 600
/** Bis zu dieser Höhe (Smartphone quer) rückt die Folie dicht an die Panels. */
export const FIT_LOW_MAX = 480
/** Rand und Abstand der Panels (chrome.css `--ui-gap`) und Höhe der Werkzeug-Reihe (`--ui-bar`; Maus, Touch). */
const UI_GAP = 16
const TOOL_ROW = 44
const TOOL_ROW_TOUCH = 52
/** Rand, zwei Spalten Werkzeuge und Luft */
const LOW_SIDE = UI_GAP + 100 + 8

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

/** In niedrigen Fenstern stehen die Werkzeuge in zwei Spalten (chrome.css, dieselben Höhen). */
const twoColumnTools = (height: number, coarse: boolean) => height <= (coarse ? 710 : 610)

/**
 * Ränder fürs Einpassen bei dieser Bildgröße. Mit `leitfaden` rückt die Folie links neben das Leitfaden-Panel; bliebe
 * dafür weniger als die halbe Breite, liegt sie wie ohne Leitfaden (schmale Fenster, dort deckt er ohnehin fast alles).
 */
export function fitInsets(viewport: Size, { coarse, leitfaden }: FitOptions): Insets {
	let base = coarse ? FIT_INSETS_TOUCH : FIT_INSETS
	if (viewport.w <= FIT_NARROW_MAX) {
		const bottom = base.bottom + (coarse ? TOOL_ROW_TOUCH : TOOL_ROW) + 8
		return { ...base, left: UI_GAP, right: UI_GAP, bottom }
	}
	if (twoColumnTools(viewport.h, coarse)) {
		const bar = UI_GAP + (coarse ? TOOL_ROW_TOUCH : TOOL_ROW) + 8
		base = { ...base, left: LOW_SIDE, right: LOW_SIDE }
		if (viewport.h <= FIT_LOW_MAX) return { ...base, top: bar, bottom: bar }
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
