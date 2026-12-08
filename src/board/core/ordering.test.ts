import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { bringToFront, compareByIndex, indexForNew, indicesForNew, sendToBack } from './ordering'
import { BoardStore } from './store'
import { note } from './test-helpers'

function storeWith(...indices: string[]) {
	const store = new BoardStore(new Y.Doc())
	indices.forEach((index, i) => store.create(note({ id: `shape:${i}`, index })))
	return store
}

const order = (store: BoardStore) => store.getAll().map((s) => s.id)

describe('ordering', () => {
	it('vergleicht per Codepunkt, nicht per Locale', () => {
		const a = { id: 'x', index: 'Zz' }
		const b = { id: 'y', index: 'a0' }
		expect(compareByIndex(a, b)).toBe(-1)
		expect(compareByIndex({ id: 'b', index: 'a0' }, { id: 'a', index: 'a0' })).toBe(1)
	})

	it('vergibt für neue Shapes einen Index über allen anderen', () => {
		expect(indexForNew([])).toBe('a0')
		const store = storeWith('a0', 'a5', 'a2')
		const next = indexForNew(store.getAll())
		expect(store.getAll().every((s) => s.index < next)).toBe(true)
	})

	it('vergibt mehrere aufsteigende Indizes über allen anderen', () => {
		expect(indicesForNew([], 0)).toEqual([])
		const store = storeWith('a0', 'a5', 'a2')
		const keys = indicesForNew(store.getAll(), 3)
		expect(keys).toHaveLength(3)
		expect([...keys].sort()).toEqual(keys)
		expect(store.getAll().every((s) => s.index < keys[0])).toBe(true)
	})

	it('holt Shapes nach vorn und behält ihre Reihenfolge', () => {
		const store = storeWith('a0', 'a1', 'a2', 'a3')
		bringToFront(store, ['shape:1', 'shape:0'])
		expect(order(store)).toEqual(['shape:2', 'shape:3', 'shape:0', 'shape:1'])
	})

	it('schickt Shapes nach hinten und behält ihre Reihenfolge', () => {
		const store = storeWith('a0', 'a1', 'a2', 'a3')
		sendToBack(store, ['shape:3', 'shape:2'])
		expect(order(store)).toEqual(['shape:2', 'shape:3', 'shape:0', 'shape:1'])
	})

	it('betrachtet nur Shapes derselben Seite', () => {
		const store = storeWith('a0', 'a1')
		store.create({ ...note({ id: 'shape:fremd', index: 'z9' }), pageId: 'page:andere' })
		bringToFront(store, ['shape:0'])
		expect(store.get('shape:0')!.index < 'z9').toBe(true)
		expect(store.getByPage('page:automation').map((s) => s.id)).toEqual(['shape:1', 'shape:0'])
	})

	it('ignoriert unbekannte IDs', () => {
		const store = storeWith('a0')
		expect(() => bringToFront(store, ['shape:fehlt'])).not.toThrow()
		expect(() => sendToBack(store, [])).not.toThrow()
	})
})
