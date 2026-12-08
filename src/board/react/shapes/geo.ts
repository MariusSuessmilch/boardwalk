import { PAGE_UNIT } from '../../core'
import type { ColorName, FillStyle, GeoKind, GeoProps, SizeName } from '../../core'
import { emptyDoc } from '../richtext/doc'
import type { ShapeDef } from './defs'

/** Kantenlänge einer per Klick (ohne Ziehen) gesetzten Form. */
export const GEO_DEFAULT_SIZE = 100 * PAGE_UNIT
/** Schriftgröße des Texts in einer Form je Stilgröße (Seiten-Einheiten). */
export const GEO_LABEL_SIZES: Record<SizeName, number> = {
	s: 18 * PAGE_UNIT,
	m: 22 * PAGE_UNIT,
	l: 26 * PAGE_UNIT,
	xl: 32 * PAGE_UNIT,
}
/** Innenabstand des Texts in einer Form. */
export const GEO_PADDING = 12 * PAGE_UNIT

export function newGeoProps(
	geo: GeoKind,
	w: number,
	h: number,
	color: ColorName,
	size: SizeName,
	fill: FillStyle,
): GeoProps {
	return { geo, w, h, color, fill, size, richText: emptyDoc() }
}

/** Rechteck/Ellipse mit Füllung und optionalem Text (Doppelklick). */
export const geoDef: ShapeDef<'geo'> = {
	type: 'geo',
	aspectLocked: false,
	editable: true,
	styles: ['color', 'size', 'fill'],
	resize: (shape, sx, sy) => ({
		props: { w: Math.max(1, shape.props.w * sx), h: Math.max(1, shape.props.h * sy) },
	}),
}
