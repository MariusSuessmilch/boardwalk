import { boxCenter, boxContainsPoint, getShapePageBounds, getShapePagePosition } from './geometry'
import type { BoardStore } from './store'
import type { FrameBox, Vec } from './types'

/** Frame unter dem Punkt; bei Überlappung der zuletzt gezeichnete (letzter im Array). */
export function getFrameAt(frames: readonly FrameBox[], point: Vec): FrameBox | undefined {
	for (let i = frames.length - 1; i >= 0; i--) {
		if (boxContainsPoint(frames[i], point)) return frames[i]
	}
	return undefined
}

/**
 * Ordnet Shapes dem Frame unter ihrem Mittelpunkt zu (sonst der Seite) und rechnet die
 * Koordinaten um, sodass die Position auf der Seite gleich bleibt. Nach Erstellen und Ziehen aufrufen.
 */
export function updateParents(
	store: BoardStore,
	ids: Iterable<string>,
	frames: readonly FrameBox[],
) {
	const ctx = { frames, shapes: store }
	store.transact(() => {
		for (const id of ids) {
			const shape = store.get(id)
			if (!shape) continue
			const frame = getFrameAt(frames, boxCenter(getShapePageBounds(shape, ctx)))
			const parentId = frame?.id ?? null
			if (parentId === shape.parentId) continue
			const page = getShapePagePosition(shape, frames)
			store.update(id, { parentId, x: page.x - (frame?.x ?? 0), y: page.y - (frame?.y ?? 0) })
		}
	})
}
