/** Two people changed the same text without a connection to each other: nothing disappears (lost-text.ts). */
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { LostText } from './lost-text'
import { BoardStore } from './store'
import type { BoardShape } from './types'

const text = (value: string) => ({
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
})
const note = {
	id: 'shape:n',
	type: 'note',
	pageId: 'page:p',
	parentId: null,
	x: 0,
	y: 0,
	index: 'a1',
	props: { w: 200, h: 200, color: 'yellow', size: 'm', richText: text('start'), scale: 1 },
	meta: {},
} as unknown as BoardShape

/** Two devices with the same note; `sync` lets them meet like after a reconnect. */
function pair(idA: number, idB: number) {
	const [a, b] = [idA, idB].map((clientID) => {
		const doc = new Y.Doc()
		doc.clientID = clientID
		const store = new BoardStore(doc)
		const lost: LostText[] = []
		store.subscribeLostText((l) => lost.push(l))
		return {
			doc,
			store,
			lost,
			write: (v: string) => store.update(note.id, { props: { richText: text(v) } }),
		}
	}) as [Device, Device]
	const sync = () => {
		const [ua, ub] = [Y.encodeStateAsUpdate(a.doc), Y.encodeStateAsUpdate(b.doc)]
		Y.applyUpdate(a.doc, ub, 'remote')
		Y.applyUpdate(b.doc, ua, 'remote')
	}
	a.store.create(note)
	sync()
	return { a, b, sync }
}
interface Device {
	doc: Y.Doc
	store: BoardStore
	lost: LostText[]
	write: (v: string) => void
}
const shown = (d: Device) => JSON.stringify(d.store.get(note.id)!.props)

describe('lost texts', () => {
	it.each([
		[1, 2],
		[2, 1],
	])('reports the version that Yjs dropped, whoever wins (%i, %i)', (idA, idB) => {
		const { a, b, sync } = pair(idA, idB)
		a.write('anna 1')
		a.write('anna 2')
		b.write('ben 1')
		b.write('ben 2')
		sync()
		expect(shown(a)).toBe(shown(b))
		const annaStays = shown(a).includes('anna 2')
		expect(a.lost).toEqual([
			{
				id: note.id,
				richText: text(annaStays ? 'ben 2' : 'anna 2'),
				whose: annaStays ? 'theirs' : 'mine',
			},
		])
		sync()
		expect(a.lost).toHaveLength(1)
	})
	it('is silent when one version was made on top of the other, or both are the same', () => {
		const { a, b, sync } = pair(1, 2)
		a.write('anna')
		sync()
		b.write('ben, after anna')
		b.write('ben, again')
		sync()
		a.write('same')
		b.write('same')
		sync()
		expect([a.lost, b.lost]).toEqual([[], []])
	})
	it('is silent for changes of other fields and for a device that only watches', () => {
		const { a, b, sync } = pair(1, 2)
		a.write('anna')
		b.store.update(note.id, { props: { color: 'red' }, x: 5 })
		sync()
		expect([a.lost, b.lost]).toEqual([[], []])
	})
})
