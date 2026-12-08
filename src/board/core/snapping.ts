import type { Box, Vec } from './types'

export const SNAP_DISTANCE_PX = 8

/** Hilfslinie in Seitenkoordinaten. */
export interface SnapLine {
	from: Vec
	to: Vec
}

export interface SnapResult {
	/** Versatz in Seiten-Einheiten, der auf die bewegte Box addiert wird. */
	offset: Vec
	lines: SnapLine[]
}

type Axis = 'x' | 'y'

/**
 * Rastet die bewegte Box an Kanten und Mittelpunkten der Ziele (Shapes, Frames) ein,
 * je Achse an den nächsten Treffer innerhalb `thresholdPx` Bildschirm-Pixeln.
 */
export function snapBox(
	moving: Box,
	targets: readonly Box[],
	zoom: number,
	thresholdPx = SNAP_DISTANCE_PX,
): SnapResult {
	const threshold = thresholdPx / zoom
	const dx = nearestDelta(moving, targets, 'x', threshold)
	const dy = nearestDelta(moving, targets, 'y', threshold)
	const offset = { x: dx ?? 0, y: dy ?? 0 }
	const moved = { ...moving, x: moving.x + offset.x, y: moving.y + offset.y }
	const lines = [
		...(dx === undefined ? [] : guides(moved, targets, 'x')),
		...(dy === undefined ? [] : guides(moved, targets, 'y')),
	]
	return { offset, lines }
}

function stops(box: Box, axis: Axis): number[] {
	const start = box[axis]
	const size = axis === 'x' ? box.w : box.h
	return [start, start + size / 2, start + size]
}

function nearestDelta(moving: Box, targets: readonly Box[], axis: Axis, threshold: number) {
	let best: number | undefined
	const own = stops(moving, axis)
	for (const target of targets) {
		for (const t of stops(target, axis)) {
			for (const m of own) {
				const d = t - m
				if (Math.abs(d) <= threshold && (best === undefined || Math.abs(d) < Math.abs(best))) {
					best = d
				}
			}
		}
	}
	return best
}

/** Eine Linie je ausgerichteter Position, über alle beteiligten Boxen hinweg. */
function guides(moved: Box, targets: readonly Box[], axis: Axis): SnapLine[] {
	const other: Axis = axis === 'x' ? 'y' : 'x'
	const span = (b: Box) => [b[other], b[other] + (other === 'x' ? b.w : b.h)]
	const extents = new Map<number, [number, number]>()
	const own = stops(moved, axis)
	for (const target of targets) {
		for (const t of stops(target, axis)) {
			if (!own.some((m) => Math.abs(m - t) < 1e-6)) continue
			const [a0, a1] = span(target)
			const [b0, b1] = span(moved)
			const prev = extents.get(t) ?? [Infinity, -Infinity]
			extents.set(t, [Math.min(prev[0], a0, b0), Math.max(prev[1], a1, b1)])
		}
	}
	return [...extents].map(([pos, [from, to]]) =>
		axis === 'x'
			? { from: { x: pos, y: from }, to: { x: pos, y: to } }
			: { from: { x: from, y: pos }, to: { x: to, y: pos } },
	)
}
