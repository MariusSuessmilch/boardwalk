import { t } from '../../../i18n'
import { FONT_SIZES } from '../../core'
import type { AnyShape, ColorName, FillStyle, ShapeType, SizeName } from '../../core'
import type { BoardEditor, EditorStyles, StyleKey } from '../editor/BoardEditor'
import { ARROW_LABEL_SIZES } from '../shapes/arrow'
import { getShapeDef } from '../shapes/defs'
import { GEO_LABEL_SIZES } from '../shapes/geo'
import { NOTE_FONT_SIZES } from '../shapes/note'
import { paletteFor } from '../shapes/palette'

/**
 * Farben der Palette (Kontext-Leiste, Stiloptionen am Werkzeug, Text-Toolbar), 2 × 4: die 8 Farbnamen, die als Notiz
 * und als Linie am deutlichsten auseinanderliegen (kleinster Farbabstand CIEDE2000: Linie 15, Notiz 6,3; die alten 12
 * lagen als Notiz bis auf 1,4 beieinander). Gespeichert bleiben die Namen des alten Boards; Shapes in den übrigen Farben
 * (`violet`, `blue`, `yellow`, `orange`, `white`) sehen aus wie bisher, ihre Farbe steht nur nicht mehr zur Wahl.
 */
export const PANEL_COLORS: readonly ColorName[] = [
	'black',
	'light-red',
	'light-violet',
	'red',
	'grey',
	'light-green',
	'light-blue',
	'green',
]

/**
 * Deutsche Namen je Farbe als Notiz-Füllung bzw. Hervorhebung (`black` = die klassische gelbe Notiz). Jeder Name kommt
 * nur einmal vor, auch für Farben, die nicht mehr zur Wahl stehen (ältere Shapes zeigen sie im Chip).
 */
export const NOTE_LABELS: Record<ColorName, string> = {
	black: t('Yellow', 'Gelb'),
	grey: t('Gray', 'Grau'),
	'light-violet': t('Light pink', 'Hellrosa'),
	violet: 'Pink',
	blue: 'Aqua',
	'light-blue': t('Light turquoise', 'Helltürkis'),
	yellow: 'Mint',
	orange: t('Pale pink', 'Zartrosa'),
	green: t('Turquoise', 'Türkis'),
	'light-green': t('Green', 'Grün'),
	'light-red': t('Coral', 'Koralle'),
	red: t('Rose', 'Rosa'),
	white: t('White', 'Weiß'),
}

/** Deutsche Namen je Farbe als Linie, Text, Form, Pfeil oder Schriftfarbe (jeder Name nur einmal). */
export const LINE_LABELS: Record<ColorName, string> = {
	black: t('Black', 'Schwarz'),
	grey: t('Gray', 'Grau'),
	'light-violet': t('Rose', 'Rosa'),
	violet: 'Pink',
	blue: t('Medium turquoise', 'Mitteltürkis'),
	'light-blue': t('Light turquoise', 'Helltürkis'),
	yellow: t('Turquoise', 'Türkis'),
	orange: 'Flamingo',
	green: t('Dark turquoise', 'Dunkeltürkis'),
	'light-green': t('Green', 'Grün'),
	'light-red': t('Red', 'Rot'),
	red: t('Berry', 'Beere'),
	white: t('White', 'Weiß'),
}

/** Name der Farbe so, wie sie im Kontext aussieht (Notiz-Füllung oder Linie). */
export function colorLabel(color: ColorName, notes: boolean): string {
	return (notes ? NOTE_LABELS : LINE_LABELS)[color] ?? color
}

export const SIZES: readonly SizeName[] = ['s', 'm', 'l', 'xl']
export const SIZE_LABELS: Record<SizeName, string> = { s: 'S', m: 'M', l: 'L', xl: 'XL' }
export const FILLS: readonly FillStyle[] = ['none', 'semi', 'solid']
export const FILL_LABELS: Record<FillStyle, string> = {
	none: t('No fill', 'Keine Füllung'),
	semi: t('Half filled', 'Halb gefüllt'),
	solid: t('Filled', 'Gefüllt'),
}

/** Stile, die ein Werkzeug für neue Shapes nutzt (Stiloptionen am Werkzeug, solange nichts ausgewählt ist). */
export const TOOL_STYLES: Record<string, readonly StyleKey[]> = {
	note: ['color', 'size'],
	'note-pad': ['color', 'size'],
	text: ['color', 'size'],
	draw: ['color', 'size'],
	rectangle: ['color', 'size', 'fill'],
	ellipse: ['color', 'size', 'fill'],
	arrow: ['color', 'size'],
}

/** Farbfeld: Notes zeigen ihre Füllfarbe (black = klassisches Gelb), alles andere die Linienfarbe. */
export function swatch(color: ColorName, notes: boolean): string {
	const entry = paletteFor(color)
	return notes ? entry.noteFill : entry.solid
}

export type StyleValue<K extends StyleKey> = EditorStyles[K] | 'gemischt'

/** Wert eines Stils für das Panel: aus der Auswahl (gemeinsam oder gemischt), sonst der Stil für neue Shapes. */
export function styleValue<K extends StyleKey>(
	editor: BoardEditor,
	shapes: readonly AnyShape[],
	key: K,
): StyleValue<K> {
	const values = new Set<unknown>()
	for (const s of shapes) {
		if (getShapeDef(s)?.styles.includes(key)) values.add((s.props as Record<string, unknown>)[key])
	}
	if (values.size === 0) return editor.styles[key]
	if (values.size > 1) return 'gemischt'
	return [...values][0] as EditorStyles[K]
}

/** Schriftgrößen (Seiten- bzw. Note-Einheiten) je Stilgröße für den Text einer Shape. */
export function fontSizesFor(type: ShapeType | undefined): Record<SizeName, number> {
	if (type === 'note' || type === 'note-pad') return NOTE_FONT_SIZES
	if (type === 'geo') return GEO_LABEL_SIZES
	if (type === 'arrow') return ARROW_LABEL_SIZES
	return FONT_SIZES
}
