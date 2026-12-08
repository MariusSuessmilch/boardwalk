import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { getShapePageBounds } from './geometry'
import { getFrameAt, updateParents } from './parenting'
import { BoardStore } from './store'
import { arrow, note } from './test-helpers'

const frames = [
	{ id: 'frame:a', x: 1000, y: 0, w: 1200, h: 900 },
	{ id: 'frame:b', x: 2000, y: 0, w: 1200, h: 900 },
]

function setup() {
	const store = new BoardStore(new Y.Doc())
	const ctx = { frames, shapes: store }
	const bounds = (id: string) => getShapePageBounds(store.get(id)!, ctx)
	return { store, bounds }
}

describe('Rahmen-Zuordnung', () => {
	it('findet den obersten Frame unter einem Punkt', () => {
		expect(getFrameAt(frames, { x: 1500, y: 10 })?.id).toBe('frame:a')
		expect(getFrameAt(frames, { x: 2100, y: 10 })?.id).toBe('frame:b')
		expect(getFrameAt(frames, { x: 500, y: 10 })).toBeUndefined()
	})

	it('zieht eine Note ohne Positionssprung in einen Frame und wieder heraus', () => {
		const { store, bounds } = setup()
		store.create(note({ id: 'shape:n', x: 850, y: 100 }))
		updateParents(store, ['shape:n'], frames)
		expect(store.get('shape:n')!.parentId).toBeNull()

		store.update('shape:n', { x: 950 })
		updateParents(store, ['shape:n'], frames)
		expect(store.get('shape:n')).toMatchObject({ parentId: 'frame:a', x: -50, y: 100 })
		expect(bounds('shape:n')).toEqual({ x: 950, y: 100, w: 200, h: 200 })

		store.update('shape:n', { x: 1050 })
		updateParents(store, ['shape:n'], frames)
		expect(store.get('shape:n')).toMatchObject({ parentId: 'frame:b', x: 50, y: 100 })
		expect(bounds('shape:n')).toEqual({ x: 2050, y: 100, w: 200, h: 200 })

		store.update('shape:n', { x: 1500 })
		updateParents(store, ['shape:n'], frames)
		expect(store.get('shape:n')).toMatchObject({ parentId: null, x: 3500, y: 100 })
		expect(bounds('shape:n')).toEqual({ x: 3500, y: 100, w: 200, h: 200 })
	})

	it('verschiebt freie Pfeil-Enden mit der Pfeil-Position mit', () => {
		const { store, bounds } = setup()
		store.create(
			arrow({ id: 'shape:p', x: 1100, y: 100, start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }),
		)
		updateParents(store, ['shape:p'], frames)
		expect(store.get('shape:p')).toMatchObject({ parentId: 'frame:a', x: 100, y: 100 })
		expect(bounds('shape:p')).toEqual({ x: 1100, y: 100, w: 100, h: 0 })
	})

	it('ändert nichts, wenn der Frame gleich bleibt', () => {
		const { store } = setup()
		store.create(note({ id: 'shape:n', parentId: 'frame:a', x: 10, y: 10 }))
		const before = store.get('shape:n')
		updateParents(store, ['shape:n', 'shape:fehlt'], frames)
		expect(store.get('shape:n')).toBe(before)
	})
})
