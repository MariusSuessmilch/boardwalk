import type { ColorName } from '../../core'

export interface PaletteEntry {
	/** Linien, Text, Formen (Etappe 5) */
	solid: string
	/** Hintergrund einer Note */
	noteFill: string
	/** Text auf einer Note */
	noteText: string
}

const DARK = '#212121'

/**
 * Farbnamen (wie im alten Board) → CI-Farben. Die Werte entsprechen der angepassten Palette des alten Boards
 * (src/App.tsx): Blau-/Gelb-/Grüntöne laufen auf CI-Teal, Violett/Orange/Rot auf CI-Pink. `black` ist die
 * klassische gelbe Haftnotiz (Standardfarbe neuer Notes, wie heute).
 */
export const PALETTE: Record<ColorName, PaletteEntry> = {
	black: { solid: DARK, noteFill: '#fce19c', noteText: DARK },
	grey: { solid: '#9fa8b2', noteFill: '#c0cad3', noteText: DARK },
	'light-violet': { solid: '#eea4c5', noteFill: '#f9dce9', noteText: DARK },
	violet: { solid: '#db73a6', noteFill: '#f5d0e2', noteText: DARK },
	blue: { solid: '#5db8b5', noteFill: '#c8ebe9', noteText: DARK },
	'light-blue': { solid: '#9fd8d6', noteFill: '#d8f0ef', noteText: DARK },
	yellow: { solid: '#87cdcb', noteFill: '#d0efee', noteText: DARK },
	orange: { solid: '#e88aaf', noteFill: '#f7d5e5', noteText: DARK },
	green: { solid: '#4da8a5', noteFill: '#b8e0de', noteText: DARK },
	'light-green': { solid: '#4cb05e', noteFill: '#98d08a', noteText: DARK },
	'light-red': { solid: '#f87777', noteFill: '#f7a5a1', noteText: DARK },
	red: { solid: '#c95a8a', noteFill: '#eec4d8', noteText: DARK },
	white: { solid: '#ffffff', noteFill: '#ffffff', noteText: DARK },
}

export function paletteFor(color: string): PaletteEntry {
	return PALETTE[color as ColorName] ?? PALETTE.black
}
