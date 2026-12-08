import { getStroke } from 'perfect-freehand'
import { STROKE_WIDTHS } from '../../core'
import type { SizeName } from '../../core'
import type { ShapeDef } from './defs'

/** Durchmesser des Freihand-Strichs je Stilgröße (Seiten-Einheiten). */
export function drawStrokeSize(size: SizeName): number {
	return STROKE_WIDTHS[size] * 1.8
}

/**
 * Umriss eines Freihand-Strichs (perfect-freehand) als SVG-Pfad. `points` flach [x0, y0, x1, y1, …];
 * ohne Druckdaten simuliert perfect-freehand den Druck aus der Geschwindigkeit.
 */
export function freehandPath(points: readonly number[], size: SizeName, complete: boolean): string {
	const input: [number, number][] = []
	for (let i = 0; i + 1 < points.length; i += 2) input.push([points[i], points[i + 1]])
	if (input.length === 0) return ''
	const outline = getStroke(input, {
		size: drawStrokeSize(size),
		thinning: 0.5,
		smoothing: 0.5,
		streamline: 0.5,
		simulatePressure: true,
		last: complete,
	})
	return outlineToPath(outline)
}

const f = (n: number) => Math.round(n * 100) / 100

/** Geschlossener Pfad durch die Umrisspunkte, geglättet über Mittelpunkte (quadratische Kurven). */
function outlineToPath(outline: number[][]): string {
	const n = outline.length
	if (n === 0) return ''
	if (n < 3) {
		const [x, y] = outline[0]
		return `M${f(x)} ${f(y)}Z`
	}
	const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
	const start = mid(outline[n - 1], outline[0])
	let d = `M${f(start[0])} ${f(start[1])}`
	for (let i = 0; i < n; i++) {
		const p = outline[i]
		const m = mid(p, outline[(i + 1) % n])
		d += `Q${f(p[0])} ${f(p[1])} ${f(m[0])} ${f(m[1])}`
	}
	return `${d}Z`
}

/** Zeichnung: Punkte relativ zur Position; Skalieren streckt die Punkte. */
export const drawDef: ShapeDef<'draw'> = {
	type: 'draw',
	aspectLocked: false,
	editable: false,
	styles: ['color', 'size'],
	resize: (shape, sx, sy) => ({
		props: { points: shape.props.points.map((v, i) => (i % 2 === 0 ? v * sx : v * sy)) },
	}),
}
