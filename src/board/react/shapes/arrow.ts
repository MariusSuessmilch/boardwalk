import { isArrowBinding, PAGE_UNIT, STROKE_WIDTHS } from '../../core'
import type { ArrowTerminal, SizeName } from '../../core'
import type { ShapeDef } from './defs'

/** Schriftgröße der Pfeil-Beschriftung je Stilgröße (Seiten-Einheiten). */
export const ARROW_LABEL_SIZES: Record<SizeName, number> = {
	s: 18 * PAGE_UNIT,
	m: 20 * PAGE_UNIT,
	l: 24 * PAGE_UNIT,
	xl: 28 * PAGE_UNIT,
}

/** Länge der Pfeilspitze je Stilgröße. */
export function arrowHeadLength(size: SizeName): number {
	return Math.max(STROKE_WIDTHS[size] * 4, 10 * PAGE_UNIT)
}

const scaleTerminal = (t: ArrowTerminal, sx: number, sy: number): ArrowTerminal =>
	isArrowBinding(t) ? t : { x: t.x * sx, y: t.y * sy }

/** Gerader Pfeil; gebundene Enden folgen ihren Ziel-Shapes, freie Enden skalieren mit. */
export const arrowDef: ShapeDef<'arrow'> = {
	type: 'arrow',
	aspectLocked: false,
	editable: true,
	styles: ['color', 'size'],
	resize: (shape, sx, sy) => ({
		props: {
			start: scaleTerminal(shape.props.start, sx, sy),
			end: scaleTerminal(shape.props.end, sx, sy),
		},
	}),
}
