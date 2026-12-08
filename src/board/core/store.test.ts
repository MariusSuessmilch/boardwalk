import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { getShapePagePosition } from './geometry'
import { updateParents } from './parenting'
import { BoardStore, createShapeId } from './store'
import { draw, note, syncDocs } from './test-helpers'
import { BoardUndo } from './undo'
import type { NoteProps } from './types'

function newStore() {
	return new BoardStore(new Y.Doc())
}

describe('BoardStore', () => {
	it('legt Shapes an und gibt Plain-Objekte zurück', () => {
		const store = newStore()
		const shape = note({ id: 'shape:a', x: 10, y: 20 })
		store.create(shape)
		expect(store.get('shape:a')).toEqual(shape)
		expect(store.shapes.get('shape:a')).toBeInstanceOf(Y.Map)
		expect(store.shapes.get('shape:a')?.get('props')).toBeInstanceOf(Y.Map)
		expect(store.shapes.get('shape:a')?.get('meta')).toBeInstanceOf(Y.Map)
	})

	it('weist doppelte IDs ab', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a' }))
		expect(() => store.create(note({ id: 'shape:a' }))).toThrow()
	})

	it('übernimmt Eingaben als Kopie und friert Ausgaben ein', () => {
		const store = newStore()
		const points = [0, 0, 10, 10]
		store.create(draw({ id: 'shape:d', points }))
		points.push(20, 20)
		const out = store.get('shape:d')!
		expect(out.props).toMatchObject({ points: [0, 0, 10, 10] })
		expect(Object.isFrozen(out)).toBe(true)
		expect(Object.isFrozen(out.props)).toBe(true)
	})

	it('patcht Felder und props teilweise', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a' }))
		store.update<NoteProps>('shape:a', { x: 50, props: { color: 'red' }, meta: { authorId: 'u1' } })
		const s = store.get('shape:a')!
		expect(s.x).toBe(50)
		expect(s.y).toBe(0)
		expect(s.props).toMatchObject({ color: 'red', w: 200, size: 'm' })
		expect(s.meta).toEqual({ authorId: 'u1' })
	})

	it('setzt parentId auf null', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a', parentId: 'frame:1' }))
		store.update('shape:a', { parentId: null })
		expect(store.get('shape:a')!.parentId).toBeNull()
	})

	it('ignoriert Updates auf unbekannte IDs', () => {
		const store = newStore()
		expect(() => store.update('shape:fehlt', { x: 1 })).not.toThrow()
	})

	it('löscht Shapes samt Kindern', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a' }))
		store.create(note({ id: 'shape:b', parentId: 'shape:a' }))
		store.create(note({ id: 'shape:c', parentId: 'shape:b' }))
		store.create(note({ id: 'shape:d' }))
		store.delete('shape:a')
		expect(store.getAll().map((s) => s.id)).toEqual(['shape:d'])
	})

	it('filtert nach Seite und Eltern und sortiert nach index', () => {
		const store = newStore()
		store.create(note({ id: 'shape:b', index: 'a2', parentId: 'frame:1' }))
		store.create(note({ id: 'shape:a', index: 'a1', parentId: 'frame:1' }))
		store.create({ ...note({ id: 'shape:c', index: 'a0' }), pageId: 'page:andere' })
		expect(store.getAll().map((s) => s.id)).toEqual(['shape:c', 'shape:a', 'shape:b'])
		expect(store.getByPage('page:automation').map((s) => s.id)).toEqual(['shape:a', 'shape:b'])
		expect(store.getChildren('frame:1').map((s) => s.id)).toEqual(['shape:a', 'shape:b'])
	})

	it('liefert innerhalb einer Transaktion den aktuellen Stand', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a' }))
		store.get('shape:a')
		store.transact(() => {
			store.update('shape:a', { x: 99 })
			expect(store.get('shape:a')!.x).toBe(99)
			store.create(note({ id: 'shape:b' }))
			expect(store.getAll()).toHaveLength(2)
		})
	})

	it('meldet geänderte IDs gebündelt pro Transaktion', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a' }))
		store.create(note({ id: 'shape:b' }))
		const listener = vi.fn()
		const unsubscribe = store.subscribe(listener)
		store.transact(() => {
			store.update('shape:a', { props: { color: 'blue' } })
			store.update('shape:b', { x: 5 })
			store.create(note({ id: 'shape:c' }))
		})
		expect(listener).toHaveBeenCalledTimes(1)
		expect([...listener.mock.calls[0][0]].sort()).toEqual(['shape:a', 'shape:b', 'shape:c'])
		expect(listener.mock.calls[0][1]).toBe(store.localOrigin)
		store.delete('shape:c')
		expect([...listener.mock.calls[1][0]]).toEqual(['shape:c'])
		unsubscribe()
		store.update('shape:a', { x: 1 })
		expect(listener).toHaveBeenCalledTimes(2)
	})

	it('vergisst den Cache bei fremden Änderungen', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		a.create(note({ id: 'shape:a' }))
		syncDocs(docA, docB)
		expect(b.get('shape:a')!.x).toBe(0)
		a.update('shape:a', { x: 7 })
		syncDocs(docA, docB)
		expect(b.get('shape:a')!.x).toBe(7)
	})

	it('führt gleichzeitige Änderungen verschiedener Felder zusammen', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		a.create(note({ id: 'shape:a' }))
		syncDocs(docA, docB)

		a.update('shape:a', { props: { color: 'red' } })
		b.update('shape:a', { x: 300 })
		b.update('shape:a', { props: { size: 'xl' } })
		syncDocs(docA, docB)

		for (const store of [a, b]) {
			const s = store.get('shape:a')!
			expect(s.x).toBe(300)
			expect(s.props).toMatchObject({ color: 'red', size: 'xl' })
		}
	})
})

describe('Position (parentId, x, y als ein Wert)', () => {
	const frames = [{ id: 'frame:1', x: 3200, y: 2400, w: 3200, h: 2400 }]

	function structCount(doc: Y.Doc) {
		let n = 0
		for (const structs of doc.store.clients.values()) n += structs.length
		return n
	}

	it('führt gleichzeitiges Umhängen und Verschieben ohne Mischzustand zusammen', () => {
		for (const [clientA, clientB] of [
			[1, 2],
			[2, 1],
		]) {
			const docA = new Y.Doc()
			const docB = new Y.Doc()
			docA.clientID = clientA
			docB.clientID = clientB
			const a = new BoardStore(docA)
			const b = new BoardStore(docB)
			a.create(note({ id: 'shape:n', x: 3000, y: 2300 }))
			syncDocs(docA, docB)
			// A zieht die Note in den Frame (Seite 3500/2600), B schiebt sie gleichzeitig außerhalb ein Stück.
			a.transact(() => {
				a.update('shape:n', { x: 3500, y: 2600 })
				updateParents(a, ['shape:n'], frames)
			})
			b.transact(() => {
				b.update('shape:n', { x: 3010, y: 2310 })
				updateParents(b, ['shape:n'], frames)
			})
			syncDocs(docA, docB)
			const page = getShapePagePosition(a.get('shape:n')!, frames)
			expect([
				{ x: 3500, y: 2600 },
				{ x: 3010, y: 2310 },
			]).toContainEqual(page)
			expect(getShapePagePosition(b.get('shape:n')!, frames)).toEqual(page)
		}
	})

	it('liest und schreibt parentId, x, y nach außen wie bisher', () => {
		const store = newStore()
		store.create(note({ id: 'shape:a', parentId: 'frame:1', x: 5, y: 6 }))
		store.update('shape:a', { y: 9 })
		expect(store.get('shape:a')).toMatchObject({ parentId: 'frame:1', x: 5, y: 9 })
		store.update('shape:a', { parentId: null, x: 1 })
		expect(store.get('shape:a')).toMatchObject({ parentId: null, x: 1, y: 9 })
	})

	it('hält das Dokument bei 1000 Positions-Updates klein (Yjs fasst gelöschte Einträge zusammen)', () => {
		const doc = new Y.Doc()
		const store = new BoardStore(doc)
		const undo = new BoardUndo(store)
		store.create(note({ id: 'shape:n' }))
		for (let i = 1; i <= 1000; i++) {
			undo.markStop()
			store.update('shape:n', { x: i, y: i })
		}
		// Vorher (x und y als eigene Schlüssel): 2015 Structs.
		expect(structCount(doc)).toBeLessThan(50)
	})
})

describe('Stift-Punkte', () => {
	it('hängt beim Weiterzeichnen nur die neuen Punkte an (Update-Größe unabhängig von der Strichlänge)', () => {
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		const a = new BoardStore(docA)
		const b = new BoardStore(docB)
		a.create(draw({ id: 'shape:d', points: [0, 0] }))
		const sizes: number[] = []
		docA.on('update', (update: Uint8Array) => sizes.push(update.length))
		const points = [0, 0]
		for (let i = 1; i <= 500; i++) {
			points.push(i, i * 2)
			a.update('shape:d', { props: { points: points.slice() } })
		}
		expect(Math.max(...sizes)).toBeLessThan(100)
		expect(a.get('shape:d')!.props).toMatchObject({ points })
		syncDocs(docA, docB)
		expect(b.get('shape:d')!.props).toMatchObject({ points })
	})

	it('ersetzt die Punkte, wenn das neue Array keine Fortsetzung ist', () => {
		const store = newStore()
		store.create(draw({ id: 'shape:d', points: [0, 0, 10, 10, 20, 20] }))
		store.update('shape:d', { props: { points: [0, 0, 5, 5] } })
		expect(store.get('shape:d')!.props).toMatchObject({ points: [0, 0, 5, 5] })
		store.update('shape:d', { props: { points: [1, 1, 5, 5, 6, 6] } })
		expect(store.get('shape:d')!.props).toMatchObject({ points: [1, 1, 5, 5, 6, 6] })
	})

	it('nimmt Weiterzeichnen per Undo zurück', () => {
		const store = newStore()
		const undo = new BoardUndo(store)
		store.create(draw({ id: 'shape:d', points: [0, 0, 1, 1] }))
		undo.markStop()
		store.update('shape:d', { props: { points: [0, 0, 1, 1, 2, 2] } })
		undo.undo()
		expect(store.get('shape:d')!.props).toMatchObject({ points: [0, 0, 1, 1] })
	})
})

describe('createShapeId', () => {
	it('erzeugt eindeutige IDs mit Präfix', () => {
		const ids = new Set(Array.from({ length: 100 }, createShapeId))
		expect(ids.size).toBe(100)
		for (const id of ids) expect(id).toMatch(/^shape:[\w-]{21}$/)
	})
})
