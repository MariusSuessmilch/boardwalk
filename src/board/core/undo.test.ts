import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { getShapePagePosition } from './geometry'
import { updateParents } from './parenting'
import { BoardStore } from './store'
import { note, syncDocs } from './test-helpers'
import { BoardUndo } from './undo'

function setup() {
	const store = new BoardStore(new Y.Doc())
	return { store, undo: new BoardUndo(store) }
}

describe('BoardUndo', () => {
	it('nimmt Anlegen zurück und stellt es wieder her', () => {
		const { store, undo } = setup()
		expect(undo.canUndo()).toBe(false)
		store.create(note({ id: 'shape:a', color: 'red' }))
		expect(undo.canUndo()).toBe(true)
		undo.undo()
		expect(store.get('shape:a')).toBeUndefined()
		expect(undo.canRedo()).toBe(true)
		undo.redo()
		expect(store.get('shape:a')!.props).toMatchObject({ color: 'red' })
	})

	it('stellt gelöschte Shapes samt props wieder her', () => {
		const { store, undo } = setup()
		store.create(note({ id: 'shape:a', color: 'blue', x: 40 }))
		undo.markStop()
		store.delete('shape:a')
		undo.undo()
		expect(store.get('shape:a')).toMatchObject({ x: 40, props: { color: 'blue' } })
	})

	it('fasst Änderungen bis zum nächsten Stoppunkt zusammen', () => {
		const { store, undo } = setup()
		store.create(note({ id: 'shape:a' }))
		undo.markStop()
		store.update('shape:a', { x: 10 })
		store.update('shape:a', { x: 20 })
		store.update('shape:a', { x: 30 })
		undo.markStop()
		store.update('shape:a', { y: 5 })
		undo.undo()
		expect(store.get('shape:a')).toMatchObject({ x: 30, y: 0 })
		undo.undo()
		expect(store.get('shape:a')).toMatchObject({ x: 0, y: 0 })
	})

	it('nimmt nur lokale Änderungen zurück', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		a.create(note({ id: 'shape:a' }))
		syncDocs(docA, docB)
		const undoA = new BoardUndo(a)

		b.update('shape:a', { props: { color: 'green' } })
		syncDocs(docA, docB)
		expect(undoA.canUndo()).toBe(false)

		a.update('shape:a', { x: 100 })
		b.update('shape:a', { props: { size: 'xl' } })
		syncDocs(docA, docB)
		undoA.undo()
		syncDocs(docA, docB)

		for (const store of [a, b]) {
			expect(store.get('shape:a')).toMatchObject({ x: 0, props: { color: 'green', size: 'xl' } })
		}
	})

	it('verbraucht pro Undo höchstens einen Schritt, auch wenn der letzte fremd überschrieben wurde', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		const undoA = new BoardUndo(a)
		// Schritt 1: Note anlegen, Schritt 2: verschieben
		a.create(note({ id: 'shape:n', x: 300, y: 300 }))
		undoA.markStop()
		a.update('shape:n', { x: 340 })
		undoA.markStop()
		syncDocs(docA, docB)
		// Jemand anderes verschiebt dieselbe Note danach: Schritt 2 ist nicht mehr rückgängig zu machen.
		b.update('shape:n', { x: 900 })
		syncDocs(docA, docB)

		undoA.undo()
		syncDocs(docA, docB)
		for (const store of [a, b]) expect(store.get('shape:n')).toMatchObject({ x: 900, y: 300 })
		// Der wirkungslose Schritt ist verworfen, das Anlegen bleibt als nächster Schritt.
		expect(undoA.canUndo()).toBe(true)
		undoA.undo()
		syncDocs(docA, docB)
		for (const store of [a, b]) expect(store.get('shape:n')).toBeUndefined()
	})

	it('verbraucht pro Redo höchstens einen Schritt', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		a.create(note({ id: 'shape:n' }))
		syncDocs(docA, docB)
		const undoA = new BoardUndo(a)
		a.update('shape:n', { x: 100 })
		undoA.markStop()
		a.create(note({ id: 'shape:m', index: 'a1' }))
		undoA.markStop()
		undoA.undo() // entfernt shape:m
		undoA.undo() // x wieder 0
		syncDocs(docA, docB)
		b.update('shape:n', { x: 900 })
		syncDocs(docA, docB)

		undoA.redo() // Verschieben ist fremd überschrieben: nichts passiert
		syncDocs(docA, docB)
		for (const store of [a, b]) {
			expect(store.get('shape:n')).toMatchObject({ x: 900 })
			expect(store.get('shape:m')).toBeUndefined()
		}
		expect(undoA.canRedo()).toBe(true)
		undoA.redo()
		expect(a.get('shape:m')).toBeDefined()
	})

	it('hinterlässt nach fremdem Verschieben im Frame keinen Mischzustand aus Frame und Koordinaten', () => {
		const frames = [{ id: 'frame:1', x: 3200, y: 2400, w: 3200, h: 2400 }]
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		a.create(note({ id: 'shape:n', x: 3000, y: 2300, index: 'a1' }))
		syncDocs(docA, docB)
		const undoA = new BoardUndo(a)
		// A zieht die Note in den Frame
		a.transact(() => {
			a.update('shape:n', { x: 3500, y: 2600 })
			updateParents(a, ['shape:n'], frames)
		})
		syncDocs(docA, docB)
		// B schiebt sie danach im Frame ein Stück
		b.transact(() => {
			const s = b.get('shape:n')!
			b.update('shape:n', { x: s.x + 20, y: s.y + 20 })
			updateParents(b, ['shape:n'], frames)
		})
		syncDocs(docA, docB)

		undoA.undo()
		syncDocs(docA, docB)
		// Die fremde Änderung bleibt stehen (Yjs überschreibt fremde Werte nicht), die Position ist in sich stimmig.
		for (const store of [a, b]) {
			const s = store.get('shape:n')!
			expect(s).toMatchObject({ parentId: 'frame:1', x: 320, y: 220 })
			expect(getShapePagePosition(s, frames)).toEqual({ x: 3520, y: 2620 })
		}
	})

	it('ignoriert Transaktionen mit anderem Origin', () => {
		const { store, undo } = setup()
		store.transact(() => store.create(note({ id: 'shape:a' })), 'import')
		expect(undo.canUndo()).toBe(false)
	})
})
