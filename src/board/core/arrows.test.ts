import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { arrowTerminalAt, getArrowTerminals, getArrowsBoundTo, unbindArrows } from './arrows'
import { getShapePageBounds } from './geometry'
import { BoardStore } from './store'
import { arrow, close, geo, note, syncDocs } from './test-helpers'
import { BoardUndo } from './undo'
import type { AnyShape, ShapeOf } from './types'

const frames = [{ id: 'frame:1', x: 1000, y: 0, w: 1200, h: 900 }]
const center = { x: 0.5, y: 0.5 }

function setup(...shapes: AnyShape[]) {
	const store = new BoardStore(new Y.Doc())
	for (const s of shapes) store.create(s)
	const ctx = { frames, shapes: store }
	const terminals = (id = 'shape:pfeil') =>
		getArrowTerminals(store.get(id) as ShapeOf<'arrow'>, ctx)
	return { store, ctx, terminals }
}

describe('Pfeile', () => {
	it('endet am Rand der gebundenen Note und folgt ihr', () => {
		const { store, terminals } = setup(
			note({ id: 'shape:n', x: 100, y: 100 }),
			arrow({
				id: 'shape:pfeil',
				x: 0,
				y: 200,
				start: { x: 0, y: 0 },
				end: { boundShapeId: 'shape:n', normalizedAnchor: center },
			}),
		)
		expect(terminals()).toEqual({ start: { x: 0, y: 200 }, end: { x: 100, y: 200 } })

		store.update('shape:n', { x: 300, y: 300 })
		const { start, end } = terminals()
		expect(start).toEqual({ x: 0, y: 200 })
		// Linie (0,200) → Mitte (400,400) tritt bei x = 300 in die Note ein.
		expect(close(end, { x: 300, y: 350 })).toBe(true)
	})

	it('folgt einer Note im Frame (frame-lokale Koordinaten)', () => {
		const { store, terminals } = setup(
			note({ id: 'shape:n', parentId: 'frame:1', x: 100, y: 100 }),
			arrow({
				id: 'shape:pfeil',
				start: { x: 0, y: 200 },
				end: { boundShapeId: 'shape:n', normalizedAnchor: center },
			}),
		)
		expect(close(terminals().end, { x: 1100, y: 200 })).toBe(true)
		store.update('shape:n', { x: 300 })
		expect(close(terminals().end, { x: 1300, y: 200 })).toBe(true)
	})

	it('schneidet Ellipsen am Rand', () => {
		const { terminals } = setup(
			geo({ id: 'shape:e', x: 0, y: 0, w: 200, h: 100, geo: 'ellipse' }),
			arrow({
				id: 'shape:pfeil',
				start: { x: -100, y: 50 },
				end: { boundShapeId: 'shape:e', normalizedAnchor: center },
			}),
		)
		expect(close(terminals().end, { x: 0, y: 50 })).toBe(true)
	})

	it('schneidet beide gebundenen Enden', () => {
		const { terminals } = setup(
			note({ id: 'shape:a', x: 0, y: 0, w: 100, h: 100 }),
			note({ id: 'shape:b', x: 300, y: 0, w: 100, h: 100 }),
			arrow({
				id: 'shape:pfeil',
				start: { boundShapeId: 'shape:a', normalizedAnchor: center },
				end: { boundShapeId: 'shape:b', normalizedAnchor: center },
			}),
		)
		const { start, end } = terminals()
		expect(close(start, { x: 100, y: 50 })).toBe(true)
		expect(close(end, { x: 300, y: 50 })).toBe(true)
	})

	it('endet am Anker, wenn das andere Ende im Ziel liegt', () => {
		const { terminals } = setup(
			note({ id: 'shape:n', x: 0, y: 0 }),
			arrow({
				id: 'shape:pfeil',
				start: { x: 20, y: 20 },
				end: { boundShapeId: 'shape:n', normalizedAnchor: { x: 0.75, y: 0.5 } },
			}),
		)
		expect(terminals().end).toEqual({ x: 150, y: 100 })
	})

	it('fällt bei fehlendem Ziel auf die Pfeil-Position zurück', () => {
		const { terminals } = setup(
			arrow({
				id: 'shape:pfeil',
				x: 5,
				y: 6,
				start: { x: 50, y: 0 },
				end: { boundShapeId: 'shape:weg', normalizedAnchor: center },
			}),
		)
		expect(terminals()).toEqual({ start: { x: 55, y: 6 }, end: { x: 5, y: 6 } })
	})

	it('nutzt bei fehlendem Ziel den beim Andocken gemerkten Endpunkt', () => {
		const { terminals } = setup(
			arrow({
				id: 'shape:pfeil',
				x: 5,
				y: 6,
				start: { x: 50, y: 0 },
				end: { boundShapeId: 'shape:weg', normalizedAnchor: center, fallback: { x: 300, y: 40 } },
			}),
		)
		expect(terminals()).toEqual({ start: { x: 55, y: 6 }, end: { x: 305, y: 46 } })
	})

	it('behält die Länge, wenn ein Undo anderswo das Ziel entfernt', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		const undoA = new BoardUndo(a)
		a.create(geo({ id: 'shape:x', x: 500, y: 0, w: 100, h: 100, index: 'a1' }))
		syncDocs(docA, docB)
		// B zieht einen Pfeil von (0, 50) auf die Mitte der Form
		const origin = { x: 0, y: 50 }
		b.create(
			arrow({
				id: 'shape:p',
				...origin,
				index: 'a2',
				start: arrowTerminalAt(undefined, origin, origin),
				end: arrowTerminalAt(b.get('shape:x'), { x: 550, y: 50 }, origin),
			}),
		)
		syncDocs(docA, docB)
		const ctx = { frames: [], shapes: b }
		expect(getArrowTerminals(b.get('shape:p') as ShapeOf<'arrow'>, ctx).end).toEqual({
			x: 500,
			y: 50,
		})
		undoA.undo() // nimmt das Anlegen der Form zurück, ohne die Bindung zu lösen
		syncDocs(docA, docB)
		expect(b.get('shape:x')).toBeUndefined()
		const { start, end } = getArrowTerminals(b.get('shape:p') as ShapeOf<'arrow'>, ctx)
		expect(start).toEqual({ x: 0, y: 50 })
		expect(end).toEqual({ x: 550, y: 50 })
	})

	it('liefert die Bounds aus den Enden', () => {
		const { store, ctx } = setup(
			note({ id: 'shape:n', x: 100, y: 100 }),
			arrow({
				id: 'shape:pfeil',
				x: 0,
				y: 200,
				start: { x: 0, y: 0 },
				end: { boundShapeId: 'shape:n', normalizedAnchor: center },
			}),
		)
		expect(getShapePageBounds(store.get('shape:pfeil')!, ctx)).toEqual({
			x: 0,
			y: 200,
			w: 100,
			h: 0,
		})
	})

	it('findet die an Shapes gebundenen Pfeile', () => {
		const { store } = setup(
			note({ id: 'shape:n' }),
			arrow({
				id: 'shape:pfeil',
				start: { x: 0, y: 0 },
				end: { boundShapeId: 'shape:n', normalizedAnchor: center },
			}),
			arrow({ id: 'shape:frei', start: { x: 0, y: 0 }, end: { x: 5, y: 5 } }),
		)
		const ids = (changed: string[]) => getArrowsBoundTo(store.getAll(), changed).map((a) => a.id)
		expect(ids(['shape:n'])).toEqual(['shape:pfeil'])
		expect(ids(['shape:frei'])).toEqual([])
	})

	it('löst Bindungen ohne Positionssprung', () => {
		const { store, terminals } = setup(
			note({ id: 'shape:n', parentId: 'frame:1', x: 100, y: 100 }),
			note({ id: 'shape:m', x: 0, y: 500 }),
			arrow({
				id: 'shape:pfeil',
				x: 10,
				y: 20,
				start: { boundShapeId: 'shape:m', normalizedAnchor: center },
				end: { boundShapeId: 'shape:n', normalizedAnchor: center },
			}),
		)
		const before = terminals()
		unbindArrows(store, ['shape:n'], frames)
		const props = (store.get('shape:pfeil') as ShapeOf<'arrow'>).props
		expect(props.start).toEqual({ boundShapeId: 'shape:m', normalizedAnchor: center })
		expect(props.end).not.toHaveProperty('boundShapeId')
		store.delete('shape:n')
		const after = terminals()
		expect(close(after.start, before.start)).toBe(true)
		expect(close(after.end, before.end)).toBe(true)
	})

	it('dockt neue Enden an die Mitte einer Shape, sonst frei relativ zum Ursprung', () => {
		const n = note({ id: 'shape:n' })
		expect(arrowTerminalAt(n, { x: 30, y: 40 }, { x: 10, y: 10 })).toEqual({
			boundShapeId: 'shape:n',
			normalizedAnchor: center,
			fallback: { x: 20, y: 30 },
		})
		expect(arrowTerminalAt(undefined, { x: 30, y: 40 }, { x: 10, y: 10 })).toEqual({ x: 20, y: 30 })
		const other = arrow({ id: 'shape:p', start: { x: 0, y: 0 }, end: { x: 1, y: 1 } })
		expect(arrowTerminalAt(other, { x: 5, y: 5 }, { x: 0, y: 0 })).toEqual({ x: 5, y: 5 })
	})
})
