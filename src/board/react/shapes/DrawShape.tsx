import { memo, useMemo, useSyncExternalStore } from 'react'
import { useBoard } from '../editor/context'
import { shapeAttrs } from './attrs'
import { drawStrokeSize, freehandPath } from './draw'
import { paletteFor } from './palette'
import type { ShapeViewProps } from './views'

function pointsBox(points: readonly number[]) {
	let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
	for (let i = 0; i + 1 < points.length; i += 2) {
		minX = Math.min(minX, points[i])
		maxX = Math.max(maxX, points[i])
		minY = Math.min(minY, points[i + 1])
		maxY = Math.max(maxY, points[i + 1])
	}
	if (minX === Infinity) return { x: 0, y: 0, w: 0, h: 0 }
	return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/**
 * Freihand-Strich als gefüllter SVG-Umriss (perfect-freehand). Während der eigene Strich entsteht, kommen die
 * Punkte direkt aus dem flüchtigen Editor-Zustand (jede Bewegung), der Store bekommt sie nur gedrosselt.
 */
export const DrawShape = memo(function DrawShape({ shape, erasing }: ShapeViewProps<'draw'>) {
	const editor = useBoard()
	const live = useSyncExternalStore(editor.subscribeLive, () => {
		const draw = editor.getLive().draw
		return draw && draw.id === shape.id ? draw.points : null
	})
	const points = live ?? shape.props.points
	const complete = live ? false : shape.props.isComplete
	const { color, size } = shape.props
	const path = useMemo(() => freehandPath(points, size, complete), [points, size, complete])
	const box = useMemo(() => pointsBox(points), [points])
	const pad = drawStrokeSize(size)
	const view = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad }
	return (
		<svg
			className="board-shape board-draw"
			{...shapeAttrs(shape.id, false, erasing)}
			style={{ left: shape.x + view.x, top: shape.y + view.y, width: view.w, height: view.h }}
			viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
			aria-hidden="true"
		>
			<path d={path} fill={paletteFor(color).solid} />
		</svg>
	)
})
