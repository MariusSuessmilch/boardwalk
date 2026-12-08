import * as Y from 'yjs'
import type { AnyShape, ArrowTerminal, ColorName, GeoKind, FillStyle, Vec } from './types'

const PAGE = 'page:automation'
const EMPTY_TEXT = { type: 'doc', content: [] }

interface Base {
	id: string
	x?: number
	y?: number
	parentId?: string | null
	index?: string
}

function base(b: Base) {
	return {
		id: b.id,
		pageId: PAGE,
		parentId: b.parentId ?? null,
		x: b.x ?? 0,
		y: b.y ?? 0,
		index: b.index ?? 'a0',
		meta: {},
	}
}

export function note(b: Base & { w?: number; h?: number; color?: ColorName }): AnyShape {
	return {
		...base(b),
		type: 'note',
		props: {
			w: b.w ?? 200,
			h: b.h ?? 200,
			color: b.color ?? 'yellow',
			size: 'm',
			richText: EMPTY_TEXT,
			scale: 1,
		},
	}
}

export function geo(
	b: Base & { w?: number; h?: number; geo?: GeoKind; fill?: FillStyle },
): AnyShape {
	return {
		...base(b),
		type: 'geo',
		props: {
			geo: b.geo ?? 'rectangle',
			w: b.w ?? 100,
			h: b.h ?? 100,
			color: 'black',
			fill: b.fill ?? 'solid',
			size: 'm',
			richText: EMPTY_TEXT,
		},
	}
}

export function draw(b: Base & { points: number[] }): AnyShape {
	return {
		...base(b),
		type: 'draw',
		props: { points: b.points, color: 'black', size: 's', isComplete: true },
	}
}

export function arrow(b: Base & { start: ArrowTerminal; end: ArrowTerminal }): AnyShape {
	return {
		...base(b),
		type: 'arrow',
		props: { start: b.start, end: b.end, color: 'black', size: 's', richText: EMPTY_TEXT },
	}
}

/** Tauscht die fehlenden Updates zwischen zwei Dokumenten aus (wie ein Sync-Server). */
export function syncDocs(a: Y.Doc, b: Y.Doc) {
	const toB = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b))
	const toA = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a))
	Y.applyUpdate(b, toB, 'remote')
	Y.applyUpdate(a, toA, 'remote')
}

export function close(actual: Vec, expected: Vec) {
	return Math.abs(actual.x - expected.x) < 1e-6 && Math.abs(actual.y - expected.y) < 1e-6
}
